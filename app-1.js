
"use strict";
var SOUNDS=[
  {key:"vacuum",label:"VACUUM",short:"VAC",color:"#ffb042",dark:"#b96a00",variants:[
    {file:"vacuum-classic", name:"CLASSIC UPRIGHT"},
    {file:"vacuum-handheld",name:"HANDHELD CORDLESS"},
    {file:"vacuum-supermax",name:"SUPERMAX POWER"},
    {file:"vacuum-light",   name:"LIGHT & QUIET"},
    {file:"vacuum-robot",   name:"ROBOT VAC"}]},
  {key:"rain",label:"RAIN",short:"RAIN",color:"#56aaff",dark:"#1663c7",variants:[
    {file:"rain-steady",  name:"STEADY RAIN"},
    {file:"rain-drizzle", name:"LIGHT DRIZZLE"},
    {file:"rain-downpour",name:"HEAVY DOWNPOUR"},
    {file:"rain-roof",    name:"RAIN ON ROOF"},
    {file:"rain-thunder", name:"THUNDER RAIN"}]},
  {key:"fan",label:"FAN",short:"FAN",color:"#3ddc84",dark:"#0d8a4c",variants:[
    {file:"fan-desk",    name:"DESK FAN"},
    {file:"fan-ceiling", name:"CEILING FAN"},
    {file:"fan-tower",   name:"TOWER FAN"},
    {file:"fan-box",     name:"BOX FAN"},
    {file:"fan-purifier",name:"AIR PURIFIER"}]},
  {key:"noise",label:"NOISE",short:"NOISE",color:"#a86eff",dark:"#6d28d9",variants:[
    {file:"noise-brown",name:"BROWN NOISE"},
    {file:"noise-pink", name:"PINK NOISE"},
    {file:"noise-white",name:"WHITE NOISE"},
    {file:"noise-deep", name:"DEEP BROWN"},
    {file:"noise-green",name:"GREEN NOISE"}]},
  {key:"ocean",label:"OCEAN",short:"OCEAN",color:"#2fd8c8",dark:"#0a8577",variants:[
    {file:"ocean-surf", name:"ROLLING SURF"},
    {file:"ocean-calm", name:"CALM SHORE"},
    {file:"ocean-deep", name:"DEEP OCEAN"},
    {file:"ocean-storm",name:"STORM SURF"},
    {file:"ocean-tide", name:"GENTLE TIDE"}]}
];
var TIMERS=[0,15,30,45,60,120];
var $=function(id){return document.getElementById(id)};
var screenEl=$("screen"),playWrap=$("play-wrap"),playBtn=$("play-btn"),
    playGlyph=$("play-glyph"),dial=$("dial"),dialRot=$("dial-rot"),device=$("device");

var state={
  playing:false, focused:"rain",
  master:7, timerMin:0, timerLeft:0, timerEndAt:0,
  loop:true, dim:0, goodNight:false,
  theme:"silver", screenMode:"dark", model:"chrome",
  channels:{}
};
function freshChan(){return {on:false,vol:7,variant:0,loading:false,live:null,posBase:0,stamp:0,exists:true};}
SOUNDS.forEach(function(s){
  var second=freshChan();second.exists=false;second.vol=5;second.variant=1;
  state.channels[s.key]=[freshChan(),second];
});
function snd(key){for(var i=0;i<SOUNDS.length;i++)if(SOUNDS[i].key===key)return SOUNDS[i];}
function chan(key){return state.channels[key][0];}
function chanL(key,layer){return state.channels[key][layer||0];}
function eachLayer(fn){SOUNDS.forEach(function(s){for(var l=0;l<2;l++)fn(s.key,l,chanL(s.key,l));});}
function activeLayers(){
  var out=[];eachLayer(function(k,l,c){if(c.on)out.push({key:k,layer:l});});return out;
}
function activeKeys(){
  return SOUNDS.filter(function(s){return chanL(s.key,0).on||chanL(s.key,1).on})
    .map(function(s){return s.key});
}

/* ================= haptics =================
   Strong, felt pulses, fired synchronously inside the pointerdown gesture.
   Note: some browsers/webviews block navigator.vibrate entirely (and iOS
   Safari has no Vibration API) — there the mechanical click is the fallback. */
var hapticsOK=("vibrate" in navigator);
function buzz(p){
  if(!hapticsOK)return;
  try{
    var ok=navigator.vibrate(p);
    if(ok===false&&typeof p==="number")navigator.vibrate([p,30,p]);
  }catch(e){}
}

/* ================= audio: gapless WebAudio loops, one channel per sound ================= */
var actx=null; /* WebAudio is ONLY for the mechanical button clicks now.
   The sounds themselves play through HTMLAudioElements (below): Android
   suspends a WebAudio context when the app is backgrounded / screen off,
   which is why playback used to stop on leaving the app. A playing media
   element keeps going in the background and owns the lock-screen /
   notification media controls via the Media Session API. */
var blobUrls={},mediaEntries=[],rampTimer=0,lastHideAt=0;
/* All 25 loops embedded (Ogg Opus, base64) so this single file is fully
   standalone / offline-capable when exported or hosted as a PWA.
   Note: older Safari cannot decode Ogg Opus; if iOS support is needed,
   embed the .m4a set as a fallback (kept out here to hold file size down). */
