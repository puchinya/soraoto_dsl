(() => {
"use strict";

const SONG_CATALOG_URL="songs/index.json";
const DEFAULT_SOURCE=`title: "First Song"
tempo: 124
meter: 4/4
key: C.major

track Bass { sound: SuperSynth.pluck_bass  gain: -8db }
track Piano { sound: SuperSynth.concert_grand  gain: -9db }
track Drums { sound: DrumMachine.studio }

section Verse 4 {
  chords { C | G/B | Am7 | Fmaj7 | }
  Bass = chords |> BassRoot(octave: 2, mode: chord_bass)
  Piano = chords |> PianoVoicing(range: c3..c5, voice_leading: nearest)
}

section Chorus 4 {
  chords { C | G | F | G | }
  Bass = Verse.Bass
  Piano = Verse.Piano
  Drums {
    @16
    Kick:  x...x...x...x... | %*3 |
    Snare: ....X.......X... | %*3 |
    Hat:   xxxxxxxxxxxxxxxx | %*3 |
  }
}

arrangement { Verse Chorus }
`;

const el=id=>document.getElementById(id);
const editor=el("editor"), errors=el("errors"), status=el("status"), tracksEl=el("tracks"), canvas=el("timeline"), ctx2d=canvas.getContext("2d"), sampleSelect=el("sampleSelect");
const appRoot=el("appRoot"), busyOverlay=el("busyOverlay"), busyText=el("busyText"), transportState=el("transportState");
const debugUi={toggle:el("debugToggleBtn"),panel:el("debugPanel"),log:el("debugLog"),summary:el("debugSummary"),clear:el("debugClearBtn"),copy:el("debugCopyBtn")};
const ui={
  compile:el("compileBtn"), play:el("playBtn"), stop:el("stopBtn"),
  load:el("loadSampleBtn"), refresh:el("refreshSongsBtn"),
  exportMidi:el("exportMidiBtn"), exportGarageBand:el("exportGarageBandBtn"),
  render:el("renderWavBtn"), renderOpus:el("renderOpusBtn"), tempo:el("tempoInput"), sample:sampleSelect
};
const mobileViewButtons=[...document.querySelectorAll("[data-mobile-view]")];
function setMobileView(view){
  const allowed=new Set(["mixer","source","tools"]);
  if(!allowed.has(view))view="mixer";
  appRoot.classList.remove("mobile-view-mixer","mobile-view-source","mobile-view-tools");
  appRoot.classList.add(`mobile-view-${view}`);
  for(const b of mobileViewButtons){
    const active=b.dataset.mobileView===view;
    b.classList.toggle("active",active);
    b.setAttribute("aria-pressed",active?"true":"false");
  }
  requestAnimationFrame(()=>{if(view==="mixer")drawTimeline();});
}

const state={
  made:null,view:null,audio:null,song:null,beat:null,muted:new Set(),solo:new Set(),
  raf:0,underruns:0,faults:0,uiMode:"idle",dirty:true,compileValid:false,runtimeReady:false,cannotPlay:null,
  meterHold:new Map(),lastUiPaint:0,lastMeterPaint:0,
  editTimer:0,applying:false,
  audioKeepAlive:null,debugLines:[],loadSerial:0,playSerial:0
};
let serverSongs=[];
{
  const saved=localStorage.getItem("soraotoDSL.source");
  editor.value=saved||DEFAULT_SOURCE;
}

function debugEvent(name,data={}){
  const ac=state.audio;
  const row={wallMs:Math.round(performance.now()),audioTime:ac&&Number.isFinite(ac.currentTime)?+ac.currentTime.toFixed(6):null,load:state.loadSerial,play:state.playSerial,event:name,...data};
  const line=JSON.stringify(row);state.debugLines.push(line);if(state.debugLines.length>1200)state.debugLines.splice(0,state.debugLines.length-1200);
  if(debugUi.log){debugUi.log.textContent=state.debugLines.join("\n");debugUi.log.scrollTop=debugUi.log.scrollHeight;}
  if(debugUi.summary)debugUi.summary.textContent=`L${state.loadSerial} P${state.playSerial} · ${name}`;
}
function nextPaint(){
  return new Promise(resolve=>requestAnimationFrame(()=>setTimeout(resolve,0)));
}
function busyMode(mode=state.uiMode){
  return ["compiling","loading","starting","stopping","rendering","exporting"].includes(mode);
}
function syncUi(){
  const mode=state.uiMode,busy=busyMode(mode),playing=mode==="playing";
  appRoot.classList.toggle("busy",busy);
  appRoot.setAttribute("aria-busy",busy?"true":"false");
  busyOverlay.setAttribute("aria-hidden",busy?"false":"true");

  ui.compile.disabled=busy;
  ui.play.disabled=busy||playing||!state.runtimeReady;
  ui.stop.disabled=!playing;
  ui.load.disabled=busy||playing;
  ui.refresh.disabled=busy||playing;
  ui.exportMidi.disabled=busy||playing;
  ui.exportGarageBand.disabled=busy||playing;
  ui.render.disabled=busy||playing||!state.runtimeReady;
  ui.renderOpus.disabled=busy||playing||!state.runtimeReady;
  ui.tempo.disabled=busy||playing;
  ui.sample.disabled=busy||playing;
  editor.disabled=busy;
  tracksEl.querySelectorAll("button").forEach(b=>b.disabled=busy);

  transportState.textContent=
    mode==="playing"?"Playing":
    mode==="compiling"?"Compiling":
    mode==="starting"?"Preparing":
    mode==="stopping"?"Stopping":
    mode==="rendering"?"Rendering":
    mode==="loading"?"Loading":
    mode==="exporting"?"Exporting":"Stopped";
}
function setUiMode(mode,message=null){
  state.uiMode=mode;
  if(message)busyText.textContent=message;
  syncUi();
}
syncUi();

/** Play and the audio export need features that depend on the browser and the server. */
function checkRuntime(){
  const reason=window.SoraotoPlayer?SoraotoPlayer.unsupported():"player.mjs is not loaded";
  state.runtimeReady=!reason;
  if(reason){
    state.cannotPlay=`This page cannot play: ${reason}`;
    renderDiagnostics(state.made?.diagnostics||[]);
    console.error("soraotoDSL cannot play here",{reason,build:window.SORAOTO_BUILD_ID});
  }
  syncUi();
}

async function fetchSongCatalog(){
  status.className="status";status.textContent="Loading song list…";
  try{
    const previous=sampleSelect.value;
    const r=await fetch(SONG_CATALOG_URL,{cache:"no-store"});
    if(!r.ok)throw new Error(`HTTP ${r.status}`);
    const d=await r.json();
    serverSongs=d.songs||[];
    sampleSelect.innerHTML="";
    const groups=new Map();
    for(const song of serverSongs){
      const category=song.category||"Other";
      if(!groups.has(category))groups.set(category,[]);
      groups.get(category).push(song);
    }
    for(const [category,songs] of groups){
      const g=document.createElement("optgroup");
      g.label=category;
      for(const song of songs){
        const o=document.createElement("option");
        o.value=song.id;
        o.textContent=`${song.title} · ${song.tempo||"?"} BPM`;
        g.appendChild(o);
      }
      sampleSelect.appendChild(g);
    }
    if(serverSongs.some(s=>s.id===previous))sampleSelect.value=previous;
    status.className="status ok";
    status.textContent=`Loaded ${serverSongs.length} songs · ${groups.size} categories`;
  }catch(e){
    sampleSelect.innerHTML="<option>Failed to load</option>";
    status.className="status error";
    status.textContent=`Song list load failed: ${e.message}`;
  }
}
/** Ends the threads of the loaded song. The AudioContext stays open for the next one. */
async function releaseSong(){
  const song=state.song;state.song=null;
  if(!song)return;
  const problems=await song.dispose();
  debugEvent("song.release",{problems});
}

async function loadSelectedServerSong(){
  if(state.uiMode!=="idle")return;
  const song=serverSongs.find(x=>x.id===sampleSelect.value);if(!song)return;
  state.loadSerial++;debugEvent("load.request",{song:song.id,title:song.title});
  // Flip state before awaiting teardown so repeated Load taps cannot run two
  // teardown/fetch/compile transactions concurrently.
  setUiMode("loading","Loading song…");
  status.className="status";status.textContent=`Loading ${song.title}…`;
  await releaseSong();
  await nextPaint();
  try{
    const u=new URL(song.file,new URL(SONG_CATALOG_URL,location.href));
    const r=await fetch(u,{cache:"no-store"});if(!r.ok)throw new Error(`HTTP ${r.status}`);
    const source=await r.text();
    const contentType=String(r.headers?.get?.("content-type")||"").toLowerCase();
    if(contentType.includes("text/html")||/^\s*<!doctype html\b/i.test(source)||/^\s*<html\b/i.test(source)){
      throw new Error(`Song URL returned HTML instead of soraoto source: ${u.pathname}`);
    }
    editor.value=source;
    localStorage.setItem("soraotoDSL.source",editor.value);
    state.dirty=true;
    setUiMode("compiling","Compiling…");
    await nextPaint();
    if(!hasErrors(await compileNow())){
      status.className="status ok";
      status.textContent=`Loaded · ${song.title} · ready to play`;
    }
  }catch(e){
    status.className="status error";status.textContent=`Song load failed: ${e.message}`;
  }finally{
    setUiMode("idle");
  }
}
function ensureAudio() {
  // The engine computes far ahead by itself, so the output needs no deep buffer.
  if (!state.audio || state.audio.state === "closed") state.audio = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: "balanced" });
  return state.audio;
}
function startAudioKeepAlive(ac){
  if(state.audioKeepAlive)return state.audioKeepAlive;
  // WebKit can suspend/starve an otherwise idle AudioContext while the app is
  // loading the engine and the plugins. Start an inaudible oscillator
  // directly from the user's Play gesture and keep it alive until Stop/end.
  const osc=ac.createOscillator();
  const gain=ac.createGain();
  osc.frequency.value=20;
  gain.gain.value=0.0000001;
  osc.connect(gain);
  gain.connect(ac.destination);
  osc.start();
  const keep={osc,gain};
  state.audioKeepAlive=keep;
  return keep;
}
function stopAudioKeepAlive(){
  const keep=state.audioKeepAlive;
  state.audioKeepAlive=null;
  if(!keep)return;
  try{keep.osc.stop();}catch{}
  try{keep.osc.disconnect();}catch{}
  try{keep.gain.disconnect();}catch{}
}
function unlockAudioFromGesture(){
  // iOS/Safari requires AudioContext creation/resume while the Play tap is
  // still in the transient user-activation call stack. Do this before any
  // await (compile paint, fetch, AudioWorklet setup, etc.).
  const ac=ensureAudio();
  startAudioKeepAlive(ac);
  let resumePromise=Promise.resolve();
  if(ac.state==="suspended"||ac.state==="interrupted"){
    try{resumePromise=Promise.resolve(ac.resume());}
    catch(e){resumePromise=Promise.reject(e);}
  }
  return {ac,resumePromise};
}

function activeTrack(track){if(state.solo.size)return state.solo.has(track.name);return !state.muted.has(track.name);}
const trackIsAudible=name=>activeTrack({name});
function toggleSet(set,key){set.has(key)?set.delete(key):set.add(key);}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));}

async function stopPlayback(updateStatus=true){
  if(state.uiMode!=="stopping")setUiMode("stopping","Stopping audio…");
  cancelAnimationFrame(state.raf);state.raf=0;
  try{await state.song?.stop();}
  catch(e){
    // The engine no longer answers. The next Play starts a new one.
    debugEvent("stop.failed",{message:e.message});
    await releaseSong();
  }
  stopAudioKeepAlive();
  state.beat=null;
  state.meterHold.clear();
  updateMeters(true);
  setUiMode("idle");
  if(updateStatus){status.className="status ok";status.textContent="Stopped";}
  drawTimeline();
}

function playFailed(message){
  status.className="status error";status.textContent=message;
  stopAudioKeepAlive();
  setUiMode("idle");
}

async function play(){
  if(state.uiMode!=="idle"||!state.runtimeReady)return;
  state.playSerial++;debugEvent("play.request",{build:window.SORAOTO_BUILD_ID||null});

  // Must happen synchronously from the Play click on iOS.
  const unlocked=unlockAudioFromGesture();

  setUiMode("compiling","Compiling before playback…");
  status.className="status";status.textContent="Compiling…";
  await nextPaint();

  let made;
  try{made=await compileNow();}
  catch(e){playFailed(`Compile failed: ${e.message}`);return;}
  if(hasErrors(made)){stopAudioKeepAlive();setUiMode("idle");return;}

  setUiMode("starting","Preparing audio…");
  status.className="status";status.textContent="Preparing audio…";
  await nextPaint();

  const ac=unlocked.ac;
  try{
    await unlocked.resumePromise;
    if(ac.state==="suspended"||ac.state==="interrupted")await ac.resume();
  }catch(e){playFailed(`Audio start was blocked: ${e.message||e}`);return;}

  try{
    // An unchanged song keeps its engine.
    if(state.song&&(state.song.source!==editor.value||state.song.context!==ac))await releaseSong();
    if(!state.song){
      const song=await SoraotoPlayer.load(made,ac,trackIsAudible);
      state.song=Object.assign(song,{source:editor.value,context:ac});
    }
    // WebKit may have suspended the context while the song was loading.
    if(ac.state!=="running")await ac.resume();
    if(ac.state!=="running")throw new Error(`AudioContext is ${ac.state}`);
    await state.song.play(0);
  }catch(e){
    console.error(e);
    await releaseSong().catch(()=>{});
    playFailed(`Playback failed: ${e.message}`);
    return;
  }
  debugEvent("play.start",{sampleRate:ac.sampleRate,baseLatency:ac.baseLatency,outputLatency:ac.outputLatency});

  state.meterHold.clear();
  state.lastUiPaint=0;state.lastMeterPaint=0;state.underruns=state.song.status().underruns;state.faults=state.song.status().faults;
  setUiMode("playing");
  status.className="status ok";status.textContent=`Playing · ${currentProjectTitle()}`;

  const tick=(now=performance.now())=>{
    if(state.uiMode!=="playing")return;
    const s=state.song.status();
    state.beat=s.beat;
    if(now-state.lastUiPaint>=66){drawTimeline();state.lastUiPaint=now;}
    if(now-state.lastMeterPaint>=100){updateMeters();state.lastMeterPaint=now;}
    if(s.underruns>state.underruns){state.underruns=s.underruns;debugEvent("audio.underrun",{total:s.underruns});}
    if(s.faults>state.faults){state.faults=s.faults;debugEvent("plugin.fault",{plugin:s.faulty,total:s.faults});status.className="status error";status.textContent=`${s.faulty} failed`;}
    if(s.broken){
      releaseSong().finally(()=>stopPlayback(false)).then(()=>{status.className="status error";status.textContent=`${s.faulty||"An edit"} stopped the engine`;});
      return;
    }
    if(s.tail)transportState.textContent="Tail";
    if(s.finished){
      stopPlayback(false).then(()=>{status.className="status ok";status.textContent="Playback finished";});
      return;
    }
    state.raf=requestAnimationFrame(tick);
  };
  tick();
}

/** Moves the playing song to the clicked place of the timeline. */
async function seek(event){
  if(state.uiMode!=="playing"||!state.view)return;
  const r=canvas.getBoundingClientRect(),v=timelineView(r.width);
  const beat=(event.clientX-r.left-v.left)/v.width*v.maxBeat;
  if(beat<0||beat>=state.view.length)return;
  debugEvent("seek",{beat:+beat.toFixed(3)});
  try{await state.song.play(beat);}
  catch(e){await stopPlayback(false);status.className="status error";status.textContent=`Seek failed: ${e.message}`;}
}
const hasErrors=made=>SoraotoCompiler.errorsOf(made).length>0;
async function compileNow(){
  localStorage.setItem("soraotoDSL.source",editor.value);
  const made=await SoraotoCompiler.compile(editor.value);
  showSong(made);
  return made;
}
function showSong(made){
  const view=SoraotoCompiler.viewOf(made),ec=SoraotoCompiler.errorsOf(made).length,wc=made.diagnostics.length-ec;
  state.made=made;state.view=view;state.dirty=false;
  state.compileValid=!ec;
  el("tempoInput").value=String(Math.round(view.tempo));
  renderDiagnostics(made.diagnostics);
  renderTracks();
  drawTimeline();
  status.className="status "+(ec?"error":"ok");
  status.textContent=ec
    ?`${ec} error(s), ${wc} warning(s)`
    :`Compiled: ${view.tracks.reduce((n,t)=>n+t.events.length,0)} events · ${view.tracks.length} tracks · ${view.sections.length} sections${wc?` · ${wc} warnings`:""}`;
  syncUi();
}

/** Lets the playing song go on with what the editor holds. What has an error is silent, and the rest plays on. */
async function applyEdit(){
  clearTimeout(state.editTimer);state.editTimer=0;
  // The edit that is being applied looks at the editor again when it is done.
  if(state.uiMode!=="playing"||state.applying)return;
  const song=state.song,source=editor.value;
  const refuse=(message)=>{status.className="status error";status.textContent=`${message} · the last version keeps playing`;};
  localStorage.setItem("soraotoDSL.source",source);
  state.applying=true;
  try{
    if(source===song.source){
      showSong(state.made);
      if(state.compileValid)status.textContent=`Playing · ${currentProjectTitle()}`;
      return;
    }
    const started=performance.now(),made=await SoraotoCompiler.compile(source),failed=SoraotoCompiler.errorsOf(made).length;
    // A mistake that leaves nothing to play would end the song.
    if(failed&&!made.plan.length){renderDiagnostics(made.diagnostics);refuse(`${failed} error(s)`);return;}
    await song.update(made);
    song.source=source;
    debugEvent("edit.apply",{ms:Math.round(performance.now()-started),errors:failed});
    if(state.song!==song)return;
    showSong(made);
    if(state.uiMode==="playing")status.textContent=failed?`${failed} error(s) · the rest keeps playing`:`Playing · ${currentProjectTitle()} · edit applied`;
  }catch(e){
    debugEvent("edit.failed",{message:e.message});
    errors.textContent=`ERROR: ${e.message}`;
    if(state.uiMode==="playing")refuse("Edit not applied");
  }finally{
    state.applying=false;
    if(state.uiMode==="playing"&&editor.value!==source&&!state.editTimer)applyEdit();
  }
}

async function compileUi(){
  if(state.uiMode!=="idle")return state.made;
  setUiMode("compiling","Compiling…");
  status.className="status";status.textContent="Compiling…";
  await nextPaint();
  try{return await compileNow();}
  catch(e){
    state.compileValid=false;
    status.className="status error";status.textContent=`Compile failed: ${e.message}`;
    return null;
  }finally{setUiMode("idle");}
}

function renderDiagnostics(ds){errors.textContent=[...(state.cannotPlay?[state.cannotPlay]:[]),...ds.map(d=>`${d.severity.toUpperCase()} ${d.line}:${d.column} ${d.message}`)].join("\n");}
function meterElement(id){
  const m=document.createElement("div");
  m.className="meter";
  m.dataset.meterId=id;
  m.innerHTML='<div class="meter-rail"><div class="meter-fill"></div><div class="meter-peak"></div><span class="clip-badge">CLIP</span></div><span class="meter-readout">−∞</span>';
  return m;
}
function dbToMeterPercent(db){
  // Meter window: -60 dB .. 0 dB
  return Math.max(0,Math.min(100,(db+60)/60*100));
}
function updateMeters(clear=false){
  const values=!clear&&state.song?state.song.meters():{};
  const now=performance.now();
  document.querySelectorAll(".meter[data-meter-id]").forEach(m=>{
    const id=m.dataset.meterId,peak=values[id]||0,db=peak>1e-5?20*Math.log10(peak):-96;
    const fill=m.querySelector(".meter-fill"),peakEl=m.querySelector(".meter-peak"),read=m.querySelector(".meter-readout");
    const place=`${dbToMeterPercent(db).toFixed(1)}%`;
    fill.style.width=place;
    peakEl.style.left=place;
    read.textContent=db<=-60?"−∞":`${db.toFixed(0)}`;
    const old=state.meterHold.get(id)||0;
    if(peak>1){if(old<=now)debugEvent("meter.CLIP",{id,peak,db});state.meterHold.set(id,now+1800);}
    const clipped=(state.meterHold.get(id)||0)>now;
    m.classList.toggle("clip",clipped);
    if(clear){state.meterHold.delete(id);m.classList.remove("clip");}
  });
}
function mixerRow(title,detail,chip,...cells){
  const row=document.createElement("div");row.className="track";
  row.innerHTML=`<div><strong>${escapeHtml(title)}</strong><br><small>${escapeHtml(detail)}</small></div><span class="chip">${escapeHtml(chip)}</span>`;
  row.append(...cells,...Array.from({length:3-cells.length},()=>document.createElement("span")));
  tracksEl.appendChild(row);
}
function toggleButton(text,set,name){
  const b=document.createElement("button");b.textContent=text;b.className="toggle"+(set.has(name)?" active":"");
  b.onclick=()=>{toggleSet(set,name);state.song?.mix();renderTracks();};
  return b;
}
function renderTracks(){
  const view=state.view;
  tracksEl.innerHTML="";
  for(const s of view.sections)mixerRow(`§ ${s.name}`,`Section · ${s.bars} bars`,`${s.start.toFixed(1)}–${s.end.toFixed(1)}`);
  for(const t of view.tracks)mixerRow(t.name,`${t.sound}${t.shared?` · ↳ ${t.shared}`:""} · ${t.events.length} events${t.effects?` · ${t.effects} fx`:""}`,"TRACK",meterElement(t.name),toggleButton("M",state.muted,t.name),toggleButton("S",state.solo,t.name));
  for(const c of view.channels){
    const master=c.kind==="master";
    mixerRow(master?"MASTER":`↯ ${c.name}`,`${c.kind} · ${c.effects.join(" → ")||"no fx"}${master&&view.ducks?` · ${view.ducks} ducks`:""}`,master?"OUT":c.kind.toUpperCase(),meterElement(c.name));
  }
  syncUi();
}

function resizeCanvas(){const r=canvas.getBoundingClientRect(),d=devicePixelRatio||1,w=Math.max(1,Math.floor(r.width*d)),h=Math.max(1,Math.floor(r.height*d));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}ctx2d.setTransform(d,0,0,d,0,0);}
function timelineView(w){const compact=w<520,left=compact?56:92,right=compact?6:10;return {compact,left,width:w-left-right,maxBeat:Math.max(4,Math.ceil(state.view.length||4))};}
function drawTimeline(){
  resizeCanvas();
  const w=canvas.clientWidth,h=canvas.clientHeight,view=state.view;
  ctx2d.clearRect(0,0,w,h);ctx2d.fillStyle="#090d13";ctx2d.fillRect(0,0,w,h);
  if(!view)return;
  const {tracks,chords,bars}=view,lanes=tracks.length+(chords.length?1:0);
  if(!lanes)return;
  const {compact,left,width:pw,maxBeat}=timelineView(w),top=compact?10:14,ph=h-top-(compact?20:24),lh=ph/lanes,xOf=beat=>left+beat/maxBeat*pw;
  const line=(x,color)=>{ctx2d.strokeStyle=color;ctx2d.beginPath();ctx2d.moveTo(x,top);ctx2d.lineTo(x,top+ph);ctx2d.stroke();};
  const label=(text,y,color)=>{ctx2d.fillStyle=color;ctx2d.fillText(text.slice(0,compact?8:14),5,y+(compact?11:15));};
  ctx2d.font=`${compact?9:11}px ui-monospace,monospace`;
  for(let b=0;b<=maxBeat;b++)line(xOf(b),"#20293c");
  bars.forEach((b,i)=>{line(xOf(b),"#3b4c6c");ctx2d.fillStyle="#7787a5";ctx2d.fillText(`B${i+1}`,xOf(b)+3,h-7);});
  let lane=0;
  if(chords.length){
    const y=top+lane++*lh;label("◇Chords",y,"#d0b5ff");
    for(const c of chords){
      const x=xOf(c.start),ew=Math.max(2,c.duration/maxBeat*pw);
      ctx2d.fillStyle="#5a3f78";ctx2d.fillRect(x,y+lh*.2,ew,lh*.6);
      ctx2d.fillStyle="#eadcff";if(ew>25)ctx2d.fillText(c.symbol,x+3,y+lh*.62);
    }
  }
  for(const t of tracks){
    const y=top+lane++*lh;label(t.name,y,activeTrack(t)?"#c7d5eb":"#596477");
    let mn=127,mx=0;for(const e of t.events)if(!e.drum){mn=Math.min(mn,e.pitch);mx=Math.max(mx,e.pitch);}
    for(const e of t.events){
      const x=xOf(e.start),ew=Math.max(2,e.duration/maxBeat*pw);
      if(e.drum){ctx2d.fillStyle="#d9a657";ctx2d.fillRect(x,y+lh*.28,Math.max(3,ew*.4),lh*.44);}
      else{ctx2d.fillStyle="#65bde9";ctx2d.fillRect(x,y+lh*.78-((e.pitch-mn)/Math.max(1,mx-mn))*lh*.56,ew,Math.max(3,Math.min(6,lh*.12)));}
    }
  }
  if(state.beat!==null){ctx2d.lineWidth=2;line(xOf(Math.min(state.beat,view.length)),"#ffef8a");ctx2d.lineWidth=1;}
}
function currentProjectTitle(){return state.view?.title||"soraotoDSL";}
async function exportCurrentMidi(garageBand=false){
  if(state.uiMode!=="idle")return;
  setUiMode("exporting",garageBand?"Preparing GarageBand MIDI…":"Preparing MIDI…");
  await nextPaint();
  try{
    const made=await compileNow();
    if(hasErrors(made))return;
    const filename=SoraotoMidi.filename(currentProjectTitle(),garageBand);
    SoraotoWav.download(SoraotoMidi.build(made.song,{garageBand}),filename,"audio/midi");
    status.className="status ok";status.textContent=`Exported ${filename}`;
  }catch(e){
    if(e.at)renderDiagnostics(e.message.split("\n").map((message,i)=>({severity:"error",message,...SoraotoCompiler.placeOf(editor.value,e.at[i].from)})));
    status.className="status error";status.textContent=`Export failed: ${e.message}`;
  }finally{setUiMode("idle");}
}

function renderSettings({song}){
  const r=song.renders[0]??{name:"Main",sampleRate:song.sampleRate,bitDepth:song.bitDepth,normalize:false};
  if(r.channels)throw new Error(`render ${r.name} asks for single tracks, which this player cannot write`);
  if(r.bitDepth!==16&&r.bitDepth!==24)throw new Error(`This player writes 16 or 24 bits, not ${r.bitDepth}`);
  if(r.sampleRate<8000||r.sampleRate>192000)throw new Error(`This player writes 8 to 192 kHz, not ${r.sampleRate/1000} kHz`);
  return {name:r.name,sampleRate:r.sampleRate,bitDepth:r.bitDepth,normalize:r.normalize};
}
async function renderCurrent(format="wav"){
  if(state.uiMode!=="idle")return;
  const opus=format==="opus",label=opus?"Opus":"WAV";
  setUiMode("rendering",`Compiling for ${label} render…`);
  await nextPaint();

  let made,cfg;
  try{
    made=await compileNow();
    if(hasErrors(made)){setUiMode("idle");return;}
    cfg=renderSettings(made);if(opus)cfg.sampleRate=48000;
  }catch(e){
    status.className="status error";status.textContent=`Render failed: ${e.message}`;
    setUiMode("idle");return;
  }
  const detail=opus?"Opus":`${cfg.bitDepth}-bit WAV`;
  busyText.textContent=`Rendering ${cfg.sampleRate} Hz / ${detail}…`;
  status.className="status";status.textContent=`Rendering ${cfg.sampleRate} Hz / ${detail}…`;
  try{
    // The loaded song would share the processor with the rendering.
    await releaseSong();
    const rendered=await SoraotoPlayer.render(made,cfg.sampleRate,trackIsAudible,done=>{busyText.textContent=`Rendering ${detail} · ${Math.min(100,Math.round(done*100))}%`;});
    const bytes=opus?await SoraotoOpus.encode(rendered,{normalize:cfg.normalize,title:currentProjectTitle()}):SoraotoWav.encode(rendered,cfg.bitDepth,cfg.normalize);
    const safe=currentProjectTitle().replace(/[\\/:*?"<>|]+/g,"-").replace(/\s+/g,"-");
    const filename=`${safe}-${cfg.name}.${opus?"opus":"wav"}`;
    SoraotoWav.download(bytes,filename,opus?"audio/ogg":"audio/wav");
    status.className="status ok";
    status.textContent=`Rendered ${filename} · ${(bytes.byteLength/1024/1024).toFixed(1)} MB`;
  }catch(e){
    status.className="status error";status.textContent=`Render failed: ${e.message}`;
    console.error(e);
  }finally{
    setUiMode("idle");
  }
}

ui.compile.onclick=()=>state.uiMode==="playing"?applyEdit():compileUi();
ui.play.onclick=()=>play();
ui.stop.onclick=()=>{if(state.uiMode==="playing")stopPlayback().catch(e=>{status.className="status error";status.textContent=`Stop failed: ${e.message||e}`;setUiMode("idle");});};
ui.load.onclick=loadSelectedServerSong;
window.addEventListener("pagehide",()=>{releaseSong().catch(()=>{});state.audio?.close().catch(()=>{});state.audio=null;});
canvas.addEventListener("click",seek);
ui.refresh.onclick=fetchSongCatalog;
ui.exportMidi.onclick=()=>exportCurrentMidi(false);
ui.exportGarageBand.onclick=()=>exportCurrentMidi(true);
ui.render.onclick=()=>renderCurrent("wav");
ui.renderOpus.onclick=()=>renderCurrent("opus");

if(debugUi.toggle)debugUi.toggle.onclick=()=>{debugUi.panel.hidden=!debugUi.panel.hidden;debugEvent("debug.panel",{open:!debugUi.panel.hidden});};
if(debugUi.clear)debugUi.clear.onclick=()=>{state.debugLines=[];if(debugUi.log)debugUi.log.textContent="";if(debugUi.summary)debugUi.summary.textContent="cleared";};
if(debugUi.copy)debugUi.copy.onclick=async()=>{try{await navigator.clipboard.writeText(state.debugLines.join("\n"));debugEvent("debug.copy",{lines:state.debugLines.length});}catch(e){debugEvent("debug.copy.error",{message:String(e?.message||e)});}};

for(const b of mobileViewButtons){
  b.addEventListener("click",()=>setMobileView(b.dataset.mobileView));
}
setMobileView("mixer");

window.addEventListener("resize",drawTimeline);

/** Applies the edit after a short pause in typing. */
function scheduleEdit(){clearTimeout(state.editTimer);state.editTimer=setTimeout(applyEdit,400);}
editor.addEventListener("input",()=>{
  state.dirty=true;state.compileValid=false;
  if(state.uiMode==="idle"){
    status.className="status";
    status.textContent="Edited · Compile or Play to apply changes";
  }else if(state.uiMode==="playing")scheduleEdit();
});
editor.addEventListener("keydown",e=>{
  if(e.key==="Tab"&&!editor.disabled){
    e.preventDefault();
    const a=editor.selectionStart,b=editor.selectionEnd;
    editor.setRangeText("  ",a,b,"end");
    state.dirty=true;
    if(state.uiMode==="playing")scheduleEdit();
  }
  if((e.ctrlKey||e.metaKey)&&e.key==="Enter"){
    e.preventDefault();
    if(state.uiMode==="idle")play();else applyEdit();
  }
});

compileUi().then(checkRuntime);
fetchSongCatalog();
})();
