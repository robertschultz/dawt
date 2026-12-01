const {createReadStream} = require('node:fs');
const {lstat} = require('node:fs/promises');
const {createServer,request:httpRequest} = require('node:http');
const {join} = require('node:path');
const {pipeline} = require('node:stream/promises');
const models = require('./public-models.json');
const {createVirtualDJAudio,listenerRequest,AUDIO_PROTOCOL_HEADER,AUDIO_PROTOCOL_VERSION} = require('./src/virtualdj-audio.cjs');
const {openMasterMeterFile} = require('./src/master-meter.cjs');

const headers = {
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob: https://geo-media.beatport.com https://media.beatport.com; style-src 'self' 'unsafe-inline'; media-src 'self' blob:; worker-src 'self' blob:; frame-ancestors 'none'; object-src 'none'",
};
const files = new Map([
  ['/', ['dist/dj.html','text/html; charset=utf-8']],
  ['/dj', ['dist/dj.html','text/html; charset=utf-8']],
  ['/dj.js', ['dist/dj.js','text/javascript; charset=utf-8']],
  ['/dj.css', ['src/dj.css','text/css; charset=utf-8']],
  ['/dj-audio-worklet.js', ['src/virtualdj-worklet.js','text/javascript; charset=utf-8']],
  ...Object.keys(models).map(name=>[`/models/${name}.glb`,[`models/${name}.glb`,'model/gltf-binary']]),
]);

function json(response,status,value) {
  response.writeHead(status,{...headers,'content-type':'application/json; charset=utf-8'}).end(JSON.stringify(value));
}

async function serve(response,file,head) {
  const [name,type]=file;
  const path=join(__dirname,name);
  if(type==='model/gltf-binary'&&!await modelsDirectory())
    return response.writeHead(404,headers).end();
  const metadata=await lstat(path).catch(()=>null);
  if(!metadata?.isFile())return response.writeHead(404,headers).end();
  response.writeHead(200,{...headers,'content-type':type,'content-length':metadata.size});
  if(head)return response.end();
  try{await pipeline(createReadStream(path),response);}
  catch{response.destroy();}
}

async function modelsDirectory() {
  const metadata=await lstat(join(__dirname,'models')).catch(()=>null);
  return metadata?.isDirectory()===true;
}

function loopbackRelay(value) {
  if(!value)return null;
  const url=new URL(value);
  if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||url.href!==url.origin+'/')
    throw Error('Audio relay upstream must be a loopback HTTP origin.');
  return url;
}

async function relayAudio(response,relay,query) {
  const disconnect=new AbortController();
  const expires=setTimeout(()=>disconnect.abort(),2500);
  response.once('close',()=>disconnect.abort());
  try {
    const target=new URL('/dj-audio',relay);
    target.search=query.toString();
    const stream=await new Promise((resolve,reject)=>{
      const request=httpRequest(target,{
        signal:disconnect.signal,headers:{'sec-fetch-site':'same-origin'},
      },resolve);
      request.once('error',reject);
      request.end();
    });
    clearTimeout(expires);
    if(stream.statusCode!==200){
      stream.destroy();
      const status=[400,409,426].includes(stream.statusCode)?stream.statusCode:503;
      return response.writeHead(status,headers).end();
    }
    if(stream.headers[AUDIO_PROTOCOL_HEADER]!==AUDIO_PROTOCOL_VERSION){
      stream.destroy();
      return response.writeHead(426,headers).end();
    }
    response.writeHead(200,{...headers,'content-type':'application/octet-stream',
      [AUDIO_PROTOCOL_HEADER]:AUDIO_PROTOCOL_VERSION});
    response.flushHeaders();
    await pipeline(stream,response);
  }catch{
    if(!response.headersSent)response.writeHead(503,headers).end();
    else response.destroy();
  }finally{clearTimeout(expires);}
}

const SPEECH_DISPATCH_MS=400;
const SPEECH_SETTLE_MS=1550; // Native delivery bound, lease, release envelope, and output buffer.

function programSpeechRoute(audio) {
  let browserClaims=0;
  // A replaced Stage cannot see the prior receiver's last native lease.
  let nativeReleaseAt=performance.now()+SPEECH_DISPATCH_MS+SPEECH_SETTLE_MS;
  return {
    permit(body){
      const route=audio?.status();
      if(!route)return false;
      const now=Date.now();
      if(!Number.isSafeInteger(body.observedAtMs)||body.observedAtMs>now+20||now-body.observedAtMs>220)
        return false;
      const remaining=Math.min(SPEECH_DISPATCH_MS,SPEECH_DISPATCH_MS+body.observedAtMs-now);
      if(body.speaking===true){
        if(browserClaims||route.physicalRoute!=='device'||route.browserOutput)body.speaking=false;
        else nativeReleaseAt=Math.max(nativeReleaseAt,performance.now()+remaining+SPEECH_SETTLE_MS);
      }
      body.expiresAtMs=now+remaining;
      return true;
    },
    async browser(request,response,claim){
      ++browserClaims;
      try{
        const wait=Math.ceil(nativeReleaseAt-performance.now());
        if(wait>0)await new Promise(resolve=>setTimeout(resolve,wait));
        if(!request.aborted&&!response.destroyed)claim();
      }finally{--browserClaims;}
    },
  };
}

async function command(request,response,path,engine,speechRoute) {
  if(request.headers.origin!==`http://${request.headers.host}`||request.headers['x-dot-afterhours']!=='1')
    return response.writeHead(403,headers).end();
  const chunks=[];
  let size=0;
  try {
    for await(const chunk of request.iterator({destroyOnReturn:false})){
      size+=chunk.length;
      if(size>(path==='/dj-voice'?65536:4096)){
        request.resume();
        return json(response,413,{error:'Request is too large.'});
      }
      chunks.push(chunk);
    }
    const body=JSON.parse(Buffer.concat(chunks).toString());
    if(!body||typeof body!=='object'||Array.isArray(body))return json(response,400,{error:'Invalid action.'});
    if(path==='/dj-voice'&&body.action==='program-speech'&&!speechRoute.permit(body))
      return json(response,200,{accepted:false});
    const operation=path==='/dj-voice'?engine.voice:engine.run;
    return json(response,200,await operation(body));
  }catch(error){return json(response,error.status||400,{error:error.message});}
}

function createWebGLServer({engine=require('../src/hyphy-engine.cjs'),audio=null,relay=null}={}) {
  const speechRoute=programSpeechRoute(audio);
  const server=createServer(async(request,response)=>{
    const address=server.address();
    const host=request.headers.host;
    if(!address||!['127.0.0.1','localhost'].some(name=>host===`${name}:${address.port}`)
        ||request.headers['sec-fetch-site']==='cross-site')return response.writeHead(403,headers).end();
    const [path,rawQuery]=request.url.split('?',2);
    if(request.method==='POST'&&(path==='/dj-native'||path==='/dj-voice'))
      return command(request,response,path,engine,speechRoute);
    if(request.method==='HEAD'&&files.has(path))return serve(response,files.get(path),true);
    if(request.method!=='GET')return response.writeHead(405,headers).end();
    if(files.has(path))return serve(response,files.get(path),false);
    if(path==='/health'){
      const ready=await modelsDirectory()&&await Promise.all(
        Object.keys(models).map(name=>lstat(join(__dirname,'models',name+'.glb')).catch(()=>null)),
      ).then(entries=>entries.every(entry=>entry?.isFile()));
      return json(response,200,{renderer:'webgl',modelsReady:ready,
        audio:relay?{source:'local-relay'}:audio?.status()??null});
    }
    if(path==='/dj-native'||path==='/dj-activity'){
      try{return json(response,200,await (path==='/dj-native'?engine.getState():engine.getActivity()));}
      catch(error){return json(response,503,{program:null,state:null,error:error.message});}
    }
    if(path==='/dj-audio'){
      if(request.headers['sec-fetch-site']!=='same-origin')return response.writeHead(403,headers).end();
      const query=new URLSearchParams(rawQuery);
      if(relay||audio){
        const listener=listenerRequest(query);
        if(listener.status)return response.writeHead(listener.status,headers).end();
      }
      if(relay)return relayAudio(response,relay,query);
      if(audio)return speechRoute.browser(request,response,()=>audio.listen(response,headers,query));
      return response.writeHead(503,headers).end();
    }
    if(/^\/api\/track-artwork\/[a-f0-9]{64}$/.test(path)){
      try{
        const cover=await engine.artwork(path);
        if(cover)return response.writeHead(200,{...headers,'content-type':cover.type,
          'content-length':cover.data.length,'cache-control':'private, max-age=300'}).end(cover.data);
      }catch{}
    }
    return response.writeHead(404,headers).end();
  });
  server.once('close',()=>audio?.close());
  return server;
}

if(require.main===module){
  const port=Number(process.env.HYPHY_STAGE_WEBGL_PORT??8181);
  if(!Number.isInteger(port)||port<0||port>65535)throw Error('Invalid local WebGL port.');
  const relay=loopbackRelay(process.env.HYPHY_STAGE_AUDIO_UPSTREAM);
  const udp=process.env.HYPHY_STAGE_WEBGL_AUDIO_UDP_PORT;
  if(udp&&relay)throw Error('Choose one local audio source.');
  const meterPath=process.env.HYPHY_STAGE_MASTER_METER_FILE;
  if(meterPath&&!udp)throw Error('Set the master meter on the Stage instance that receives VirtualDJ audio over UDP.');
  const meter=meterPath?openMasterMeterFile(meterPath):null;
  let audio;
  try{audio=udp?createVirtualDJAudio(Number(udp),{onMasterWindow:meter?.write}):null;}
  catch(error){meter?.close();throw error;}
  const server=createWebGLServer({audio,relay});
  server.once('close',()=>meter?.close());
  server.listen(port,'127.0.0.1',()=>console.log(`Hyphy Stage WebGL: http://127.0.0.1:${server.address().port}/dj`));
}

module.exports={createWebGLServer,loopbackRelay};
