class VirtualDJOutput extends AudioWorkletProcessor {
  constructor() {
    super();
    this.left=new Float32Array(32768);
    this.right=new Float32Array(this.left.length);
    this.read=0;
    this.write=0;
    this.rate=sampleRate;
    this.active=false;
    this.expires=0;
    this.port.onmessage=({data})=>{
      if(data.reset||data.revoke){
        this.expires=0;
        if(data.reset)this.anchor=null;
        this.flush();
        return;
      }
      if(data.anchor){
        this.anchor={frame:data.frame,wall:data.wall};
        return;
      }
      if(data.permit){
        const now=Date.now(), remaining=data.expires-now;
        if(!this.clockTrusted(now)||remaining<=0||remaining>900||!Number.isFinite(remaining)
          ||!Number.isFinite(data.frameDeadline)||data.frameDeadline<=currentFrame||data.expires<=this.expires)return;
        if(!this.permitted(now)||data.generation!==this.permitGeneration||data.revision!==this.permitRevision)this.flush();
        this.permitGeneration=data.generation;
        this.permitRevision=data.revision;
        this.accepted=now;
        this.permitSerial=data.serial;
        this.expires=data.expires;
        this.expiryFrame=Math.min(data.frameDeadline,currentFrame+Math.floor(remaining/1000*sampleRate));
        return;
      }
      const {pcm,rate,generation}=data;
      if(generation!==this.permitGeneration||!this.permitted())return;
      if(generation!==this.generation||rate!==this.rate){
        this.generation=generation;
        this.rate=rate;
        this.read=this.write=0;
        this.active=false;
      }
      for(let i=0;i<pcm.length;i+=2){
        const slot=this.write++%this.left.length;
        this.left[slot]=pcm[i]/32768;
        this.right[slot]=pcm[i+1]/32768;
      }
      if(this.write-this.read>this.rate*.24)this.read=this.write-Math.round(this.rate*.085);
    };
  }
  flush() {
    this.read=this.write=0;
    this.active=false;
  }
  clockTrusted(now) {
    if(!this.anchor)return false;
    return now+100>=this.anchor.wall+(currentFrame-this.anchor.frame)/sampleRate*1000;
  }
  permitted(now=Date.now()) {
    return this.expires>now&&now>=this.accepted&&currentFrame<this.expiryFrame&&this.clockTrusted(now);
  }
  process(inputs,[output]) {
    const [left,right]=output;
    if(!left||!right)return true;
    if(!this.permitted()){
      if(this.expires){
        this.port.postMessage({type:'route-lost',serial:this.permitSerial});
        this.expires=0;
        this.flush();
      }
      return true;
    }
    if(!this.active){
      if(this.write-this.read<this.rate*.065)return true;
      this.active=true;
    }
    const step=this.rate/sampleRate;
    for(let i=0;i<left.length;i++){
      const index=Math.floor(this.read);
      if(index+1>=this.write){
        this.active=false;
        this.port.postMessage({type:'underrun'});
        break;
      }
      const amount=this.read-index;
      const here=index%this.left.length, next=(index+1)%this.left.length;
      left[i]=this.left[here]+amount*(this.left[next]-this.left[here]);
      right[i]=this.right[here]+amount*(this.right[next]-this.right[here]);
      this.read+=step;
    }
    return true;
  }
}
registerProcessor('virtualdj-output',VirtualDJOutput);
