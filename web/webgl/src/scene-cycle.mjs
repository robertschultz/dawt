const sceneIntervals=[84_000,112_000,68_000,96_000,74_000,118_000,90_000,106_000];

export function createSceneCycle(scenes) {
  let due=Infinity, interval=0;

  function schedule(now,enabled) {
    due=enabled&&scenes.length>1?now+sceneIntervals[interval++%sceneIntervals.length]:Infinity;
  }

  function next(now,scene,blocked) {
    if(blocked||now<due)return null;
    due=Infinity;
    return scenes[(scenes.indexOf(scene)+1)%scenes.length]??null;
  }

  return {schedule,next};
}
