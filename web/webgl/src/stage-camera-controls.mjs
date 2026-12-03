import { boothCamFrame } from './booth-cam.mjs';
import { createSleeveArtwork, createSleeveShow } from './sleeve-show.mjs';
import { displayTrackTitle } from './display-track-title.mjs';

const setText = (element,text) => {
  if (element.textContent !== text) element.textContent = text;
};

export function bindStageCameraControls(stage,canExit) {
  const by = id => stage.querySelector('#'+id);
  const panel = by('camera-panel');
  const backToBack = by('back-to-back-option');
  const cameraChoices = new Map(Array.from(panel.querySelectorAll('input[name="stage-camera"]'),input=>[input.value,input]));
  const toggle = by('sleeve-show-toggle');
  const figure = by('sleeve-show');
  const captionTitle = by('sleeve-title');
  const captionArtist = by('sleeve-artist');
  const artMount = by('sleeve-art');
  const tracks = by('booth-cam-tracks');
  const blend = by('booth-cam-blend');
  const meter = by('booth-cam-fader');
  const sides = ['left','right'].map(side => ({side,label:by('booth-cam-'+side+'-label'),
    status:by('booth-cam-'+side+'-status'),title:by('booth-cam-'+side+'-title'),level:by('booth-cam-'+side+'-level')}));
  const sleeve = createSleeveShow();
  const artwork = createSleeveArtwork();
  let camera = 'wide';
  let displayedImage = null;
  let shownColor = null;
  let shownStrength;
  let shownFader;

  try { toggle.checked = localStorage.getItem('dot.sleeveShow') === 'true'; } catch {}
  stage.dataset.sleeveEnabled = String(toggle.checked);
  toggle.addEventListener('change',() => {
    stage.dataset.sleeveEnabled = String(toggle.checked);
    try { localStorage.setItem('dot.sleeveShow',String(toggle.checked)); } catch {}
  });

  function setCamera(value) {
    const choice=cameraChoices.get(value);
    if(!choice||choice.disabled)return;
    camera = value;
    stage.dataset.camera = value;
    choice.checked = true;
  }
  setCamera(camera);
  panel.addEventListener('change',event => {
    if (event.target.matches('input[name="stage-camera"]')) setCamera(event.target.value);
  });
  addEventListener('keydown',event => {
    if (event.key === 'Escape' && camera !== 'wide' && !panel.matches(':popover-open') && canExit()) setCamera('wide');
  });

  function presentArtwork(frame,asset,overhead) {
    const visible = !overhead && frame && asset;
    if (figure.hidden === Boolean(visible)) figure.hidden = !visible;
    const image = visible ? asset.image : null;
    if (image !== displayedImage) {
      displayedImage = image;
      if (image) {
        image.alt = '';
        artMount.replaceChildren(image);
      } else artMount.replaceChildren();
    }
    if (!visible) return;
    const title = displayTrackTitle(frame.track.title);
    setText(captionTitle,title);
    setText(captionArtist,frame.track.artist || '');
    const color = asset.palette?.[0] || '#49485d';
    if (shownColor !== color) {
      shownColor = color;
      figure.style.setProperty('--sleeve-accent',color);
    }
    if (shownStrength !== frame.strength) {
      shownStrength = frame.strength;
      figure.style.setProperty('--sleeve-strength',String(frame.strength));
    }
  }

  function update(input) {
    const overhead = camera === 'booth';
    const selected = sleeve.update({...input,enabled:toggle.checked});
    const asset = artwork.update(selected);
    presentArtwork(selected,asset,overhead);
    const booth = overhead ? boothCamFrame(input) : null;
    if (tracks.hidden === overhead) tracks.hidden = !overhead;
    if (booth) {
      for (const {side,label,status,title,level} of sides) {
        const current = booth[side];
        setText(label,current.label);
        setText(status,current.status);
        setText(title,current.title);
        level.hidden = !booth.mixing || current.level === null;
        if (!level.hidden && level.value !== current.level) level.value = current.level;
      }
      blend.hidden = booth.fader === null;
      if (booth.fader !== null && shownFader !== booth.fader) {
        shownFader = booth.fader;
        meter.style.setProperty('--fader-travel', booth.fader * 100 + '%');
        meter.setAttribute('aria-valuenow',String(Math.round(booth.fader*100)));
        meter.setAttribute('aria-valuetext',Math.round((1-booth.fader)*100) + '% left, ' +
          Math.round(booth.fader*100) + '% right');
      }
    }
    return {
      boothCam:overhead, boothCamState:booth, cinematic:camera === 'cinematic',cameraView:camera,
      sleeveShow:selected && asset ? {...selected,...asset} : null,
    };
  }

  function setBackToBackAvailable(available) {
    const choice=cameraChoices.get('back-to-back');
    if(!available&&camera==='back-to-back')setCamera('wide');
    choice.disabled=!available;
    backToBack.hidden=!available;
  }

  return {update,setBackToBackAvailable};
}
