const MAX_TEXT=1600;
const POLL_INTERVAL=1100;
const MAX_WAIT=180000;
const DELIVERY_UNKNOWN='Could not confirm delivery. Check DJ Activity before sending again.';
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms));

async function action(payload) {
  const response=await fetch('/dj-chat',{
    method:'POST',
    headers:{'content-type':'application/json','x-dot-afterhours':'1'},
    body:JSON.stringify(payload),
    signal:AbortSignal.timeout(payload.action==='send'?17000:4500),
  });
  const result=await response.json();
  if(!response.ok)throw Object.assign(Error(result.error||'DAWT could not receive your message.'),{status:response.status});
  return result;
}

function appendTurn(log,role,message) {
  const row=document.createElement('li');
  row.className='chat-turn';
  row.dataset.role=role;
  const speaker=document.createElement('span');
  speaker.className='chat-speaker';
  speaker.textContent=role==='user'?'You':'DAWT';
  const text=document.createElement('p');
  text.className='chat-text';
  text.textContent=message;
  row.append(speaker,text);
  log.append(row);
  while(log.childElementCount>32)log.firstElementChild.remove();
  return text;
}

export function bindDawtChat({panel,form,input,send,status,log,onPlayback=()=>{}}) {
  const history=log.parentElement;
  let followHistory=true;
  let sending=false;
  let turn=null;
  function scrollLatest() {
    if(followHistory&&panel.matches(':popover-open'))history.scrollTop=history.scrollHeight;
  }
  history.addEventListener('scroll',()=>{
    if(panel.matches(':popover-open'))
      followHistory=history.scrollHeight-history.clientHeight-history.scrollTop<32;
  });
  panel.addEventListener('toggle',scrollLatest);
  function syncComposer() {
    const length=input.value.trim().length;
    send.disabled=sending||!length||length>MAX_TEXT;
  }
  function setStatus(message) {
    status.textContent=message;
    status.hidden=!message;
    if(message)status.dataset.error='true';
    else delete status.dataset.error;
  }
  function show(task,receipt) {
    if(turn!==task)return;
    if(task.line.textContent!==receipt.message)task.line.textContent=receipt.message;
    scrollLatest();
    if(receipt.playbackStarted)onPlayback();
  }
  async function confirmDelivery(messageId) {
    for(let attempt=0;attempt<4;attempt++){
      try{return await action({action:'progress',messageId});}
      catch{if(attempt<3)await pause(POLL_INTERVAL);}
    }
    throw Error(DELIVERY_UNKNOWN);
  }
  async function follow(task,receipt) {
    const until=Date.now()+MAX_WAIT;
    while(turn===task&&receipt.working&&Date.now()<until){
      await pause(POLL_INTERVAL);
      if(turn!==task)return;
      try{
        receipt=await action({action:'progress',messageId:task.messageId});
        show(task,receipt);
      }catch(error){
        if(error.status===404){
          show(task,{message:'This request is no longer visible. Check DJ Activity for the current status.'});
          return;
        }
      }
    }
    if(turn===task&&receipt.working)
      show(task,{message:'DAWT is taking longer than expected. Check DJ Activity for the current status.'});
  }
  input.addEventListener('input',syncComposer);
  input.addEventListener('keydown',event=>{
    if(event.key!=='Enter'||event.shiftKey||event.isComposing||event.keyCode===229)return;
    event.preventDefault();
    if(!send.disabled)form.requestSubmit(send);
  });
  form.addEventListener('submit',async event=>{
    event.preventDefault();
    const text=input.value.trim();
    if(sending||!text||text.length>MAX_TEXT)return;
    sending=true;
    const messageId=crypto.randomUUID();
    input.value='';
    syncComposer();
    setStatus('');
    appendTurn(log,'user',text);
    const task={messageId,line:appendTurn(log,'dawt','Sending…'),working:false};
    followHistory=true;
    scrollLatest();
    try{
      let receipt;
      try{receipt=await action({action:'send',messageId,text});}
      catch(error){
        if(error.status>=400&&error.status<500&&error.status!==404)throw error;
        receipt=await confirmDelivery(messageId);
      }
      if(turn?.working)turn.line.textContent='A newer message was sent. Check DJ Activity for the earlier request.';
      turn=task;
      show(task,receipt);
      task.working=receipt.working;
      if(receipt.working)void follow(task,receipt).finally(()=>{task.working=false;});
    }catch(error){
      setStatus(error.message||DELIVERY_UNKNOWN);
      const declined=error.status>=400&&error.status<500;
      task.line.textContent=declined?'Message declined.':'Delivery unconfirmed.';
      if(!input.value&&declined)input.value=text;
    }finally{
      sending=false;
      syncComposer();
    }
  });
  syncComposer();
}
