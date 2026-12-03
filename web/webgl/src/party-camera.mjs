const directorShots = ['stage-reveal','left-wing','front-row','right-wing'];
const partyViews = new Set(['director','front-row','after-dark','back-to-back']);
const takeoverSpacing=[32,64,48,80,48];
export const performersOnStage=['dot','bear','fox'];

// Work in stage units and use the existing camera to keep the horizon level.
// A portrait display gets extra room so the booth and record sleeve stay in frame.
function compose(pose,shot,aspect,table,crates) {
  const wide = Math.max(0,Math.min(1,(aspect-.85)/.7));
  const face = crates?2.63:table?1.99:1.17;
  pose.shot=shot;
  pose.x=0;
  pose.y=3.18;
  pose.aimX=0;
  pose.aimY=crates?1.85:table?1.54:1.18;
  pose.distance=1;
  if(shot==='front-row') {
    pose.x=.27*wide;
    pose.y=face-.15;
    pose.aimY=table||crates?face-.48:face;
    pose.distance=1-.23*wide;
  } else if(shot==='left-wing'||shot==='right-wing') {
    const side=shot==='left-wing'?-1:1;
    pose.x=side*1.95*wide;
    pose.y=face+.49;
    pose.aimX=side*.15*wide;
    pose.distance=1-.11*wide;
  } else if(shot==='handoff') {
    pose.y=face+1.09;
    pose.aimY=face-.53;
    pose.distance=1-.10*wide;
  } else if(shot==='after-dark') {
    pose.x=-.67*wide;
    pose.y=face+.21;
    pose.aimY=face-.28;
    pose.distance=1-.12*wide;
  } else if(shot==='back-to-back') {
    pose.y=face+.34;
    pose.aimY=face-.55;
    pose.distance=1+.05*wide;
  } else {
    pose.y=3.38;
    pose.distance=1+.09*wide;
  }
}

export function createPartyCamera() {
  const pose={};
  let mode,track,beatBefore,phraseStart;
  let shotIndex=0,mixTime=0;

  return function partyCamera(view,frame,aspect,dt,reduced) {
    if(mode!==view) {
      mode=view;
      shotIndex=0;
      track=null;
      beatBefore=phraseStart=undefined;
      mixTime=0;
    }
    if(!partyViews.has(view))return null;
    const {playing,mixing,currentRecord,beat,showTable,showCrates}=frame;
    let shot=view;
    if(view==='director') {
      const hasClock=playing&&currentRecord&&Number.isFinite(beat);
      if(!hasClock||reduced) {
        track=null;
        beatBefore=phraseStart=undefined;
        mixTime=0;
        shotIndex=0;
      } else {
        // New recordings and seeks re-anchor the current shot. The director
        // never advances from missing telemetry or a large clock discontinuity.
        if(track!==currentRecord || !Number.isFinite(beatBefore) || beat<beatBefore-.25 || beat-beatBefore>3) {
          track=currentRecord;
          phraseStart=beat;
        }
        beatBefore=beat;
        if(mixing) {
          mixTime=2.4;
          phraseStart=beat;
        } else if(mixTime>0) {
          mixTime=Math.max(0,mixTime-dt);
        } else if(beat-phraseStart>=(shotIndex===0?16:32)) {
          shotIndex++;
          phraseStart=beat;
        }
      }
      shot=mixTime>0?'handoff':directorShots[shotIndex%directorShots.length];
    }
    compose(pose,shot,aspect,showTable,showCrates);
    return pose;
  };
}

export function createBackToBack() {
  const slot={current:null,previous:null,travel:1};
  let recording,beatBefore,beats=0,turn=0;

  return function backToBack(enabled,cast,frame,dt,reduced) {
    if(!enabled||cast.length<2) {
      slot.current=slot.previous=null;
      slot.travel=1;
      recording=beatBefore=undefined;
      beats=turn=0;
      return null;
    }
    if(!cast.includes(slot.current))slot.current=cast[0];
    if(reduced||!cast.includes(slot.previous)) {
      slot.previous=null;
      slot.travel=1;
    }
    const {playing,currentRecord,mixing,beat}=frame;
    if(playing&&currentRecord&&Number.isFinite(beat)) {
      const step=recording===currentRecord?beat-beatBefore:NaN;
      // Keep the set clock across track changes and ignore discontinuities.
      if(step>0&&step<=3)beats+=step;
      recording=currentRecord;
      beatBefore=beat;
      const nextTurn=takeoverSpacing[turn%takeoverSpacing.length];
      if(beats>=nextTurn && (!mixing||beats>=nextTurn+16)) {
        slot.previous=reduced?null:slot.current;
        slot.current=cast[(cast.indexOf(slot.current)+1)%cast.length];
        slot.travel=reduced?1:0;
        beats=0;
        turn++;
      }
    } else {
      recording=beatBefore=undefined;
    }
    if(slot.previous!==null) {
      slot.travel=Math.min(1,slot.travel+dt/1.65);
      if(slot.travel===1)slot.previous=null;
    }
    return slot;
  };
}
