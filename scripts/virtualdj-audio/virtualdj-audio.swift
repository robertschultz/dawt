import AppKit
import CoreAudio
import Foundation
import Darwin

private let port: UInt16 = 8176
private let routePort: UInt16 = 18777
private let virtualDJ = "com.atomixproductions.virtualdj"

private struct CaptureError: Error, CustomStringConvertible {
    let description: String
    init(_ description: String) { self.description = description }
}
private func check(_ status: OSStatus, _ operation: String) throws {
    guard status == noErr else { throw CaptureError("\(operation) failed (Core Audio \(status)).") }
}

private func addressedMuteProbe(_ parts: [Substring], generation: UInt16, port: UInt16, nowMs: Double) -> Bool {
    guard parts.count == 6, parts[1] == "mute", let sentAt = UInt64(parts[3]),
          UInt16(parts[4]) == generation, UInt16(parts[5]) == port else { return false }
    return (-25...350).contains(nowMs - Double(sentAt))
}

private func processObject(_ pid: pid_t) throws -> AudioObjectID {
    var process = AudioObjectID(kAudioObjectUnknown)
    var input = pid
    var address = AudioObjectPropertyAddress(
        mSelector: kAudioHardwarePropertyTranslatePIDToProcessObject,
        mScope: kAudioObjectPropertyScopeGlobal, mElement: kAudioObjectPropertyElementMain)
    var size = UInt32(MemoryLayout<AudioObjectID>.size)
    try check(AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject),
        &address, UInt32(MemoryLayout<pid_t>.size), &input, &size, &process), "Find VirtualDJ’s audio process")
    guard process != kAudioObjectUnknown else {
        throw CaptureError("VirtualDJ has no Core Audio process. Open VirtualDJ and initialize its audio output.")
    }
    return process
}

private func stringProperty(_ object: AudioObjectID, _ selector: AudioObjectPropertySelector,
                            _ operation: String) throws -> CFString {
    var address = AudioObjectPropertyAddress(mSelector: selector, mScope: kAudioObjectPropertyScopeGlobal,
                                             mElement: kAudioObjectPropertyElementMain)
    var value: CFString = "" as CFString
    var size = UInt32(MemoryLayout<CFString>.size)
    try withUnsafeMutablePointer(to: &value) { pointer in
        try check(AudioObjectGetPropertyData(object, &address, 0, nil, &size, pointer), operation)
    }
    return value
}

@available(macOS 14.2, *)
private final class Capture {
    private var tap = AudioObjectID(kAudioObjectUnknown)
    private var device = AudioObjectID(kAudioObjectUnknown)
    private var callback: AudioDeviceIOProcID?
    private var fd: Int32 = -1
    private var routeSocket: Int32 = -1
    private var routeTimer: DispatchSourceTimer?
    private var tapDescription: CATapDescription?
    private var browserOutput = false
    private var routeVerified = true
    private var browserLeaseUntil = -Double.infinity
    private let queue = DispatchQueue(label: "org.dot.afterhours.virtualdj.audio")
    private let routeQueue = DispatchQueue(label: "org.dot.afterhours.virtualdj.output")
    private let generation = UInt16(truncatingIfNeeded: UInt32.random(in: 1...UInt32.max))
    private var sequence: UInt32 = 0
    private var observedSocketError = false
    private var observedInputShape = false
    private var observedNonzeroInput = false

    func start() throws {
        guard let application = NSRunningApplication.runningApplications(withBundleIdentifier: virtualDJ).first else {
            throw CaptureError("VirtualDJ must be open to send its audio to Hyphy Stage.")
        }
        let process = try processObject(application.processIdentifier)
        let description = CATapDescription(stereoMixdownOfProcesses: [process])
        description.uuid = UUID()
        description.name = "Hyphy Stage VirtualDJ audio"
        description.isPrivate = true
        description.muteBehavior = .unmuted
        try check(AudioHardwareCreateProcessTap(description, &tap), "Create the VirtualDJ process tap")
        tapDescription = description
        var format = AudioStreamBasicDescription()
        var size = UInt32(MemoryLayout<AudioStreamBasicDescription>.size)
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyFormat, mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        try check(AudioObjectGetPropertyData(tap, &address, 0, nil, &size, &format), "Read tap format")
        guard format.mFormatID == kAudioFormatLinearPCM,
              format.mFormatFlags & kAudioFormatFlagIsFloat != 0,
              format.mBitsPerChannel == 32,
              format.mChannelsPerFrame == 2,
              (32000...96000).contains(format.mSampleRate) else {
            throw CaptureError("The process tap did not provide stereo floating-point audio.")
        }
        let tapUID = try stringProperty(tap, kAudioTapPropertyUID, "Read the VirtualDJ tap UID")
        let configuration: [String: Any] = [
            kAudioAggregateDeviceUIDKey: UUID().uuidString,
            kAudioAggregateDeviceNameKey: "Hyphy Stage VirtualDJ input",
            kAudioAggregateDeviceIsPrivateKey: true,
            kAudioAggregateDeviceIsStackedKey: false,
            kAudioAggregateDeviceTapAutoStartKey: true,
            kAudioAggregateDeviceTapListKey: [
                [kAudioSubTapUIDKey: tapUID, kAudioSubTapDriftCompensationKey: true]
            ]
        ]
        try check(AudioHardwareCreateAggregateDevice(configuration as CFDictionary, &device),
                  "Create a private audio input")
        fd = socket(AF_INET, SOCK_DGRAM, 0)
        guard fd >= 0, fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else {
            throw CaptureError("Could not open the local audio socket.")
        }
        var destination = sockaddr_in()
        destination.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        destination.sin_family = sa_family_t(AF_INET)
        destination.sin_port = port.bigEndian
        destination.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let connected = withUnsafePointer(to: &destination) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.connect(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard connected == 0 else { throw CaptureError("Could not connect to the local audio relay.") }
        var sender = sockaddr_in()
        var senderSize = socklen_t(MemoryLayout<sockaddr_in>.size)
        let senderStatus = withUnsafeMutablePointer(to: &sender) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { Darwin.getsockname(fd, $0, &senderSize) }
        }
        let rate = UInt32(format.mSampleRate.rounded())
        if senderStatus == 0 { startRouteControl(capturePort: UInt16(bigEndian: sender.sin_port)) }
        try check(AudioDeviceCreateIOProcIDWithBlock(&callback, device, queue) { [weak self] _, input, _, _, _ in
            self?.write(UnsafeMutableAudioBufferListPointer(UnsafeMutablePointer(mutating: input)), rate: rate)
        }, "Open the tap input")
        try check(AudioDeviceStart(device, callback), "Start the VirtualDJ tap")
        print("VirtualDJ audio tap ready at \(rate) Hz. The current VirtualDJ output remains active.")
        fflush(stdout)
    }

    private func setBrowserOutput(_ enabled: Bool) -> Bool {
        guard let description = tapDescription else { return false }
        let expected: CATapMuteBehavior = enabled ? .mutedWhenTapped : .unmuted
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyDescription, mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        if enabled != browserOutput || !routeVerified {
            description.muteBehavior = expected
            var value = Unmanaged.passUnretained(description)
            let status = AudioObjectSetPropertyData(tap, &address, 0, nil,
                UInt32(MemoryLayout.size(ofValue: value)), &value)
            guard status == noErr else {
                description.muteBehavior = browserOutput ? .mutedWhenTapped : .unmuted
                routeVerified = false
                return false
            }
            browserOutput = enabled
        }
        routeVerified = observedMuteBehavior() == expected
        return routeVerified
    }

    private func observedMuteBehavior() -> CATapMuteBehavior? {
        var address = AudioObjectPropertyAddress(
            mSelector: kAudioTapPropertyDescription, mScope: kAudioObjectPropertyScopeGlobal,
            mElement: kAudioObjectPropertyElementMain)
        var readback: Unmanaged<CATapDescription>?
        var bytes = UInt32(MemoryLayout.size(ofValue: readback))
        let status = AudioObjectGetPropertyData(tap, &address, 0, nil, &bytes, &readback)
        return status == noErr ? readback?.takeUnretainedValue().muteBehavior : nil
    }

    private func startRouteControl(capturePort: UInt16) {
        let fd = socket(AF_INET, SOCK_DGRAM, 0)
        guard fd >= 0 else { return }
        var local = sockaddr_in()
        local.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        local.sin_family = sa_family_t(AF_INET)
        local.sin_port = routePort.bigEndian
        local.sin_addr = in_addr(s_addr: inet_addr("127.0.0.1"))
        let bound = withUnsafePointer(to: &local) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                Darwin.bind(fd, $0, socklen_t(MemoryLayout<sockaddr_in>.size))
            }
        }
        guard bound == 0, fcntl(fd, F_SETFL, O_NONBLOCK) == 0 else {
            fputs("Hyphy Stage could not open the local device routing socket.\n", stderr)
            Darwin.close(fd)
            return
        }
        routeSocket = fd
        let timer = DispatchSource.makeTimerSource(queue: routeQueue)
        timer.schedule(deadline: .now(), repeating: .milliseconds(120))
        timer.setEventHandler { [weak self] in
            guard let self else { return }
            if ProcessInfo.processInfo.systemUptime >= self.browserLeaseUntil && (self.browserOutput || !self.routeVerified) {
                if !self.setBrowserOutput(false) {
                    // A failed Core Audio write/readback must not keep a potentially
                    // muted tap running. Teardown synchronizes with the route queue.
                    self.routeTimer?.cancel()
                    DispatchQueue.main.async { [weak self] in
                        guard let self else { return }
                        fputs("Hyphy Stage could not restore device output. Closing the capture tap.\n", stderr)
                        self.stop()
                        exit(1)
                    }
                    return
                }
            }
            let capacity = 96
            var buffer = [UInt8](repeating: 0, count: capacity)
            for _ in 0..<8 {
                var peer = sockaddr_in()
                var length = socklen_t(MemoryLayout<sockaddr_in>.size)
                let bytes = withUnsafeMutablePointer(to: &peer) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        recvfrom(fd, &buffer, capacity, 0, $0, &length)
                    }
                }
                if bytes <= 0 { break }
                guard peer.sin_addr.s_addr == inet_addr("127.0.0.1"), peer.sin_port == port.bigEndian else { continue }
                let parts = String(decoding: buffer.prefix(bytes), as: UTF8.self).split(separator: " ", omittingEmptySubsequences: false)
                guard parts.count >= 3, parts[0] == "DAWT2", parts[2].utf8.count == 32,
                      parts[2].utf8.allSatisfy({ (48...57).contains($0) || (97...102).contains($0) }) else { continue }
                let witness: String
                if parts.count == 3 && parts[1] == "status" {
                    switch self.observedMuteBehavior() {
                    case .unmuted: witness = "route \(parts[2]) device"
                    case .mutedWhenTapped: witness = "route \(parts[2]) browser"
                    default: continue
                    }
                } else if addressedMuteProbe(parts, generation: self.generation, port: capturePort,
                                            nowMs: Date().timeIntervalSince1970 * 1000),
                          self.setBrowserOutput(true) {
                    self.browserLeaseUntil = ProcessInfo.processInfo.systemUptime + 1.6
                    witness = "muted \(parts[2])"
                } else {
                    continue
                }
                let reply = Array("DAWT2 \(witness) \(self.generation) \(capturePort)".utf8)
                withUnsafePointer(to: &peer) {
                    $0.withMemoryRebound(to: sockaddr.self, capacity: 1) {
                        _ = sendto(fd, reply, reply.count, 0, $0, length)
                    }
                }
            }
        }
        routeTimer = timer
        timer.resume()
    }

    private func write(_ list: UnsafeMutableAudioBufferListPointer, rate: UInt32) {
        if !observedInputShape {
            observedInputShape = true
            let shapes = list.map { "\($0.mNumberChannels)ch/\($0.mDataByteSize) bytes" }.joined(separator: ", ")
            DispatchQueue.main.async { print("VirtualDJ tap input buffers: \(shapes)"); fflush(stdout) }
        }
        let available = list.filter { $0.mData != nil && $0.mDataByteSize > 0 && $0.mNumberChannels > 0 }
        guard let first = available.first(where:{ $0.mNumberChannels == 2 }) ?? available.first,
              let input = first.mData?.assumingMemoryBound(to: Float.self) else { return }
        let channels = Int(first.mNumberChannels)
        let rightBuffer = channels == 1 ? available.dropFirst().first : nil
        let right = rightBuffer?.mData?.assumingMemoryBound(to: Float.self)
        let leftFrames = Int(first.mDataByteSize) / (MemoryLayout<Float>.size * channels)
        let frames = rightBuffer.map { min(leftFrames, Int($0.mDataByteSize) / MemoryLayout<Float>.size) } ?? leftFrames
        guard frames > 0 else { return }
        var packet = [UInt8](repeating: 0, count: 16 + 4 * 240)
        packet[0] = 67; packet[1] = 87; packet[2] = 80; packet[3] = 67
        func copy<T: FixedWidthInteger>(_ value: T, at: Int) {
            let little = value.littleEndian
            packet.withUnsafeMutableBytes { $0.storeBytes(of: little, toByteOffset: at, as: T.self) }
        }
        copy(rate, at: 4)
        copy(generation, at: 12)
        for start in stride(from: 0, to: frames, by: 240) {
            let count = min(240, frames - start)
            copy(sequence, at: 8); sequence &+= 1
            copy(UInt16(count), at: 14)
            for frame in 0..<count {
                let i = start + frame
                let leftSample = input[i * channels]
                let rightSample = right?[i] ?? input[i * channels + min(1,channels-1)]
                if !observedNonzeroInput && (abs(leftSample) > 0.01 || abs(rightSample) > 0.01) {
                    observedNonzeroInput = true
                    DispatchQueue.main.async { print("VirtualDJ tap has nonzero master signal."); fflush(stdout) }
                }
                func pcm(_ x: Float) -> Int16 {
                    guard x.isFinite else { return 0 }
                    return Int16((max(-1.0, min(1.0, x)) * 32767.0).rounded())
                }
                copy(pcm(leftSample), at: 16+frame*4)
                copy(pcm(rightSample), at: 18+frame*4)
            }
            let sent = packet.withUnsafeBytes { Darwin.send(fd, $0.baseAddress, 16 + count*4, MSG_DONTWAIT) }
            if sent < 0 && errno != EAGAIN && !observedSocketError {
                let code = errno
                observedSocketError = true
                DispatchQueue.main.async { fputs("Local PCM socket error \(code).\n", stderr) }
            }
        }
    }

    func stop() {
        let routeTail = routeQueue.sync {
            routeTimer?.cancel()
            routeTimer = nil
            if routeSocket >= 0 { Darwin.close(routeSocket); routeSocket = -1 }
            return browserLeaseUntil - ProcessInfo.processInfo.systemUptime
        }
        // Let buffered browser audio expire before a controlled tap shutdown.
        if routeTail > 0 { Thread.sleep(forTimeInterval: routeTail) }
        if let callback {
            AudioDeviceStop(device, callback)
            AudioDeviceDestroyIOProcID(device, callback)
            self.callback = nil
        }
        if device != kAudioObjectUnknown { AudioHardwareDestroyAggregateDevice(device); device = kAudioObjectUnknown }
        if tap != kAudioObjectUnknown { AudioHardwareDestroyProcessTap(tap); tap = kAudioObjectUnknown }
        if fd >= 0 { Darwin.close(fd); fd = -1 }
    }
    deinit { stop() }
}

guard #available(macOS 14.2, *) else { fatalError("Hyphy Stage audio requires macOS 14.2 or newer.") }
private let capture = Capture()
do {
    if Bundle.main.bundleURL.pathExtension == "app" {
        let pidPath = Bundle.main.bundleURL.deletingLastPathComponent().appendingPathComponent("vdj-audio.pid")
        try String(getpid()).write(to: pidPath, atomically: true, encoding: .utf8)
    }
    try capture.start()
    signal(SIGTERM, SIG_IGN)
    signal(SIGINT, SIG_IGN)
    let terms = [SIGTERM, SIGINT].map { number -> DispatchSourceSignal in
        let source = DispatchSource.makeSignalSource(signal: number, queue: .main)
        source.setEventHandler { capture.stop(); exit(0) }
        source.resume()
        return source
    }
    withExtendedLifetime(terms) { dispatchMain() }
} catch {
    fputs("\(error)\n", stderr)
    exit(1)
}
