function coverScale(image) {
  const size=80;
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=size;
  const context=canvas.getContext('2d',{willReadFrequently:true});
  if(!context)return 1;
  context.drawImage(image,0,0,size,size);
  let pixels;
  try{pixels=context.getImageData(0,0,size,size).data;}catch{return 1;}

  // Some catalog artwork includes a flat matte inside the image itself.
  // Trim narrow, matching bands without zooming ordinary full-bleed covers.
  const maxBand=10;
  function edgeBand(vertical,reverse,light) {
    for(let band=0;band<maxBand;band++){
      const edge=reverse?size-1-band:band;
      let matching=0;
      for(let span=8;span<size-8;span++){
        const offset=(vertical?span*size+edge:edge*size+span)*4;
        const r=pixels[offset],g=pixels[offset+1],b=pixels[offset+2];
        if(light?Math.min(r,g,b)>=239:Math.max(r,g,b)<=20)matching++;
      }
      if(matching<(size-16)*.95)return band;
    }
    return 0;
  }
  let trim=0;
  for(const light of [false,true]){
    for(const vertical of [false,true]){
      const near=edgeBand(vertical,false,light),far=edgeBand(vertical,true,light);
      if(near>=2&&far>=2&&Math.abs(near-far)<=2)trim=Math.max(trim,near,far);
    }
  }
  return trim?size/(size-2*(trim+1)):1;
}

export function createNowRecord(stage) {
  const carrier=document.createElement('div');
  carrier.className='record-carrier';
  const face=document.createElement('div');
  face.className='vinyl-face';
  const circle=document.createElement('div');
  circle.className='vinyl-label';
  face.append(circle);
  carrier.append(face);
  stage.append(carrier);

  let displayedKey='', preferredUrl='', alternateUrl='';
  let retries=0, retryAt=0;
  let cover, preload;
  function warm(url) {
    if(!url||url===preferredUrl||url===preload?.getAttribute('src'))return;
    preload=new Image();
    preload.referrerPolicy='no-referrer';
    if(!url.startsWith('/'))preload.crossOrigin='anonymous';
    preload.src=url;
  }

  function show(url, cors=Boolean(url&&!url.startsWith('/'))) {
    cover?.remove();
    cover=null;
    if(!url)return;
    const image=document.createElement('img');
    cover=image;
    image.alt='';
    image.hidden=true;
    image.referrerPolicy='no-referrer';
    if(cors)image.crossOrigin='anonymous';
    image.addEventListener('load',()=>{
      if(cover!==image||!image.naturalWidth)return;
      image.style.setProperty('--cover-scale',String(coverScale(image)));
      image.hidden=false;
      retryAt=0;
    });
    image.addEventListener('error',()=>{
      if(cover!==image)return;
      if(cors){
        show(url,false);
      }else if(url===preferredUrl&&alternateUrl&&alternateUrl!==preferredUrl){
        show(alternateUrl);
      }else if(retries<3){
        retryAt=performance.now()+750*2**retries++;
      }
    });
    circle.append(image);
    image.src=url;
  }

  function present(key,url,playing,fallback='') {
    stage.hidden=!key;
    carrier.classList.toggle('spinning',Boolean(key&&playing));
    const fallbackChanged=alternateUrl!==fallback;
    alternateUrl=fallback;
    if(key!==displayedKey||url!==preferredUrl||(fallbackChanged&&fallback&&cover?.hidden)){
      displayedKey=key;
      preferredUrl=url;
      retries=retryAt=0;
      show(url);
    }else if(retryAt&&performance.now()>=retryAt){
      // A cover can be published before the provider fetch has completed.
      retryAt=0;
      show(preferredUrl);
    }
  }
  return {present,warm};
}
