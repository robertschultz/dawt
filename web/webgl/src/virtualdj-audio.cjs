const {createSocket}=require('node:dgram');

function createVirtualDJAudio(port) {
  if (!Number.isInteger(port)||port<1024||port>65535) throw Error('Invalid VirtualDJ audio input port');
  const input=createSocket('udp4');
  const routePort=18777;
  const listeners=new Set();
  let audible=null;
  let lastRouteReply=0;
  let routeReady=0;
  let packets=[];
  let lastPacket=0;
  let lastSignal=0;
  input.on('error',error=>console.error('DOT_AUDIO_RELAY',error.message));
  input.on('message',(packet,peer)=>{
    if(peer.address==='127.0.0.1'&&peer.port===routePort){
      const confirmed=packet.toString();
      if(confirmed==='DAWT browser audio ready'||confirmed==='DAWT device audio ready'){
        routeReady=Date.now();
        lastRouteReply=confirmed==='DAWT browser audio ready'?routeReady:0;
        return;
      }
    }
    if(packet.length<20||packet.toString('ascii',0,4)!=='CWPC')return;
    const rate=packet.readUInt32LE(4), frames=packet.readUInt16LE(14);
    if(rate<32000||rate>96000||frames<1||frames>240||packet.length!==16+4*frames)return;
    const now=Date.now();
    lastPacket=now;
    if(now-lastSignal>150){
      for(let offset=16;offset<packet.length;offset+=2){
        if(Math.abs(packet.readInt16LE(offset))>128){lastSignal=now;break;}
      }
    }
    if(listeners.size&&packets.length<128)packets.push(packet);
  });
  input.bind(port,'127.0.0.1');
  function route(browser) {
    input.send(browser?'DAWT browser audio':'DAWT device audio',routePort,'127.0.0.1',()=>{});
  }
  const routeTimer=setInterval(()=>{
    route(Boolean(audible)&&Date.now()-lastPacket<1200);
  },500).unref();
  const publishTimer=setInterval(()=>{
    if(!packets.length)return;
    const batch=Buffer.concat(packets);
    packets=[];
    for(const response of listeners){
      if(response.writableNeedDrain)response.destroy();
      else response.write(batch);
    }
  },20).unref();
  return {
    close(){
      clearInterval(routeTimer);
      clearInterval(publishTimer);
      for(const response of listeners)response.destroy();
      input.close();
    },
    listen(response,headers,query=new URLSearchParams()) {
      const listener=query.get('listener');
      if(listener!==null&&!/^[a-f0-9-]{36}$/.test(listener))return response.writeHead(400,headers).end();
      if(listener&&audible&&audible.id!==listener&&query.get('claim')!=='1')
        return response.writeHead(409,headers).end();
      if(listeners.size>=8)return response.writeHead(503,headers).end();
      if(listener){
        const previous=audible;
        audible={id:listener,response};
        previous?.response.end();
      }
      response.writeHead(200,{...headers,'content-type':'application/octet-stream'});
      response.flushHeaders();
      listeners.add(response);
      response.on('close',()=>{
        listeners.delete(response);
        if(audible?.response===response){
          audible=null;
          lastRouteReply=0;
          route(false);
        }
      });
    },
    status:()=>({capture:Date.now()-lastPacket<1600,signal:Date.now()-lastSignal<1600,
      browserOutput:Boolean(audible),routeReady:Date.now()-routeReady<1700,
      deviceMuted:Boolean(audible)&&Date.now()-lastRouteReply<1700})
  };
}
module.exports={createVirtualDJAudio};
