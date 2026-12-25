(() => {
"use strict";

const SONG_CATALOG_URL="songs/index.json";
const DEFAULT_SOURCE=`project {
  version: 1
  title: "soraotoDSL Draft v0.5 Web Test"
  tempo: 124bpm
  meter: 4/4
  key: C.major

  structure {
    Intro { bars: 2 }
    Verse { bars: 4 }
    Chorus { bars: 4 }
  }

  chords Harmony {
    Verse { C, G/B, Am7, Fmaj7, }
    Chorus { C, G, F, G, }
  }

  track Bass {
    Harmony |> BassRoot(octave: 2, mode: chord_bass)
    gain: -8db
  }

  track Piano {
    Harmony |> PianoVoicing(range: c3..c5, voice_leading: nearest)
    gain: -9db
  }

  track Drums {
    drums {
      Chorus {
        @16:
        Kick "x...x...x...x..."
        Snare "....X.......X..."
        Hat "xxxxxxxxxxxxxxxx"
      }
    }
  }
}`;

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
  ir:null,audio:null,song:null,beat:null,muted:new Set(),solo:new Set(),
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
    renderDiagnostics(state.ir?.diagnostics||[]);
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
    const ir=compileNow();
    if(ir&&!ir.diagnostics.some(d=>d.kind==="error")){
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

  let ir;
  try{ir=compileNow();}
  catch(e){playFailed(`Compile failed: ${e.message}`);return;}
  if(!ir||ir.diagnostics.some(d=>d.kind==="error")){stopAudioKeepAlive();setUiMode("idle");return;}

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
      const song=await SoraotoPlayer.load(ir,ac,trackIsAudible);
      state.song=Object.assign(song,{source:editor.value,context:ac});
      showWarnings(song.warnings);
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
  status.className="status ok";status.textContent=`Playing · ${ir.title||"soraotoDSL"}`;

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
  if(state.uiMode!=="playing"||!state.ir)return;
  const r=canvas.getBoundingClientRect(),v=timelineView(r.width);
  const beat=(event.clientX-r.left-v.left)/v.width*v.maxBeat;
  if(beat<0||beat>=state.ir.length)return;
  debugEvent("seek",{beat:+beat.toFixed(3)});
  try{await state.song.play(beat);}
  catch(e){await stopPlayback(false);status.className="status error";status.textContent=`Seek failed: ${e.message}`;}
}
function showWarnings(list){
  if(list.length)errors.textContent=[errors.textContent,...list.map(w=>`WARNING: ${w}`)].filter(Boolean).join("\n");
}

function compileNow(){
  localStorage.setItem("soraotoDSL.source",editor.value);
  const ir=SoraotoCompiler.compile(editor.value);
  showSong(ir);
  return ir;
}
function showSong(ir){
  state.ir=ir;state.dirty=false;
  state.compileValid=!(ir.diagnostics||[]).some(d=>d.kind==="error");
  el("tempoInput").value=String(Math.round(ir.tempo||120));
  renderDiagnostics(ir.diagnostics||[]);
  renderTracks(ir.tracks||[]);
  drawTimeline();
  const ec=(ir.diagnostics||[]).filter(d=>d.kind==="error").length;
  const wc=(ir.diagnostics||[]).filter(d=>d.kind==="warning").length;
  const graphNodes=ir.audioGraph?.nodes?.length||0;
  status.className="status "+(ec?"error":"ok");
  status.textContent=ec
    ?`${ec} error(s), ${wc} warning(s)`
    :`Compiled v${SoraotoCompiler.version}: ${ir.events?.length||0} events · ${ir.tracks?.length||0} tracks · ${ir.harmonies?.length||0} harmony · ${ir.structure?.length||0} sections · ${graphNodes} graph nodes${wc?` · ${wc} warnings`:""}`;
  syncUi();
}

/** Lets the playing song go on with what the editor holds. With an error, the last version plays on. */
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
      renderDiagnostics(state.ir.diagnostics||[]);showWarnings(song.warnings);
      status.className="status ok";status.textContent=`Playing · ${state.ir.title||"soraotoDSL"}`;
      return;
    }
    const ir=SoraotoCompiler.compile(source),failed=(ir.diagnostics||[]).filter(d=>d.kind==="error").length;
    if(failed){renderDiagnostics(ir.diagnostics);refuse(`${failed} error(s)`);return;}
    const started=performance.now();
    await song.update(ir);
    song.source=source;
    debugEvent("edit.apply",{ms:Math.round(performance.now()-started)});
    if(state.song!==song)return;
    showSong(ir);
    showWarnings(song.warnings);
    if(state.uiMode==="playing")status.textContent=`Playing · ${ir.title||"soraotoDSL"} · edit applied`;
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
  if(state.uiMode!=="idle")return state.ir;
  setUiMode("compiling","Compiling…");
  status.className="status";status.textContent="Compiling…";
  await nextPaint();
  try{return compileNow();}
  catch(e){
    state.compileValid=false;
    status.className="status error";status.textContent=`Compile failed: ${e.message}`;
    return null;
  }finally{setUiMode("idle");}
}

function renderDiagnostics(ds){errors.textContent=[...(state.cannotPlay?[state.cannotPlay]:[]),...ds.map(d=>`${String(d.kind||"info").toUpperCase()}: ${d.message}`)].join("\n");}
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
function renderTracks(tracks){
  tracksEl.innerHTML="";

  for(const sec of state.ir?.structure||[]){
    const row=document.createElement("div");row.className="track";
    row.innerHTML=`<div><strong>§ ${escapeHtml(sec.name)}</strong><br><small>Section · ${sec.bars} bars</small></div><span class="chip">${sec.startBeat.toFixed(1)}–${sec.endBeat.toFixed(1)}</span><span></span><span></span><span></span>`;
    tracksEl.appendChild(row);
  }
  for(const h of state.ir?.harmonies||[]){
    const row=document.createElement("div");row.className="track";
    row.innerHTML=`<div><strong>◇ ${escapeHtml(h.name)}</strong><br><small>Harmony · ${h.events.length} chords</small></div><span class="chip">${h.length.toFixed(1)} beats</span><span></span><span></span><span></span>`;
    tracksEl.appendChild(row);
  }

  for(const t of tracks){
    const row=document.createElement("div");row.className="track";
    const info=document.createElement("div");
    const preset=t.events?.some(e=>e.type==="note")&&!t.sharedInstrument?window.SoraotoPlayer?.presetFor(t):null;
    info.innerHTML=`<strong>${escapeHtml(t.name)}</strong><br><small>${escapeHtml(t.instrument)}${preset?` / ${escapeHtml(preset)}`:""} · ${t.events?.length||0} events${t.dependency?` · ↳ ${escapeHtml(t.dependency)}`:""}${t.effects?.length?` · ${t.effects.length} fx`:""}</small>`;
    const chip=document.createElement("span");chip.className="chip";chip.textContent=`${(t.length||0).toFixed(1)} beats`;
    const meter=meterElement(t.name);
    const m=document.createElement("button");m.textContent="M";m.className="toggle"+(state.muted.has(t.name)?" active":"");
    m.onclick=()=>{toggleSet(state.muted,t.name);state.song?.mix();renderTracks(state.ir.tracks);};
    const so=document.createElement("button");so.textContent="S";so.className="toggle"+(state.solo.has(t.name)?" active":"");
    so.onclick=()=>{toggleSet(state.solo,t.name);state.song?.mix();renderTracks(state.ir.tracks);};
    row.append(info,chip,meter,m,so);tracksEl.appendChild(row);
  }

  for(const node of state.ir?.audioGraph?.nodes||[]){
    if(node.kind!=="bus")continue;
    const row=document.createElement("div");row.className="track";
    row.innerHTML=`<div><strong>↯ ${escapeHtml(node.id)}</strong><br><small>Bus · ${(node.effects||[]).map(x=>x.name).join(" → ")||"no fx"}</small></div>`;
    const chip=document.createElement("span");chip.className="chip";chip.textContent="BUS";
    row.append(chip,meterElement(node.id),document.createElement("span"),document.createElement("span"));
    tracksEl.appendChild(row);
  }

  if(state.ir?.audioGraph){
    const row=document.createElement("div");row.className="track";
    row.innerHTML=`<div><strong>MASTER</strong><br><small>${state.ir.audioGraph.nodes.length} nodes · ${state.ir.audioGraph.edges.length} edges · ${state.ir.audioGraph.sidechains.length} sidechains</small></div>`;
    const chip=document.createElement("span");chip.className="chip";chip.textContent="OUT";
    row.append(chip,meterElement("Master"),document.createElement("span"),document.createElement("span"));
    tracksEl.appendChild(row);
  }
  syncUi();
}

function resizeCanvas(){const r=canvas.getBoundingClientRect(),d=devicePixelRatio||1,w=Math.max(1,Math.floor(r.width*d)),h=Math.max(1,Math.floor(r.height*d));if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}ctx2d.setTransform(d,0,0,d,0,0);}
function timelineView(w){const compact=w<520,left=compact?56:92,right=compact?6:10;return {compact,left,width:w-left-right,maxBeat:Math.max(4,Math.ceil(state.ir.length||4))};}
function drawTimeline(){resizeCanvas();const w=canvas.clientWidth,h=canvas.clientHeight;ctx2d.clearRect(0,0,w,h);ctx2d.fillStyle="#090d13";ctx2d.fillRect(0,0,w,h);const ir=state.ir;if(!ir)return;const tracks=ir.tracks||[],harm=ir.harmonies||[];const lanes=tracks.length+harm.length;if(!lanes)return;const {compact,left,width:pw,maxBeat}=timelineView(w),top=compact?10:14,bottom=compact?20:24,ph=h-top-bottom,lh=ph/lanes,meter=ir.meter||[4,4],bar=meter[0]*(4/meter[1]);ctx2d.font=`${compact?9:11}px ui-monospace,monospace`;for(let b=0;b<=maxBeat;b++){const x=left+b/maxBeat*pw,isBar=Math.abs(b/bar-Math.round(b/bar))<1e-6;ctx2d.strokeStyle=isBar?"#3b4c6c":"#20293c";ctx2d.beginPath();ctx2d.moveTo(x,top);ctx2d.lineTo(x,top+ph);ctx2d.stroke();if(isBar&&b<maxBeat){ctx2d.fillStyle="#7787a5";ctx2d.fillText(`B${Math.floor(b/bar)+1}`,x+3,h-7);}}let lane=0;for(const hh of harm){const y=top+lane++*lh;ctx2d.fillStyle="#d0b5ff";ctx2d.fillText(("◇"+hh.name).slice(0,compact?8:14),5,y+(compact?11:15));for(const c of hh.events){const x=left+c.time/maxBeat*pw,ew=Math.max(2,c.duration/maxBeat*pw);ctx2d.fillStyle="#5a3f78";ctx2d.fillRect(x,y+lh*.2,ew,lh*.6);ctx2d.fillStyle="#eadcff";if(ew>25)ctx2d.fillText(c.symbol,x+3,y+lh*.62);}}for(const t of tracks){const y=top+lane++*lh;ctx2d.fillStyle=activeTrack(t)?"#c7d5eb":"#596477";ctx2d.fillText(((t.dependency?"↳":"")+t.name).slice(0,compact?8:14),5,y+(compact?11:15));const notes=(t.events||[]).filter(e=>e.type==="note"),ps=notes.flatMap(e=>e.pitches||[]),mn=ps.length?Math.min(...ps):36,mx=ps.length?Math.max(...ps):84;for(const e of t.events||[]){const x=left+e.time/maxBeat*pw,ew=Math.max(2,(e.duration||.1)/maxBeat*pw);if(e.type==="drum"){ctx2d.fillStyle="#d9a657";ctx2d.fillRect(x,y+lh*.28,Math.max(3,ew*.4),lh*.44);}else for(const p of e.pitches||[]){const yy=y+lh*.78-((p-mn)/Math.max(1,mx-mn))*lh*.56;ctx2d.fillStyle=t.dependency?"#7bd9ac":"#65bde9";ctx2d.fillRect(x,yy,ew,Math.max(3,Math.min(6,lh*.12)));}}}if(state.beat!==null){const x=left+Math.min(state.beat,ir.length)/maxBeat*pw;ctx2d.strokeStyle="#ffef8a";ctx2d.lineWidth=2;ctx2d.beginPath();ctx2d.moveTo(x,top);ctx2d.lineTo(x,top+ph);ctx2d.stroke();ctx2d.lineWidth=1;}}
function currentProjectTitle(){return state.ir?.title||"soraotoDSL";}
async function exportCurrentMidi(garageBand=false){
  if(state.uiMode!=="idle")return;
  setUiMode("exporting",garageBand?"Preparing GarageBand MIDI…":"Preparing MIDI…");
  await nextPaint();
  try{
    const ir=compileNow();
    if(!ir||ir.diagnostics.some(d=>d.kind==="error"))return;
    const r=SoraotoMidi.exportMidi(ir,{title:currentProjectTitle(),garageBand});
    status.className="status ok";status.textContent=`Exported ${r.filename}`;
  }catch(e){
    status.className="status error";status.textContent=`Export failed: ${e.message}`;
  }finally{setUiMode("idle");}
}

function renderSettings(ir){
  const r=(ir.renders||[]).find(x=>String(x.props?.format?.value||x.props?.format?.raw||'').toLowerCase()==='wav') || ir.renders?.[0] || null;
  const sr=Math.max(8000,Math.min(192000,Number(r?.props?.sample_rate?.value)||48000));
  const bd=Number(r?.props?.bit_depth?.value)||24;
  const normalize=Boolean(r?.props?.normalize?.value||false);
  return {name:r?.name||'Main',sampleRate:sr,bitDepth:bd===16?16:24,normalize};
}
async function renderCurrent(format="wav"){
  if(state.uiMode!=="idle")return;
  const opus=format==="opus",label=opus?"Opus":"WAV";
  setUiMode("rendering",`Compiling for ${label} render…`);
  await nextPaint();

  let ir;
  try{ir=compileNow();}
  catch(e){
    status.className="status error";status.textContent=`Compile failed: ${e.message}`;
    setUiMode("idle");return;
  }
  if(!ir||ir.diagnostics.some(d=>d.kind==="error")){setUiMode("idle");return;}
  const cfg=renderSettings(ir);if(opus)cfg.sampleRate=48000;
  const detail=opus?"Opus":`${cfg.bitDepth}-bit WAV`;
  busyText.textContent=`Rendering ${cfg.sampleRate} Hz / ${detail}…`;
  status.className="status";status.textContent=`Rendering ${cfg.sampleRate} Hz / ${detail}…`;
  try{
    // The loaded song would share the processor with the rendering.
    await releaseSong();
    const rendered=await SoraotoPlayer.render(ir,cfg.sampleRate,trackIsAudible,done=>{busyText.textContent=`Rendering ${detail} · ${Math.min(100,Math.round(done*100))}%`;});
    showWarnings(rendered.warnings);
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
