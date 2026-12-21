
function embeddedBlobUrl(file){
  if(blobUrls[file])return blobUrls[file];
  var b64=EMBEDDED_AUDIO[file];
  if(!b64)throw new Error("missing embedded audio: "+file);
  var bin=atob(b64),bytes=new Uint8Array(bin.length);
  for(var i=0;i<bin.length;i++)bytes[i]=bin.charCodeAt(i);
  blobUrls[file]=URL.createObjectURL(new Blob([bytes],{type:"audio/ogg"}));
  return blobUrls[file];
}

/* Playback sources, best first: the real audio file (a normal media URL
   the OS media session can own in the background), then the other codec's
   file, then the embedded copy as a last resort for a standalone file /
   offline cache miss. Blob-only playback was a suspect in the
   stops-after-leaving bug, so it is no longer the first choice. */
var audioBin=document.getElementById("audio-bin");
var canOgg=null,canM4a=null;
function codecSupport(){
  if(canOgg!==null)return;
  var t=document.createElement("audio");
  canOgg=!!t.canPlayType('audio/ogg; codecs="opus"');
  canM4a=!!t.canPlayType('audio/mp4; codecs="mp4a.40.2"');
}
function sourceChain(file){
  codecSupport();
  var chain=[];
  /* AAC first: Chrome reports duration=Infinity for these Ogg Opus loops
     (treats them as a live stream, no proper background media session,
     paused seconds after leaving the app); the .m4a reports a finite
     60s, which is what Android's media notification wants. */
  if(canM4a)chain.push("assets/audio/"+file+".m4a");
  if(canOgg)chain.push("assets/audio/"+file+".ogg");
  if(canOgg)chain.push("blob:"+file);
  return chain;
}
function dropEntry(entry){
  var i=mediaEntries.indexOf(entry);
  if(i>=0)mediaEntries.splice(i,1);
  if(entry.el&&entry.el.parentNode)entry.el.parentNode.removeChild(entry.el);
}

var ctxIdleTimer=0;
function scheduleCtxSuspend(){
  /* the click context must not sit running (silent) holding audio focus
     while the media elements are trying to play in the background */
  clearTimeout(ctxIdleTimer);
  ctxIdleTimer=setTimeout(function(){
    if(actx&&actx.state==="running")actx.suspend();
  },2500);
}
function ensureCtx(){
  clearTimeout(ctxIdleTimer);
  try{if(navigator.audioSession)navigator.audioSession.type="playback";}catch(e){}
  if(!actx){
    var AC=window.AudioContext||window.webkitAudioContext;
    if(AC)actx=new AC();
  }
  if(actx&&actx.state==="suspended")actx.resume();
  scheduleCtxSuspend();
}

/* ---- media-element playback (background-safe) ---- */
function playEntry(entry){
  if(!entry||entry.playPending||!entry.el.paused)return;
  entry.intentional=false;entry.playPending=true;
  entry.el.muted=false;
  /* media-session metadata/artwork in place BEFORE play() so Android
     creates the background media notification straight away */
  syncMediaSession();
  var pr;
  try{pr=entry.el.play();}catch(e){entry.playPending=false;return;}
  if(pr&&pr.then)pr.then(function(){entry.playPending=false;},
    function(){
      entry.playPending=false;
      if(entry.fallingBack)return; /* error handler is swapping source */
      var c=chanL(entry.key,entry.layer);
      c.loading=false;
      if(c.on&&state.playing&&!document.hidden)showBig("TAP AGAIN","SOUND BLOCKED");
      refreshScreen();
    });
  else entry.playPending=false;
}
/* fade an element out, then pause and drop it */
function retireEntry(entry){
  if(!entry||entry.retired)return;
  entry.retired=true;entry.target=0;entry.pauseWhenSilent=true;
  startRamp();
  setTimeout(function(){
    entry.intentional=true;
    try{entry.el.pause();}catch(e){}
    dropEntry(entry);
  },2600);
}
/* smooth volume ramps for fades / crossfades / timer fade-out.
   An interval, not rAF, so it is not tied to painting. */
function startRamp(){
  if(rampTimer)return;
  rampTimer=setInterval(function(){
    var busy=false;
    for(var i=mediaEntries.length-1;i>=0;i--){
      var e=mediaEntries[i],v=e.el.volume,d=e.target-v;
      if(Math.abs(d)>0.004){
        busy=true;
        e.el.volume=Math.max(0,Math.min(1,v+d*(e.rampK||0.18)));
      }else if(v!==e.target){
        e.el.volume=e.target;
      }
      if(e.target<=0.001&&e.el.volume<0.01){
        e.el.volume=0;
        if(e.pauseWhenSilent&&!e.el.paused){
          e.intentional=true;
          try{e.el.pause();}catch(err){}
        }
        if(e.retired&&e.el.paused)dropEntry(e);
      }
    }
    if(!busy){clearInterval(rampTimer);rampTimer=0;}
  },40);
}
/* if we are meant to be playing, make sure every live element really is.
   Called on hide (leaving the app / screen off) and on return: the media
   elements should simply keep playing, this only repairs a browser pause. */
function assertPlaying(){
  if(!state.playing)return;
  activeLayers().forEach(function(a){
    var c=chanL(a.key,a.layer);
    if(c.live&&c.live.el.paused)playEntry(c.live);
  });
  syncMediaSession();
}

/* ---- sleep timer on a wall-clock deadline, so it still fires (and fades)
   while the app is in the background and rAF is stopped ---- */
var timerWake=0;
function updateTimerLeft(){
  if(state.timerEndAt)
    state.timerLeft=Math.max(0,(state.timerEndAt-Date.now())/1000);
}
function scheduleTimerWake(){
  clearTimeout(timerWake);
  if(!state.timerEndAt)return;
  var ms=state.timerEndAt-Date.now();
  var delay=ms>31000?ms-30000:Math.min(ms,1000);
  timerWake=setTimeout(onTimerWake,Math.max(50,delay));
}
function onTimerWake(){
  updateTimerLeft();
  if(state.playing&&state.timerMin>0&&state.timerLeft<=0){expireTimer();return;}
  if(state.timerLeft<31)applyAll();
  scheduleTimerWake();
}
function expireTimer(){
  if(state.timerMin<=0)return;
  stopAll(true);showBig("SLEEP","GOOD NIGHT");buzz([70,80,70,80,120]);
}
function syncTimerClock(){
  if(state.playing&&activeLayers().length&&state.timerMin>0){
    if(!state.timerEndAt){
      if(state.timerLeft<=0)state.timerLeft=state.timerMin*60;
      state.timerEndAt=Date.now()+state.timerLeft*1000;
      scheduleTimerWake();
    }
  }else if(state.timerEndAt){
    updateTimerLeft();
    state.timerEndAt=0;clearTimeout(timerWake);
  }
}

/* mechanical button click, synthesised — down-click and softer release */
var clickBuf=null;
function mechClick(down){
  if(!actx)return;
  var t=actx.currentTime;
  if(!clickBuf){
    clickBuf=actx.createBuffer(1,actx.sampleRate*0.05,actx.sampleRate);
    var d=clickBuf.getChannelData(0);
    for(var i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*Math.pow(1-i/d.length,2.2);
  }
  var src=actx.createBufferSource();src.buffer=clickBuf;
  var bp=actx.createBiquadFilter();bp.type="bandpass";
  bp.frequency.value=down?2600:1900;bp.Q.value=1.1;
  var g=actx.createGain();
  g.gain.setValueAtTime(down?0.5:0.22,t);
  g.gain.exponentialRampToValueAtTime(0.001,t+0.045);
  src.connect(bp);bp.connect(g);g.connect(actx.destination);src.start(t);
  if(down){
    var o=actx.createOscillator(),og=actx.createGain();
    o.type="triangle";o.frequency.setValueAtTime(210,t);
    o.frequency.exponentialRampToValueAtTime(95,t+0.04);
    og.gain.setValueAtTime(0.12,t);
    og.gain.exponentialRampToValueAtTime(0.001,t+0.05);
    o.connect(og);og.connect(actx.destination);o.start(t);o.stop(t+0.06);
  }
  scheduleCtxSuspend();
}
/* press dip + seam flash + click + haptic on every physical button */
document.addEventListener("pointerdown",function(e){
  var btn=e.target.closest?e.target.closest("button"):null;
  if(!btn||btn.id==="dial")return;
  buzz(45);ensureCtx();mechClick(true);
  if(btn.classList.contains("metal-btn")){
    btn.classList.add("pressed");
    var well=btn.closest(".well");if(well)well.classList.add("pressing");
    var clear=function(){
      btn.classList.remove("pressed");if(well)well.classList.remove("pressing");
      buzz(25);mechClick(false);
      btn.removeEventListener("pointerup",clear);
      btn.removeEventListener("pointerleave",clear);
      btn.removeEventListener("pointercancel",clear);
    };
    btn.addEventListener("pointerup",clear);
    btn.addEventListener("pointerleave",clear);
    btn.addEventListener("pointercancel",clear);
  }
});

function chanTarget(key,layer){
  var c=chanL(key,layer);
  if(!c.on||!state.playing)return 0;
  return Math.pow(c.vol/10,1.6)*0.95;
}
function effectiveVol(key,layer){
  updateTimerLeft();
  var fade=1;
  if(state.timerMin>0&&state.timerLeft<30)fade=Math.max(0,state.timerLeft/30);
  return Math.min(1,chanTarget(key,layer)*Math.pow(state.master/10,1.5)*fade);
}
function applyChannel(key,tc,layer){
  layer=layer||0;
  var c=chanL(key,layer);
  if(!c.live)return;
  var e=c.live;
  e.target=effectiveVol(key,layer);
  e.rampK=(tc&&tc<=0.08)?0.45:(tc&&tc>=0.3)?0.10:0.18;
  e.pauseWhenSilent=e.target<=0.001;
  if(e.target>0.001&&state.playing&&c.on&&e.el.paused)playEntry(e);
  startRamp();
}
function applyAll(tc){
  eachLayer(function(k,l){applyChannel(k,tc,l)});
}
function applyMaster(){applyAll(0.09);}
function chanPos(key,layer){
  var c=chanL(key,layer);
  if(!c.live)return c.posBase%60;
  return (c.live.el.currentTime||0)%60;
}

/* start (or crossfade to) the channel's selected variant.
   play() is called synchronously inside the tap, so the media session is
   established under the user gesture and survives backgrounding. */
function ensureSource(key,layer){
  layer=layer||0;
  var c=chanL(key,layer),file=snd(key).variants[c.variant].file;
  if(c.live&&c.live.file===file){
    c.live.el.loop=state.loop;
    if(state.playing&&c.on)playEntry(c.live);
    applyChannel(key,null,layer);
    return;
  }
  var old=c.live;
  var offset=old?chanPos(key,layer):c.posBase;
  var el=document.createElement("audio");
  el.preload="auto";el.loop=state.loop;el.muted=false;
  /* start AUDIBLE, not at volume 0 ramping up on a timer: timers are
     throttled once backgrounded, and Android pauses media it judges
     inaudible a few seconds after you leave the app */
  var startVol=effectiveVol(key,layer);
  el.volume=old?Math.max(0.05,startVol*0.7):startVol;
  el.setAttribute("playsinline","");
  el.setAttribute("aria-hidden","true");
  audioBin.appendChild(el);
  var entry={el:el,file:file,key:key,layer:layer,target:0,rampK:0.10,
             pauseWhenSilent:false,retired:false,intentional:false,playPending:false,
             chain:sourceChain(file),chainIdx:0,fallingBack:false};
  c.live=entry;mediaEntries.push(entry);
  c.loading=true;
  el.addEventListener("playing",function(){
    if(c.live===entry){c.loading=false;refreshScreen();}
  });
  el.addEventListener("loadedmetadata",function(){
    if(offset>0.05&&offset<59&&el.currentTime<offset-1){
      try{el.currentTime=offset;}catch(e){}
    }
  });
  el.addEventListener("ended",function(){
    if(c.live===entry&&!state.loop&&c.on){
      c.on=false;c.live=null;c.posBase=0;retireEntry(entry);
      if(!activeLayers().length)state.playing=false;
      refresh();applyAll();
    }
  });
  el.addEventListener("error",function(){
    if(c.live!==entry||entry.retired)return;
    /* this source failed (missing file, offline cache miss, codec):
       fall through to the next one instead of giving up */
    if(entry.chainIdx<entry.chain.length-1){
      entry.chainIdx++;entry.fallingBack=true;entry.playPending=false;
      var next=entry.chain[entry.chainIdx];
      try{
        el.src=next.indexOf("blob:")===0?embeddedBlobUrl(file):next;
      }catch(e){entry.fallingBack=false;return;}
      if(offset>0.05&&offset<59){try{el.currentTime=offset;}catch(e){}}
      setTimeout(function(){entry.fallingBack=false;},50);
      if(state.playing&&c.on)playEntry(entry);
      return;
    }
    c.loading=false;
    if(c.on&&!document.hidden)showBig("TAP AGAIN","SOUND BLOCKED");
    refreshScreen();
  });
  /* a pause we did not ask for while backgrounded (browser / OS) gets one
     repair attempt; a lock-screen pause sets state.playing=false first via
     the Media Session handler, so this never fights the user. */
  el.addEventListener("pause",function(){
    if(entry.intentional||entry.retired)return;
    if(state.playing&&c.on&&c.live===entry){
      /* a pause we did not ask for: keep repairing for a few seconds,
         in case the OS paused us just after backgrounding */
      [350,1200,3000,6000].forEach(function(ms){
        setTimeout(assertPlaying,ms);
      });
    }
  });
  try{
    var first=entry.chain[0];
    el.src=first.indexOf("blob:")===0?embeddedBlobUrl(file):first;
  }catch(e){
    c.loading=false;c.live=old||null;
    dropEntry(entry);
    if(c.on)showBig("TAP AGAIN","SOUND BLOCKED");
    return;
  }
  if(offset>0.05&&offset<59){try{el.currentTime=offset;}catch(e){}}
  c.posBase=offset%60;
  if(state.playing&&c.on)playEntry(entry);
  applyChannel(key,0.35,layer);
  if(old)retireEntry(old);
}
function stopSource(key,layer){
  var c=chanL(key,layer);
  if(!c.live)return;
  var entry=c.live;c.live=null;
  c.posBase=chanPos(key,layer);
  retireEntry(entry);
}

/* ================= transport / mixing ================= */
function setFocus(key){state.focused=key;}
function toggleSound(key){
  ensureCtx();setFocus(key);state.goodNight=false;
  presetIdx=-1;
  var c=chan(key);
  if(c.on){
    c.on=false;stopSource(key);
    if(!activeLayers().length)state.playing=false;
  }else{
    c.on=true;state.playing=true;
    if(state.timerMin>0&&state.timerLeft<=0)state.timerLeft=state.timerMin*60;
    ensureSource(key);
  }
  refresh();applyAll();
}
function pauseAll(){
  state.playing=false;refresh();applyAll(0.3);
}
function resumeAll(){
  ensureCtx();
  if(!activeLayers().length){toggleSound(state.focused);return;}
  state.playing=true;state.goodNight=false;
  if(state.timerMin>0&&state.timerLeft<=0)state.timerLeft=state.timerMin*60;
  activeLayers().forEach(function(a){ensureSource(a.key,a.layer)});
  refresh();applyAll(0.3);
}
function stopAll(goodNight){
  eachLayer(function(k,l,c){
    if(c.on){c.on=false;stopSource(k,l);}
    c.posBase=0;
  });
  state.playing=false;state.goodNight=!!goodNight;
  state.timerMin=0;state.timerLeft=0;state.timerEndAt=0;clearTimeout(timerWake);
  refresh();applyAll();
}
playBtn.addEventListener("click",function(){
  ensureCtx();
  if(state.playing)pauseAll();else resumeAll();
});

/* variant change for the focused sound (crossfades if it's playing) */
function setVariant(key,idx,announce,layer){
  layer=layer||0;
  var s=snd(key),c=chanL(key,layer);
  c.variant=((idx%s.variants.length)+s.variants.length)%s.variants.length;
  setFocus(key);
  buzz([40,45,40]);
  if(c.on){ensureCtx();ensureSource(key,layer);}
  if(announce!==false)showBig(s.label+(layer?" 2":""),s.variants[c.variant].name);
  refresh();
}

/* ================= sound columns ================= */
var ICONS={
  vacuum:'<svg class="snd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15.5 2.8 11 11.5"/><path d="M13.2 4.6l2.6-1.2"/><rect x="7.6" y="10.8" width="7" height="7.6" rx="3.2"/><path d="M4.6 21h14.8"/><path d="M6.4 18.4h11.2l1.2 2.6H5.2z"/></svg>',
  rain:'<svg class="snd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 15.5a4.4 4.4 0 0 1-.6-8.7A5.6 5.6 0 0 1 17.2 5a4.8 4.8 0 0 1 1.6 9.4"/><path d="M7.5 18.2l-1 2.6M12.2 18.2l-1 2.6M16.9 18.2l-1 2.6"/></svg>',
  fan:'<svg class="snd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9.2"/><path d="M12 12c.4-3.2 2-5.4 4.6-6.2.6 2.8-.8 5.2-4.6 6.2z"/><path d="M12 12c2.9 1.5 4.2 3.9 4 6.7-2.8-.3-4.5-2.5-4-6.7z"/><path d="M12 12c-3.3 1.7-6 1.6-8.4.1C5.4 9.7 8.1 9 12 12z"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/></svg>',
  noise:'<svg class="snd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M4 10v4M8 6.5v11M12 3.5v17M16 7.5v9M20 10.5v3"/></svg>',
  ocean:'<svg class="snd-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 9.5c2.4-2.6 4.7-2.6 7.1 0s4.7 2.6 7.1 0 3.6-2.2 4.8-1.2"/><path d="M2.5 15.5c2.4-2.6 4.7-2.6 7.1 0s4.7 2.6 7.1 0 3.6-2.2 4.8-1.2"/></svg>'
};
var sndEls={};
SOUNDS.forEach(function(s){
  var wrap=document.createElement("div");
  wrap.className="sound";wrap.setAttribute("data-key",s.key);wrap.style.setProperty("--c",s.color);
  wrap.innerHTML='<div class="well"><span class="seam"></span>'+
    '<button class="metal-btn" aria-label="'+s.label+' sound. Tap to add or remove from the mix, hold for next variant" aria-pressed="false">'+ICONS[s.key]+'</button></div>'+
    '<span class="label etched">'+s.label+'</span>'+
    '<div class="fader" role="slider" tabindex="0" aria-label="'+s.label+' volume" aria-valuemin="0" aria-valuemax="10" aria-valuenow="7">'+
      '<span class="rail"></span><span class="fill"></span><span class="thumb"></span></div>'+
    '<span class="volnum etched">7</span>';
  $("sounds").appendChild(wrap);
  var btn=wrap.querySelector("button"),fader=wrap.querySelector(".fader");
  sndEls[s.key]={wrap:wrap,btn:btn,fader:fader,
    fill:fader.querySelector(".fill"),thumb:fader.querySelector(".thumb"),
    volnum:wrap.querySelector(".volnum")};

  /* tap toggles in/out of the mix; hold cycles the variant */
  var holdTimer=0,held=false;
  btn.addEventListener("pointerdown",function(){
    held=false;setFocus(s.key);refresh();
    holdTimer=setTimeout(function(){
      held=true;ensureCtx();mechClick(true);
      setVariant(s.key,chan(s.key).variant+1);
    },480);
  });
  ["pointerup","pointerleave","pointercancel"].forEach(function(ev){
    btn.addEventListener(ev,function(){clearTimeout(holdTimer)});
  });
  btn.addEventListener("click",function(){
    if(held){held=false;return;}
    toggleSound(s.key);
  });

  /* per-sound volume fader */
  var lastStep=Math.round(chan(s.key).vol);
  function faderSet(e){
    var r=fader.getBoundingClientRect();
    var p=1-(e.clientY-r.top)/r.height;
    setChanVol(s.key,Math.max(0,Math.min(10,p*10)));
    var step=Math.round(chan(s.key).vol);
    if(step!==lastStep){lastStep=step;buzz(24);mechClick(false);}
  }
  var fading=false;
  fader.addEventListener("pointerdown",function(e){
    buzz(40);ensureCtx();setFocus(s.key);fading=true;
    fader.setPointerCapture(e.pointerId);faderSet(e);refresh();
  });
  fader.addEventListener("pointermove",function(e){if(fading)faderSet(e)});
  fader.addEventListener("pointerup",function(){
    fading=false;
    showBig(s.label+" VOL",Math.round(chan(s.key).vol)+" / 10");
  });
  fader.addEventListener("wheel",function(e){
    e.preventDefault();ensureCtx();setFocus(s.key);
    setChanVol(s.key,chan(s.key).vol+(e.deltaY<0?0.5:-0.5));refresh();
  },{passive:false});
  fader.addEventListener("keydown",function(e){
    if(e.key==="ArrowUp"||e.key==="ArrowRight"){setChanVol(s.key,chan(s.key).vol+1);refresh();e.preventDefault()}
    if(e.key==="ArrowDown"||e.key==="ArrowLeft"){setChanVol(s.key,chan(s.key).vol-1);refresh();e.preventDefault()}
  });
});

/* ================= second layers: two of the same sound ================= */
var layerRowEls={},layerSig="";
function addSecond(key){
  ensureCtx();setFocus(key);state.goodNight=false;presetIdx=-1;
  var s=snd(key),p=chan(key),c=chanL(key,1);
  if(c.exists&&c.on){
    buzz([50,45,50]);
    showBig(s.label+" \u00d72","2 LAYERS ON");
    refresh();return;
  }
  if(!c.exists){
    c.exists=true;
    c.variant=(p.variant+1)%s.variants.length;
    c.vol=Math.max(3,Math.min(8,p.vol-2));
    c.posBase=0;
  }
  c.on=true;state.playing=true;
  if(state.timerMin>0&&state.timerLeft<=0)state.timerLeft=state.timerMin*60;
  ensureSource(key,1);
  buzz([45,50,45,50,80]);
  showBig(s.label+" \u00d72",s.variants[c.variant].name);
  refresh();applyAll();
}
$("layer-btn").addEventListener("click",function(){addSecond(state.focused)});
function toggleLayer2(key){
  ensureCtx();setFocus(key);state.goodNight=false;presetIdx=-1;
  var c=chanL(key,1);
  if(c.on){
    c.on=false;stopSource(key,1);
    if(!activeLayers().length)state.playing=false;
  }else{
    c.on=true;state.playing=true;
    if(state.timerMin>0&&state.timerLeft<=0)state.timerLeft=state.timerMin*60;
    ensureSource(key,1);
  }
  refresh();applyAll();
}
function removeLayer2(key){
  var c=chanL(key,1);
  if(c.on){c.on=false;stopSource(key,1);}
  c.exists=false;
  if(!activeLayers().length)state.playing=false;
  buzz([55,45,70]);
  showBig(snd(key).label+" \u00d72","REMOVED");
  refresh();applyAll();
}
function paintLayerRow(key){
  var el=layerRowEls[key];if(!el)return;
  var c=chanL(key,1),p=c.vol*10;
  el.fill.style.width=p+"%";
  el.thumb.style.left=p+"%";
  el.vol.textContent=Math.round(c.vol);
  el.hfader.setAttribute("aria-valuenow",String(Math.round(c.vol)));
}
function setLayerVol(key,v){
  var c=chanL(key,1);
  c.vol=Math.max(0,Math.min(10,Math.round(v*10)/10));
  paintLayerRow(key);applyChannel(key,0.06,1);refreshScreen();
}
function renderLayers(){
  var keys=SOUNDS.filter(function(s){return chanL(s.key,1).exists}).map(function(s){return s.key});
  var sig=keys.map(function(k){
    var c=chanL(k,1);return k+":"+c.variant+":"+(c.on?1:0);
  }).join("|");
  var box=$("layers");
  box.classList.toggle("has",keys.length>0);
  if(sig===layerSig){keys.forEach(paintLayerRow);return;}
  layerSig=sig;layerRowEls={};box.innerHTML="";
  keys.forEach(function(key){
    var s=snd(key),c=chanL(key,1);
    var row=document.createElement("div");
    row.className="layer-row"+(c.on?" on":" off");
    row.setAttribute("data-key",key);row.style.setProperty("--c",s.color);
    row.innerHTML='<div class="layer-title etched"><b>'+s.label+' 2</b> \u00b7 '+s.variants[c.variant].name+'</div>'+
      '<div class="well"><span class="seam"></span>'+
      '<button class="metal-btn" aria-label="'+s.label+' second layer on or off" aria-pressed="'+c.on+'">'+ICONS[key]+'</button></div>'+
      '<div class="layer-mid">'+
      '<div class="hfader" role="slider" tabindex="0" aria-label="'+s.label+' second layer volume" aria-valuemin="0" aria-valuemax="10" aria-valuenow="'+Math.round(c.vol)+'">'+
      '<span class="rail"></span><span class="fill"></span><span class="thumb"></span></div></div>'+
      '<span class="layer-vol etched">'+Math.round(c.vol)+'</span>'+
      '<button class="layer-btn-sm" data-act="prev" aria-label="'+s.label+' second layer previous variant">\u2039</button>'+
      '<button class="layer-btn-sm" data-act="next" aria-label="'+s.label+' second layer next variant">\u203a</button>'+
      '<button class="layer-btn-sm layer-x" data-act="x" aria-label="Remove '+s.label+' second layer">\u2715</button>';
    box.appendChild(row);
    var hfader=row.querySelector(".hfader");
    layerRowEls[key]={row:row,hfader:hfader,fill:hfader.querySelector(".fill"),
      thumb:hfader.querySelector(".thumb"),vol:row.querySelector(".layer-vol")};
    row.querySelector(".metal-btn").addEventListener("click",function(){toggleLayer2(key)});
    row.querySelector('[data-act="prev"]').addEventListener("click",function(){
      setVariant(key,chanL(key,1).variant-1,true,1);});
    row.querySelector('[data-act="next"]').addEventListener("click",function(){
      setVariant(key,chanL(key,1).variant+1,true,1);});
    row.querySelector('[data-act="x"]').addEventListener("click",function(){removeLayer2(key)});
    var lastStep=Math.round(c.vol),dragging=false;
    function hSet(e){
      var r=hfader.getBoundingClientRect();
      setLayerVol(key,Math.max(0,Math.min(10,(e.clientX-r.left)/r.width*10)));
      var step=Math.round(chanL(key,1).vol);
      if(step!==lastStep){lastStep=step;buzz(24);mechClick(false);}
    }
    hfader.addEventListener("pointerdown",function(e){
      buzz(40);ensureCtx();setFocus(key);dragging=true;
      hfader.setPointerCapture(e.pointerId);hSet(e);refreshScreen();
    });
    hfader.addEventListener("pointermove",function(e){if(dragging)hSet(e)});
    hfader.addEventListener("pointerup",function(){
      dragging=false;
      showBig(s.label+" 2 VOL",Math.round(chanL(key,1).vol)+" / 10");
    });
    hfader.addEventListener("keydown",function(e){
      if(e.key==="ArrowRight"||e.key==="ArrowUp"){setLayerVol(key,chanL(key,1).vol+1);e.preventDefault()}
      if(e.key==="ArrowLeft"||e.key==="ArrowDown"){setLayerVol(key,chanL(key,1).vol-1);e.preventDefault()}
    });
    paintLayerRow(key);
  });
}
function setChanVol(key,v){
  var c=chan(key);
  c.vol=Math.max(0,Math.min(10,Math.round(v*10)/10));
  paintFader(key);applyChannel(key,0.06);refreshScreen();
}
function paintFader(key){
  var c=chan(key),el=sndEls[key],p=c.vol/10*100;
  el.fill.style.height=p+"%";
  el.thumb.style.bottom=p+"%";
  el.thumb.style.setProperty("--fp",p);
  el.volnum.textContent=Math.round(c.vol);
  el.fader.setAttribute("aria-valuenow",String(Math.round(c.vol)));
}

/* variant arrows + dots */
var dotEls=[];
(function(){
  var dots=$("var-dots");
  for(var i=0;i<5;i++){
    var b=document.createElement("button");
    b.setAttribute("aria-label","Variant "+(i+1));
    (function(idx){b.addEventListener("click",function(){setVariant(state.focused,idx)});})(i);
    dots.appendChild(b);dotEls.push(b);
  }
})();
$("var-prev").addEventListener("click",function(){setVariant(state.focused,chan(state.focused).variant-1)});
$("var-next").addEventListener("click",function(){setVariant(state.focused,chan(state.focused).variant+1)});

/* ================= master volume dial ================= */
var ticks=[];
(function(){
  var svg=$("ticks"),NS="http://www.w3.org/2000/svg";
  for(var i=0;i<=20;i++){
    var a=(-135+i*13.5)*Math.PI/180,major=i%5===0;
    var r1=major?43.5:45,r2=48.6;
    var ln=document.createElementNS(NS,"line");
    ln.setAttribute("x1",50+r1*Math.sin(a));ln.setAttribute("y1",50-r1*Math.cos(a));
    ln.setAttribute("x2",50+r2*Math.sin(a));ln.setAttribute("y2",50-r2*Math.cos(a));
    if(major)ln.setAttribute("stroke-width","2.2");
    svg.appendChild(ln);ticks.push(ln);
  }
})();
var lastDetent=7,dialing=false;
function setMaster(v,announce){
  state.master=Math.max(0,Math.min(10,Math.round(v*10)/10));
  if(dialing&&Math.round(state.master)!==lastDetent){
    lastDetent=Math.round(state.master);buzz(28);mechClick(false);
  }
  dialRot.style.transform="rotate("+(-135+270*state.master/10)+"deg)";
  ticks.forEach(function(t,i){t.classList.toggle("lit",i/2<=state.master+0.001)});
  paintVolBars();applyMaster();refreshScreen();
  if(announce)showBig("VOLUME",Math.round(state.master)+" / 10");
}
/* twist the knob itself: grab anywhere on it and turn — the value follows
   how far you rotate from where you grabbed, no jump to the touch point */
var dialGrab=null;
function pointerDeg(e){
  var r=dial.getBoundingClientRect();
  var dx=e.clientX-(r.left+r.width/2),dy=e.clientY-(r.top+r.height/2);
  if(Math.hypot(dx,dy)<r.width*0.13)return null;
  return Math.atan2(dx,-dy)*180/Math.PI;
}
dial.addEventListener("pointerdown",function(e){
  buzz(45);
  ensureCtx();dialing=true;
  dial.setPointerCapture(e.pointerId);
  var deg=pointerDeg(e);
  dialGrab={deg:deg,master:state.master,turned:0};
});
dial.addEventListener("pointermove",function(e){
  if(!dialing||!dialGrab)return;
  var deg=pointerDeg(e);
  if(deg===null)return;
  if(dialGrab.deg===null){dialGrab.deg=deg;dialGrab.master=state.master;return;}
  var delta=deg-dialGrab.deg;
  while(delta>180)delta-=360;
  while(delta<-180)delta+=360;
  dialGrab.turned+=delta;
  dialGrab.deg=deg;
  setMaster(dialGrab.master+dialGrab.turned/270*10,false);
});
function dialRelease(){
  if(!dialing)return;
  dialing=false;dialGrab=null;buzz(30);
  showBig("VOLUME",Math.round(state.master)+" / 10");
}
dial.addEventListener("pointerup",dialRelease);
dial.addEventListener("pointercancel",dialRelease);
dial.addEventListener("wheel",function(e){
  e.preventDefault();ensureCtx();
  setMaster(state.master+(e.deltaY<0?0.5:-0.5),true);
},{passive:false});
dial.addEventListener("keydown",function(e){
  if(e.key==="ArrowUp"||e.key==="ArrowRight"){setMaster(state.master+1,true);e.preventDefault()}
  if(e.key==="ArrowDown"||e.key==="ArrowLeft"){setMaster(state.master-1,true);e.preventDefault()}
});

/* ================= timer / loop / dim ================= */
function timerLabel(m){return m===0?"TIMER OFF":m===60?"1 HOUR":m===120?"2 HOURS":m+" MIN"}
function timerShort(m){return m===0?"OFF":m===120?"2H":m+"M"}
function setTimer(m){
  ensureCtx();
  state.timerMin=m;state.timerLeft=m*60;state.timerEndAt=0;clearTimeout(timerWake);
  buzz(50);
  showBig("TIMER",timerLabel(m));
  refresh();applyMaster();
}
function cycleTimer(){
  var i=TIMERS.indexOf(state.timerMin);
  setTimer(TIMERS[(i+1)%TIMERS.length]);
}
screenEl.addEventListener("click",cycleTimer);
$("timer-btn").addEventListener("click",cycleTimer);
$("loop-btn").addEventListener("click",function(){
  state.loop=!state.loop;
  eachLayer(function(k,l,c){if(c.live)c.live.el.loop=state.loop;});
  this.classList.toggle("sel",state.loop);
  this.setAttribute("aria-pressed",String(state.loop));
  showBig("LOOP",state.loop?"ON":"OFF");
  refreshScreen();
});
var dimLabels=["DIM","NIGHT","BRIGHT"];
$("dim-btn").addEventListener("click",function(){
  state.dim=(state.dim+1)%3;
  document.body.classList.toggle("dim1",state.dim===1);
  document.body.classList.toggle("dim2",state.dim===2);
  $("dim-val").textContent=dimLabels[state.dim];
  this.classList.toggle("sel",state.dim>0);
});

/* ================= presets ================= */
var PRESETS=[
  {name:"DEEP SLEEP", mix:{rain:[0,6],noise:[0,5]}},
  {name:"CABIN RAIN", mix:{rain:[3,7],fan:[0,3]}},
  {name:"OCEAN NIGHT",mix:{ocean:[1,7],noise:[3,4]}},
  {name:"STORM",      mix:{rain:[4,6],ocean:[3,4]}},
  {name:"FAN ROOM",   mix:{fan:[2,7],noise:[1,3]}},
  {name:"VACUUM HUM", mix:{vacuum:[3,6],noise:[0,3]}}
];
var presetIdx=-1;
function applyPreset(i){
  ensureCtx();state.goodNight=false;
  presetIdx=((i%PRESETS.length)+PRESETS.length)%PRESETS.length;
  var p=PRESETS[presetIdx];
  SOUNDS.forEach(function(s){
    var c2=chanL(s.key,1);
    if(c2.on){c2.on=false;stopSource(s.key,1);}
    c2.exists=false;
  });
  SOUNDS.forEach(function(s){
    var c=chan(s.key),m=p.mix[s.key];
    if(m){
      c.variant=m[0];c.vol=m[1];
      if(!c.on){c.on=true;}
      ensureSource(s.key);
    }else if(c.on){c.on=false;stopSource(s.key);}
  });
  state.playing=true;
  setFocus(Object.keys(p.mix)[0]);
  if(state.timerMin>0&&state.timerLeft<=0)state.timerLeft=state.timerMin*60;
  buzz([45,50,45]);
  showBig("PRESET "+(presetIdx+1)+"/"+PRESETS.length,p.name);
  refresh();applyAll();
}
$("preset-btn").addEventListener("click",function(){applyPreset(presetIdx+1)});
function syncPresetUI(){
  var on=presetIdx>=0,left=PRESETS.length-1-presetIdx;
  $("preset-val").textContent=on?PRESETS[presetIdx].name:"OFF";
  $("preset-count").textContent=on
    ?(presetIdx+1)+" OF "+PRESETS.length+" · "+(left>0?left+" MORE":"LAST ONE")
    :PRESETS.length+" PRESETS";
  $("preset-btn").classList.toggle("sel",on);
  $("preset-off-btn").disabled=!on;
}
function presetOff(){
  if(presetIdx<0)return;
  presetIdx=-1;state.goodNight=false;
  eachLayer(function(k,l,c){
    if(c.on){c.on=false;stopSource(k,l);}
  });
  state.playing=false;
  buzz([50,45,70]);
  showBig("PRESET","OFF");
  refresh();applyAll();
}
$("preset-off-btn").addEventListener("click",presetOff);

/* ================= models: chrome, wood, marble, see-through, leather =================
   Same player either way; only the materials change. Swipe across the
   player (or tap the model button) to run through them: the old model
   slides out and the new one slides in replacing it. Picking a chrome
   finish swatch in another model switches back to that chrome finish. */
var MODELS=[
  {id:"chrome",name:"CHROME"},
  {id:"wood",name:"WALNUT WOOD"},
  {id:"marble",name:"MARBLE"},
  {id:"clear",name:"SEE-THROUGH"},
  {id:"leather",name:"LEATHER"}];
function modelIndex(){for(var i=0;i<MODELS.length;i++)if(MODELS[i].id===state.model)return i;return 0;}
function setModel(m,announce){
  state.model=m;
  document.body.setAttribute("data-model",m);
  document.body.classList.add("parts");
  var btn=$("model-btn"),cur=MODELS[modelIndex()];
  btn.classList.toggle("sel",m!=="chrome");
  btn.setAttribute("aria-pressed",m!=="chrome"?"true":"false");
  $("model-val").textContent=cur.name.replace("WALNUT ","").replace("SEE-THROUGH","CLEAR");
  if(announce)showBig("MODEL",cur.name.replace("SEE-THROUGH","CLEAR")+" \u00b7 "+(modelIndex()+1)+" OF "+MODELS.length);
  /* sleep model only: the radio keeps its own theme (data-radio-model),
     so putting the sleep player in wood never changes the radio */
}
window.__setModel=function(m){setModel(m,false)};
var modelSliding=false;
function slideModel(dir){
  if(modelSliding)return;
  modelSliding=true;
  var next=MODELS[(modelIndex()+dir+MODELS.length)%MODELS.length];
  var w=device.offsetWidth;
  device.classList.add("sliding");
  device.style.transform="translateX("+(-dir*w*0.92)+"px)";
  device.style.opacity="0.25";
  buzz(55);
  setTimeout(function(){
    setModel(next.id,true);
    device.classList.remove("sliding");
    device.style.transform="translateX("+(dir*w*0.92)+"px)";
    void device.offsetWidth;
    device.classList.add("sliding");
    device.style.transform="translateX(0)";
    device.style.opacity="1";
    setTimeout(function(){
      device.classList.remove("sliding");
      device.style.transform="";device.style.opacity="";
      modelSliding=false;
    },360);
  },300);
}
$("model-btn").addEventListener("click",function(){slideModel(1);});
/* preload wood / marble / see-through / leather parts in idle time so swiping
   to them slides in a finished player, not a half-loaded one */
(function(){
  var names=["faceplate","border","trim","screw","grille","variant-bar",
    "arrow-left","arrow-right","pill-2nd","pill-off","pill-preset","pill-timer",
    "pill-loop","pill-dim","pill-dark","slider-generic","dial-disc","stud","stud-red",
    "btn-play-off","btn-play-on"];
  ["vacuum","rain","fan","noise","ocean"].forEach(function(k){
    names.push("btn-"+k+"-off","btn-"+k+"-on","slider-"+k);});
  function load(){
    ["wood","marble","clear","leather"].forEach(function(m){
      names.forEach(function(n){var i=new Image();i.src="assets/"+m+"-"+n+".webp";});});
  }
  if(window.requestIdleCallback)requestIdleCallback(load,{timeout:4000});
  else setTimeout(load,1800);
})();

/* swipe across the player to change model; controls keep their own gestures */
var swipe=null,swipeSuppressClick=false;
device.addEventListener("pointerdown",function(e){
  if(modelSliding)return;
  var ctl=e.target.closest("button,.fader,.hfader");
  if(ctl&&ctl.id!=="screen")return;
  swipe={x:e.clientX,y:e.clientY,id:e.pointerId,drag:false};
});
device.addEventListener("pointermove",function(e){
  if(!swipe||e.pointerId!==swipe.id)return;
  var dx=e.clientX-swipe.x,dy=e.clientY-swipe.y;
  if(!swipe.drag){
    if(Math.abs(dx)<14||Math.abs(dx)<Math.abs(dy)*1.4)return;
    swipe.drag=true;
  }
  device.classList.remove("sliding");
  device.style.transform="translateX("+(dx*0.55)+"px)";
});
function endSwipe(e){
  if(!swipe||e.pointerId!==swipe.id)return;
  var dx=e.clientX-swipe.x,wasDrag=swipe.drag;
  swipe=null;
  if(!wasDrag)return;
  swipeSuppressClick=true;
  setTimeout(function(){swipeSuppressClick=false},350);
  if(Math.abs(dx)>55){slideModel(dx<0?1:-1);}
  else{
    device.classList.add("sliding");
    device.style.transform="translateX(0)";
    setTimeout(function(){device.classList.remove("sliding");device.style.transform=""},360);
  }
}
device.addEventListener("pointerup",endSwipe);
device.addEventListener("pointercancel",endSwipe);
device.addEventListener("click",function(e){
  if(swipeSuppressClick){e.stopPropagation();e.preventDefault();}
},true);

/* ================= finish + screen mode ================= */
var THEME_NAMES={silver:"SILVER CHROME",red:"RED CHROME",blue:"BLUE CHROME",black:"BLACK CHROME",violet:"VIOLET CHROME",teal:"TEAL CHROME",gold:"GOLD CHROME",rose:"ROSE CHROME"};
document.querySelectorAll(".swatch").forEach(function(sw){
  sw.addEventListener("click",function(){
    if(state.model!=="chrome")setModel("chrome",false);
    state.theme=sw.getAttribute("data-theme");
    document.body.setAttribute("data-theme",state.theme);
    document.querySelectorAll(".swatch").forEach(function(x){
      x.classList.toggle("sel",x===sw);
    });
    buzz(50);
    showBig("FINISH",THEME_NAMES[state.theme]);
  });
});
$("screen-btn").addEventListener("click",function(){
  state.screenMode=state.screenMode==="dark"?"light":"dark";
  document.body.setAttribute("data-screen",state.screenMode);
  $("screen-val").textContent=state.screenMode==="dark"?"DARK":"LIGHT";
  this.classList.toggle("sel",state.screenMode==="light");
  buzz(50);
  showBig("SCREEN",state.screenMode.toUpperCase()+" MODE");
  refreshScreen();
});

/* ================= screen ================= */
var bigTimer=null;
function showBig(t,s){
  var big=$("scr-big");
  big.querySelector(".t").textContent=t;
  big.querySelector(".s").textContent=s;
  big.classList.add("show");screenEl.classList.add("big");
  clearTimeout(bigTimer);
  bigTimer=setTimeout(function(){big.classList.remove("show");screenEl.classList.remove("big")},1600);
}
function fmt(sec){
  sec=Math.max(0,Math.floor(sec));
  var m=Math.floor(sec/60),s=sec%60;
  return m+":"+(s<10?"0":"")+s;
}
function fmtLeft(sec){
  sec=Math.ceil(sec);
  var h=Math.floor(sec/3600),m=Math.floor(sec%3600/60),s=sec%60;
  if(h>0)return h+":"+(m<10?"0":"")+m+":"+(s<10?"0":"")+s;
  return m+":"+(s<10?"0":"")+s;
}
var scrVol=$("scr-volbars");
var VOL_COLORS=["#2fd8c8","#3ddc84","#8ee63d","#d8e63d","#ffd23d","#ffb042","#ff8a3d","#ff6b6b","#ff4d8a","#a86eff"];
for(var i=0;i<10;i++){
  var vb=document.createElement("i");
  vb.style.background=VOL_COLORS[i];vb.style.color=VOL_COLORS[i];
  scrVol.appendChild(vb);
}
/* mix meter chips on the screen, one per sound in its colour */
var mixEls={};
SOUNDS.forEach(function(s){
  mixEls[s.key]=[0,1].map(function(layer){
    var chip=document.createElement("span");
    chip.className="mix-chip";
    chip.style.setProperty("--mc",s.color);
    chip.innerHTML='<span class="mc-label">'+s.short+(layer?"2":"")+'</span>'+
      '<span class="mc-track"><span class="mc-fill"></span></span>';
    $("scr-mix").appendChild(chip);
    return {chip:chip,fill:chip.querySelector(".mc-fill"),label:chip.querySelector(".mc-label")};
  });
});
function paintVolBars(){
  var n=Math.round(state.master);
  Array.prototype.forEach.call(scrVol.children,function(el,j){el.classList.toggle("on",j<n)});
}
function accentOf(s){return state.screenMode==="light"?s.dark:s.color;}
function refreshScreen(){
  var f=snd(state.focused),fc=chan(state.focused);
  var accent=accentOf(f);
  screenEl.style.setProperty("--sc",accent);
  document.documentElement.style.setProperty("--accent",f.color);
  device.style.setProperty("--fc",f.color);
  var act=activeKeys(),actL=activeLayers();
  /* grille backlight: the sounds that are on, or the selected one */
  var glowKeys=act.length?act:[state.focused];
  var glowCols=glowKeys.map(function(k){return snd(k).color});
  device.style.setProperty("--grille-glow",
    "radial-gradient(ellipse 90% 130% at 50% 42%,rgba(255,255,255,.34),transparent 66%),"+
    (glowCols.length>1
      ?"linear-gradient(90deg,"+glowCols.join(",")+")"
      :glowCols[0]));
  /* grille backlight 50% brighter than before (.34/.42/.55 -> below) */
  device.style.setProperty("--grille-glow-opacity",
    act.length?(state.playing?".825":".63") :".51");
  if(state.goodNight&&!actL.length){
    $("scr-name").textContent="SLEEP";
    $("scr-time").textContent="GOOD NIGHT";
  }else if(!actL.length){
    $("scr-name").textContent=f.variants[fc.variant].name;
    $("scr-time").textContent=f.label+" · VOL "+Math.round(fc.vol);
  }else if(actL.length===1){
    var a0=actL[0],s=snd(a0.key),c=chanL(a0.key,a0.layer);
    $("scr-name").textContent=s.variants[c.variant].name;
    $("scr-time").textContent=c.loading?"LOADING…":
      fmt(chanPos(a0.key,a0.layer))+" / 1:00 · VOL "+Math.round(c.vol);
  }else{
    $("scr-name").textContent="MIX · "+actL.length+" SOUNDS";
    $("scr-time").textContent=f.variants[fc.variant].name;
  }
  var prog=$("scr-progress").firstElementChild;
  var fLayer=fc.on?0:(chanL(state.focused,1).on?1:-1);
  prog.style.width=(fLayer>=0?chanPos(state.focused,fLayer)/60*100:0)+"%";
  prog.style.background=act.length>1
    ?"linear-gradient(90deg,"+act.map(function(k){return snd(k).color}).join(",")+")"
    :"linear-gradient(90deg,#ffb042,#56aaff,#3ddc84,#a86eff,#2fd8c8)";
  $("scr-mix").classList.toggle("has-on",actL.length>0);
  eachLayer(function(k,l,c){
    var s2=snd(k),m=mixEls[k][l];
    m.chip.style.setProperty("--mc",accentOf(s2));
    m.chip.classList.toggle("on",c.on&&state.playing);
    m.chip.classList.toggle("paused",c.on&&!state.playing);
    m.chip.classList.toggle("focused",state.focused===k&&l===0);
    m.fill.style.width=(c.vol*10)+"%";
    m.label.textContent=s2.short+(l?"2":"")+(c.on?" "+Math.round(c.vol):"");
  });
  var loopEl=$("scr-loop");
  loopEl.hidden=!actL.length;
  loopEl.classList.toggle("off",!state.loop);
  $("scr-glyph").textContent=actL.length?(state.playing?"❚❚":"▶"):"";
  var tEl=$("scr-timer");
  if(state.timerMin>0){
    tEl.textContent="◷ "+(state.playing||state.timerLeft<state.timerMin*60?
      fmtLeft(state.timerLeft):timerLabel(state.timerMin));
    tEl.classList.toggle("fading",state.timerLeft<30&&state.playing);
  }else{tEl.textContent="";tEl.classList.remove("fading")}
  $("spk-waves").style.display=state.master===0?"none":"";
  $("spk-x").style.display=state.master===0?"":"none";
  /* variant bar */
  var vn=$("var-name");
  vn.innerHTML=f.label+" · <b>"+f.variants[fc.variant].name+"</b>";
  var vnLen=f.label.length+f.variants[fc.variant].name.length+3;
  vn.style.fontSize=Math.max(2.6,Math.min(3.5,73/vnLen))+"cqw";
  dotEls.forEach(function(d,j){d.classList.toggle("sel",j===fc.variant)});
}
function refresh(){
  SOUNDS.forEach(function(s){
    var anyOn=chanL(s.key,0).on||chanL(s.key,1).on;
    sndEls[s.key].wrap.classList.toggle("on",anyOn&&state.playing);
    sndEls[s.key].wrap.classList.toggle("paused",anyOn&&!state.playing);
    sndEls[s.key].wrap.classList.toggle("focused",state.focused===s.key);
    sndEls[s.key].btn.setAttribute("aria-pressed",String(anyOn));
    paintFader(s.key);
  });
  renderLayers();
  var fSecond=chanL(state.focused,1);
  $("layer-btn").classList.toggle("sel",fSecond.exists);
  $("layer-btn").setAttribute("aria-label",fSecond.exists
    ?snd(state.focused).label+" already has a second layer. Its row is below"
    :"Add a second "+snd(state.focused).label.toLowerCase()+" with its own variant and volume");
  var act=activeLayers();
  playWrap.classList.toggle("on",state.playing&&act.length>0);
  playWrap.classList.toggle("paused",act.length>0&&!state.playing);
  playGlyph.innerHTML=(state.playing&&act.length)
    ?'<svg viewBox="0 0 24 24" width="52%" height="52%" fill="currentColor" aria-hidden="true"><rect x="5.5" y="4" width="4.6" height="16" rx="1.2"/><rect x="13.9" y="4" width="4.6" height="16" rx="1.2"/></svg>'
    :'<svg viewBox="0 0 24 24" width="56%" height="56%" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15c0 .8.9 1.3 1.6.9l11-7.5c.6-.4.6-1.4 0-1.8l-11-7.5C7.9 3.2 7 3.7 7 4.5z"/></svg>';
  playBtn.setAttribute("aria-label",state.playing?"Pause":"Play");
  document.body.classList.toggle("playing",state.playing&&act.length>0);
  $("timer-btn").classList.toggle("sel",state.timerMin>0);
  syncTimerClock();
  syncMediaSession();
  assertPlaying();
  $("timer-val").textContent=timerShort(state.timerMin);
  syncPresetUI();
  refreshScreen();
}
/* Lock-screen / notification controls. The playing media elements own the
   OS media session, so the sound keeps playing when the app is left or the
   screen goes off, and play/pause here drive the same transport. */
function syncMediaSession(){
  if(!("mediaSession" in navigator))return;
  try{
    var act=activeLayers();
    var title=act.length===1
      ?snd(act[0].key).variants[chanL(act[0].key,act[0].layer).variant].name.toLowerCase().replace(/\b\w/g,function(ch){return ch.toUpperCase()})
      :act.length>1?"Mix of "+act.length+" sounds":"Sleep Sounds";
    navigator.mediaSession.metadata=new MediaMetadata({
      title:title,artist:"Sleep Player",album:"Night Sounds",
      artwork:[{src:"data:image/png;base64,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",
        sizes:"512x512",type:"image/png"}]});
    navigator.mediaSession.playbackState=
      act.length?(state.playing?"playing":"paused"):"none";
    if(act.length&&navigator.mediaSession.setPositionState){
      var c=chanL(act[0].key,act[0].layer);
      var dur=(c.live&&isFinite(c.live.el.duration)&&c.live.el.duration>0)
        ?c.live.el.duration:60;
      navigator.mediaSession.setPositionState({
        duration:dur,playbackRate:1,
        position:Math.min(chanPos(act[0].key,act[0].layer),Math.max(0,dur-0.05))});
    }
  }catch(e){}
}
if("mediaSession" in navigator){
  var msHandler=function(action,fn){
    try{navigator.mediaSession.setActionHandler(action,fn);}catch(e){}
  };
  msHandler("play",function(){resumeAll();});
  msHandler("pause",function(){
    if(document.hidden&&Date.now()-lastHideAt<5000){
      setTimeout(assertPlaying,300);return;
    }
    if(state.playing)pauseAll();
  });
  msHandler("stop",function(){
    if(document.hidden&&Date.now()-lastHideAt<5000){
      setTimeout(assertPlaying,300);return;
    }
    stopAll(false);
  });
  msHandler("nexttrack",function(){
    setVariant(state.focused,chan(state.focused).variant+1);});
  msHandler("previoustrack",function(){
    setVariant(state.focused,chan(state.focused).variant-1);});
}
/* Leaving the app must NOT stop the sound: nothing here pauses playback.
   On hide we re-assert the media elements and the session (repairing any
   browser pause); on return we catch up the sleep timer. */
document.addEventListener("visibilitychange",function(){
  if(document.hidden){
    lastHideAt=Date.now();
    /* clicks only: get the WebAudio context out of the way so it cannot
       hold / lose audio focus against the playing media elements */
    if(actx&&actx.state==="running")actx.suspend();
    if(state.playing){
      syncMediaSession();assertPlaying();
      [400,1500,3500,7000].forEach(function(ms){
        setTimeout(assertPlaying,ms);
      });
    }
  }else{
    if(state.timerEndAt&&Date.now()>=state.timerEndAt){expireTimer();return;}
    updateTimerLeft();
    if(state.playing)assertPlaying();
    if(actx&&actx.state==="suspended")actx.resume();
    refreshScreen();
  }
});
window.addEventListener("pagehide",function(){lastHideAt=Date.now();syncMediaSession();if(state.playing)assertPlaying();});
window.addEventListener("pageshow",function(){if(state.playing)assertPlaying();});
document.addEventListener("resume",function(){if(state.playing)assertPlaying();});

/* ================= retro screen projection per sound (layered for mixes) ================= */
var viz=$("scr-viz"),vctx=viz.getContext("2d"),vizT=0;
var drops=[],motes=[];
for(var di=0;di<80;di++)drops.push({x:Math.random(),y:Math.random(),s:.35+Math.random()*.8,l:.03+Math.random()*.07});
for(var mi=0;mi<46;mi++)motes.push({a:Math.random()*6.283,r:.25+Math.random()*.95,s:.5+Math.random()});
function sizeViz(){
  var r=viz.getBoundingClientRect(),dpr=Math.min(2,window.devicePixelRatio||1);
  var w=Math.round(r.width*dpr),h=Math.round(r.height*dpr);
  if(viz.width!==w||viz.height!==h){viz.width=w;viz.height=h;}
}
function drawLayer(key,alpha,W,H,t){
  var c=vctx,s=snd(key),i,x,y;
  var col=accentOf(s);
  c.save();
  c.globalAlpha=alpha;
  c.strokeStyle=col;c.fillStyle=col;
  c.shadowColor=col;c.shadowBlur=state.screenMode==="light"?H*0.015:H*0.045;
  c.lineCap="round";
  if(key==="rain"){
    c.lineWidth=Math.max(1.2,H*.011);
    drops.forEach(function(d){
      var yy=((d.y+t*d.s)%1.15-.07)*H,xx=d.x*W+yy*.06;
      c.globalAlpha=alpha*(.25+d.s*.55);
      c.beginPath();c.moveTo(xx,yy);c.lineTo(xx-H*.018,yy+d.l*H);c.stroke();
    });
  }else if(key==="fan"){
    var cx=W*.5,cy=H*.5,R=Math.min(W,H)*.38;
    c.globalAlpha=alpha*.9;c.lineWidth=Math.max(1.5,H*.014);
    c.beginPath();c.arc(cx,cy,R,0,6.283);c.stroke();
    c.beginPath();c.arc(cx,cy,R*.16,0,6.283);c.fill();
    for(i=0;i<3;i++){
      var a=t*7+i*2.094;
      c.beginPath();
      c.moveTo(cx,cy);
      c.quadraticCurveTo(cx+Math.cos(a+.7)*R*.62,cy+Math.sin(a+.7)*R*.62,
                         cx+Math.cos(a)*R*.94,cy+Math.sin(a)*R*.94);
      c.quadraticCurveTo(cx+Math.cos(a-.55)*R*.55,cy+Math.sin(a-.55)*R*.55,cx,cy);
      c.globalAlpha=alpha*.5;c.fill();
    }
  }else if(key==="ocean"){
    for(var wv=0;wv<4;wv++){
      var base=H*(.52+wv*.13),amp=H*(.045+wv*.014);
      c.globalAlpha=alpha*(.95-wv*.18);
      c.lineWidth=Math.max(1.5,H*.016);
      c.beginPath();
      for(x=0;x<=W;x+=5){
        y=base+Math.sin(x/W*7.5+t*(1.5-wv*.18)+wv*1.4)*amp
             +Math.sin(x/W*17-t*2.2+wv)*amp*.35;
        x===0?c.moveTo(x,y):c.lineTo(x,y);
      }
      c.stroke();
      if(wv===3){c.lineTo(W,H);c.lineTo(0,H);c.closePath();
        c.globalAlpha=alpha*.16;c.fill();}
    }
  }else if(key==="noise"){
    var n=420,sz=Math.max(1.4,H*.014);
    for(i=0;i<n;i++){
      c.globalAlpha=alpha*(.12+Math.random()*.6);
      c.fillRect(Math.random()*W,Math.random()*H,sz,sz);
    }
    c.globalAlpha=alpha*.8;c.lineWidth=Math.max(1.5,H*.013);
    c.beginPath();
    for(x=0;x<=W;x+=4){
      y=H*.8+(Math.random()-.5)*H*.13;x===0?c.moveTo(x,y):c.lineTo(x,y);
    }
    c.stroke();
  }else if(key==="vacuum"){
    var vx=W*.5,vy=H*.5,VR=Math.min(W,H)*.4;
    c.lineWidth=Math.max(1.5,H*.014);
    for(i=0;i<3;i++){
      c.globalAlpha=alpha*(.85-i*.18);
      c.beginPath();
      for(var p=0;p<=1.001;p+=.045){
        var ang=t*4.4+i*2.094+p*4.6,rr=VR*(1-p*.88);
        x=vx+Math.cos(ang)*rr;y=vy+Math.sin(ang)*rr*.92;
        p===0?c.moveTo(x,y):c.lineTo(x,y);
      }
      c.stroke();
    }
    motes.forEach(function(m){
      var rr=((m.r-t*.14*m.s)%1+1)%1,ang=m.a+t*2.6;
      c.globalAlpha=alpha*(.25+rr*.7);
      c.beginPath();
      c.arc(vx+Math.cos(ang)*rr*VR*1.15,vy+Math.sin(ang)*rr*VR*1.05,
            Math.max(1,H*.011*(1.2-rr*.6)),0,6.283);c.fill();
    });
    c.globalAlpha=alpha;
    c.beginPath();c.arc(vx,vy,H*.055,0,6.283);c.fill();
  }
  c.restore();
}
function drawViz(dt){
  sizeViz();
  if(!window.matchMedia("(prefers-reduced-motion: reduce)").matches)vizT+=dt*(state.playing?1:0.35);
  var W=viz.width,H=viz.height,c=vctx;
  c.clearRect(0,0,W,H);
  var act=activeKeys();
  if(!act.length){ /* idle: five slow phosphor waves, one colour per sound, + moon */
    c.save();
    c.lineCap="round";
    c.lineWidth=Math.max(1.5,H*.012);
    SOUNDS.forEach(function(s,si){
      var col=accentOf(s);
      c.globalAlpha=.27;c.strokeStyle=col;c.shadowColor=col;c.shadowBlur=H*0.04;
      c.beginPath();
      for(var x=0;x<=W;x+=6){
        var y=H*(.5+si*.042)+Math.sin(x/W*9+vizT*.7+si*1.25)*H*.04;
        x===0?c.moveTo(x,y):c.lineTo(x,y);
      }
      c.stroke();
    });
    c.globalAlpha=.8;c.fillStyle="#ffd98a";c.shadowColor="#ffb042";c.shadowBlur=H*0.06;
    c.beginPath();c.arc(W*.72,H*.2,H*.075,0,6.283);c.fill();
    c.restore();
    return;
  }
  act.forEach(function(key){
    var base=state.playing?1:.45;
    var vol=Math.max(chanL(key,0).on?chanL(key,0).vol:0,
                     chanL(key,1).on?chanL(key,1).vol:0);
    var a=base*(0.35+0.65*vol/10);
    if(key!==state.focused)a*=0.55;
    drawLayer(key,a,W,H,vizT);
  });
}
/* ================= tick: timer + screen ================= */
var lastT=performance.now(),screenAcc=0;
function tick(now){
  var dt=Math.min(0.1,(now-lastT)/1000);lastT=now;
  updateTimerLeft();
  if(state.playing&&activeLayers().length&&state.timerMin>0){
    if(state.timerLeft<=0)expireTimer();
    else if(state.timerLeft<31)applyAll();
  }
  screenAcc+=dt;
  if(screenAcc>0.25){screenAcc=0;refreshScreen()}
  drawViz(dt);
  requestAnimationFrame(tick);
}

/* ================= keyboard ================= */
document.addEventListener("keydown",function(e){
  var keyIdx="1234567890-".indexOf(e.key);
  if(keyIdx>=0&&keyIdx<SOUNDS.length)toggleSound(SOUNDS[keyIdx].key);
  else if(e.key==="+")addSecond(state.focused);
  else if(e.key===" "&&document.activeElement===document.body){e.preventDefault();playBtn.click()}
  else if(e.key==="ArrowUp"&&document.activeElement===document.body){ensureCtx();setMaster(state.master+1,true)}
  else if(e.key==="ArrowDown"&&document.activeElement===document.body){ensureCtx();setMaster(state.master-1,true)}
  else if(e.key==="[")setVariant(state.focused,chan(state.focused).variant-1);
  else if(e.key==="]")setVariant(state.focused,chan(state.focused).variant+1);
  else if(e.key==="t"||e.key==="T")cycleTimer();
  else if(e.key==="d"||e.key==="D")$("dim-btn").click();
  else if(e.key==="l"||e.key==="L")$("loop-btn").click();
  else if(e.key==="p"||e.key==="P")applyPreset(presetIdx+1);
  else if(e.key==="ArrowLeft"&&document.body.getAttribute("data-face")!=="radio")slideModel(-1);
  else if(e.key==="ArrowRight"&&document.body.getAttribute("data-face")!=="radio")slideModel(1);
});
document.addEventListener("pointerdown",function(){ensureCtx()},{once:true});

setMaster(7,false);
refresh();
requestAnimationFrame(tick);
