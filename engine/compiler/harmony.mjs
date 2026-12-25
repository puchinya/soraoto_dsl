// Harmony: chord timelines, and the tracks that follow or are generated from them.
import { compile as baseCompile, helpers } from "./notes.mjs";

const { midiFromNote } = helpers;
const NOTE_PC = {c:0,d:2,e:4,f:5,g:7,a:9,b:11};
const MAJOR=[0,2,4,5,7,9,11], MINOR=[0,2,3,5,7,8,10];
const GUITAR_TUNING=[40,45,50,55,59,64]; // string 6..1

function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
/** Blocks `keyword name { ... }`. After a colon the word is a value (`instrument: piano`), not the start of a block. */
function findBlocks(src, keyword){
  const out=[], re=new RegExp("(?<!:\\s*)\\b"+keyword+"\\s+([^\\s{]+)?\\s*\\{","g");
  let m;
  while((m=re.exec(src))){
    const open=src.indexOf("{",m.index); let depth=1,i=open+1,quote=null,esc=false;
    for(;i<src.length&&depth>0;i++){
      const ch=src[i];
      if(quote){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===quote)quote=null;continue;}
      if(ch==='"'||ch==="'"){quote=ch;continue;}
      if(ch==="{")depth++; else if(ch==="}")depth--;
    }
    if(depth!==0)throw new Error(`Unclosed ${keyword} block`);
    out.push({name:(m[1]||"").trim(),body:src.slice(open+1,i-1),start:m.index,end:i});
    re.lastIndex=i;
  }
  return out;
}
function meterOf(src){const m=src.match(/\bmeter\s*:\s*(\d+)\s*\/\s*(\d+)/);return m?[+m[1],+m[2]]:[4,4];}
function keyOf(src){
  const m=src.match(/\bkey\s*:\s*([A-Ga-g])([#b]?)\.(major|minor)/); if(!m)return null;
  let pc=NOTE_PC[m[1].toLowerCase()]; if(m[2]==="#")pc++;if(m[2]==="b")pc--;
  return {rootPc:(pc+12)%12,mode:m[3],name:`${m[1].toUpperCase()}${m[2]}.${m[3]}`};
}
function dur(tok){const m=String(tok).match(/^@(\d+)(d?)(t?)$/);if(!m)return null;let b=4/+m[1];if(m[2])b*=1.5;if(m[3])b*=2/3;return b;}
function tokenize(s){
  s=String(s).replace(/\/\/.*$/gm,"").replace(/\r?\n/g," ");const out=[];let i=0;
  while(i<s.length){if(/\s/.test(s[i])){i++;continue;}if(s[i]===","){out.push(",");i++;continue;}
    let j=i;while(j<s.length&&!/[\s,]/.test(s[j]))j++;out.push(s.slice(i,j));i=j;}
  return out;
}
function qualityIntervals(q){
  q=String(q||"");
  if(/^m7b5/.test(q))return[0,3,6,10];if(/^maj7/.test(q))return[0,4,7,11];if(/^m7/.test(q))return[0,3,7,10];
  if(/^m(?!aj)/.test(q))return[0,3,7];if(/^dim7/.test(q))return[0,3,6,9];if(/^dim/.test(q))return[0,3,6];
  if(/^aug/.test(q))return[0,4,8];if(/^sus2/.test(q))return[0,2,7];if(/^sus4/.test(q))return[0,5,7];
  if(/^7#9/.test(q))return[0,4,7,10,15];if(/^7/.test(q))return[0,4,7,10];if(/^add9/.test(q))return[0,4,7,14];
  return[0,4,7];
}
function absoluteChord(s){
  const m=String(s).match(/^([A-Ga-g])([#b]?)([^\/]*)((?:\/)([A-Ga-g])([#b]?))?$/);if(!m)return null;
  let root=NOTE_PC[m[1].toLowerCase()];if(m[2]==="#")root++;if(m[2]==="b")root--;root=(root+12)%12;
  let bass=root;if(m[5]){bass=NOTE_PC[m[5].toLowerCase()];if(m[6]==="#")bass++;if(m[6]==="b")bass--;bass=(bass+12)%12;}
  const q=m[3]||"";return{symbol:String(s),rootPc:root,bassPc:bass,quality:q,intervals:qualityIntervals(q),sourceMode:"absolute"};
}
function romanDeg(s){return({I:0,II:1,III:2,IV:3,V:4,VI:5,VII:6})[String(s).toUpperCase()];}
function romanChord(s,key){
  if(!key)return null;const m=String(s).match(/^([b#]?)([ivIV]+)(maj7|m7|7)?(?:\/([ivIV]+))?$/);if(!m)return null;
  const scale=key.mode==="minor"?MINOR:MAJOR;let root;
  if(m[4]){const d=romanDeg(m[4]);if(d==null)return null;root=(key.rootPc+scale[d]+7)%12;}
  else{const d=romanDeg(m[2]);if(d==null)return null;root=(key.rootPc+scale[d])%12;if(m[1]==="b")root=(root+11)%12;if(m[1]==="#")root=(root+1)%12;}
  let q=m[3]||"";if(!q&&m[2]===m[2].toLowerCase())q="m";
  return{symbol:String(s),rootPc:root,bassPc:root,quality:q,intervals:qualityIntervals(q),sourceMode:"roman"};
}
function nashChord(s,key){
  if(!key)return null;const m=String(s).match(/^([b#]?)([1-7])(maj7|m7|m|7)?$/);if(!m)return null;
  const scale=key.mode==="minor"?MINOR:MAJOR;let root=(key.rootPc+scale[+m[2]-1])%12;if(m[1]==="b")root=(root+11)%12;if(m[1]==="#")root=(root+1)%12;
  const q=m[3]||"";return{symbol:String(s),rootPc:root,bassPc:root,quality:q,intervals:qualityIntervals(q),sourceMode:"nashville"};
}
function chordOf(s,key){return absoluteChord(s)||romanChord(s,key)||nashChord(s,key);}
function parseHarmony(block,key,meter,diagnostics){
  const bar=meter[0]*(4/meter[1]);let d=bar,time=0,barStart=0;const events=[];
  for(let raw of tokenize(block.body)){
    if(raw===","){if(time-barStart>bar+1e-6)diagnostics.push({kind:"error",message:`Harmony ${block.name}: bar exceeds meter`});time=barStart+bar;barStart=time;continue;}
    let m=raw.match(/^(@\d+(?:d|t)?):$/);if(m){d=dur(m[1])||d;continue;}
    let one=null;m=raw.match(/^(@\d+(?:d|t)?)(.+)$/);if(m){one=dur(m[1]);raw=m[2];}
    const c=chordOf(raw,key);if(!c){diagnostics.push({kind:"warning",message:`Harmony ${block.name}: unsupported chord ${raw}`});continue;}
    const cd=one||d;events.push({...c,type:"chord",time,duration:cd,index:events.length,harmony:block.name});time+=cd;
  }
  return{name:block.name||"Harmony",type:"harmony",events,length:time,key};
}
function argsOf(s){
  const out={};if(!s)return out;let buf="",depth=0,parts=[];
  for(const ch of s){if(ch==="[")depth++;else if(ch==="]")depth--;if(ch===","&&depth===0){parts.push(buf);buf="";}else buf+=ch;}if(buf.trim())parts.push(buf);
  for(const p of parts){const i=p.indexOf(":");if(i<0)continue;out[p.slice(0,i).trim()]=p.slice(i+1).trim().replace(/^['"]|['"]$/g,"");}return out;
}
function pipelineOf(body){
  const m=body.match(/\b([A-Za-z_]\w*)\s*((?:\|>\s*[A-Za-z_]\w*\s*(?:\([^)]*\))?\s*)+)/s);if(!m)return null;
  const steps=[];const re=/\|>\s*([A-Za-z_]\w*)\s*(?:\(([^)]*)\))?/g;let x;while((x=re.exec(m[2])))steps.push({name:x[1],args:argsOf(x[2]||"")});
  return{source:m[1],steps};
}
function pcNear(pc,center){let n=Math.round(center);while(((n%12)+12)%12!==pc)n++;const c=[n-24,n-12,n,n+12,n+24];return c.reduce((a,b)=>Math.abs(b-center)<Math.abs(a-center)?b:a,c[0]);}
function pcOct(pc,oct){return(+oct+1)*12+pc;}
function tonePc(c,i){return(c.rootPc+c.intervals[(i-1)%c.intervals.length])%12;}
function degreePc(c,n){const target={3:4,5:7,7:10,9:14}[n];if(target==null)return c.rootPc;let best=c.intervals[0],dist=99;for(const iv of c.intervals){const d=Math.abs(iv-target);if(d<dist){dist=d;best=iv;}}if(dist>2)return null;return(c.rootPc+best)%12;}
function genBass(h,t,a){const oct=+(a.octave||2),mode=a.mode||"chord_bass";return h.events.map((c,i)=>({type:"note",time:c.time,duration:c.duration,pitches:[pcOct(mode==="root"?c.rootPc:c.bassPc,oct)],velocity:.76,track:t,voice:"generated",generatedBy:`${h.name}|>BassRoot`,harmonyIndex:i}));}
function genWalk(h,t,a){const oct=+(a.octave||2),out=[];h.events.forEach((c,i)=>{const next=h.events[i+1]||c,step=c.duration/4,root=pcOct(c.bassPc,oct),third=pcNear(degreePc(c,3),root+3),fifth=pcNear(degreePc(c,5),root+7),target=pcNear(next.bassPc,root),approach=a.approach==="chromatic"?target+(target>=root?-1:1):target;[root,third,fifth,approach].forEach((p,j)=>out.push({type:"note",time:c.time+j*step,duration:step*.86,pitches:[p],velocity:j? .66:.82,track:t,voice:"generated",generatedBy:`${h.name}|>WalkingBass`,harmonyIndex:i}));});return out;}
function rangeOf(s,def){const m=String(s||"").match(/^([a-gA-G][#b]?\d+)\.\.([a-gA-G][#b]?\d+)$/);return m?[midiFromNote(m[1]),midiFromNote(m[2])]:def;}
function voicing(c,range,prev,voices){
  const center=(range[0]+range[1])/2, pcs=c.intervals.map(iv=>(c.rootPc+iv)%12);let base=pcs.slice(0,voices).map(pc=>pcNear(pc,center)).sort((a,b)=>a-b);
  while(base.length<Math.min(voices,4))base.push(base[base.length-1]+12);
  const candidates=[];for(let inv=0;inv<base.length;inv++){let v=[...base];for(let i=0;i<inv;i++)v[i]+=12;v.sort((a,b)=>a-b);for(const sh of[-12,0,12]){const w=v.map(x=>x+sh);if(w.every(x=>x>=range[0]&&x<=range[1]))candidates.push(w);}}
  if(!candidates.length)candidates.push(base.map(x=>clamp(x,range[0],range[1])));
  const score=v=>prev?v.reduce((s,x,i)=>s+Math.abs(x-(prev[i]??x)),0):Math.abs(v.reduce((a,b)=>a+b,0)/v.length-center);
  return candidates.reduce((a,b)=>score(b)<score(a)?b:a,candidates[0]);
}
function genVoicing(h,t,a,pad){const range=rangeOf(a.range,pad?[60,84]:[48,72]),voices=+(a.voices||4),out=[];let prev=null;h.events.forEach((c,i)=>{const p=voicing(c,range,prev,voices);prev=p;out.push({type:"note",time:c.time,duration:c.duration*.94,pitches:p,velocity:pad?.46:.66,track:t,voice:"generated",generatedBy:`${h.name}|>${pad?"PadVoicing":"PianoVoicing"}`,harmonyIndex:i});});return out;}
function patNums(s){const m=String(s||"").match(/^\[(.*)\]$/);return m?m[1].split(",").map(x=>+x.trim()).filter(Number.isFinite):[1,3,5,3];}
function genArp(h,t,a){const p=patNums(a.pattern),d=dur(a.duration||"@8")||.5,range=rangeOf(a.range,[60,84]),out=[];h.events.forEach((c,i)=>{let x=0,j=0;while(x<c.duration-1e-9){const pitch=pcNear(tonePc(c,p[j%p.length]),(range[0]+range[1])/2);out.push({type:"note",time:c.time+x,duration:Math.min(d*.78,c.duration-x),pitches:[pitch],velocity:j%4===0?.72:.54,track:t,voice:"generated",generatedBy:`${h.name}|>Arpeggio`,harmonyIndex:i});x+=d;j++;}});return out;}
function guitarShape(c,style){
  const pcs=new Set(c.intervals.map(iv=>(c.rootPc+iv)%12)),out=[];let minF=99,maxF=0;
  for(let si=0;si<6;si++){const open=GUITAR_TUNING[si],stringIndex=6-si;let opts=[];for(let f=0;f<=9;f++)if(pcs.has((open+f)%12))opts.push(f);if(!opts.length)continue;let fret=style==="open"?opts[0]:opts.reduce((a,b)=>Math.abs(b-3)<Math.abs(a-3)?b:a,opts[0]);out.push({stringIndex,fret,pitch:open+fret});minF=Math.min(minF,fret);maxF=Math.max(maxF,fret);}
  return out.length>=4&&maxF-minF<=7?out:out.slice(-4);
}
const STRUM={pop8:"D.DU.UD.",four:"D...D...",driving:"DUD.DU.D",sync:"D..U.DU."};
function genGuitar(h,t,va,sa){const rhythm=STRUM[sa.style||"pop8"]||"D.DU.UD.",out=[];h.events.forEach((c,i)=>{const pos=guitarShape(c,va.style||"nearest"),step=c.duration/rhythm.length;for(let r=0;r<rhythm.length;r++){const sym=rhythm[r];if(sym===".")continue;const ordered=sym==="U"?[...pos].reverse():pos;ordered.forEach((p,k)=>out.push({type:"note",time:c.time+r*step+k*(sym==="U"?.014:.018),duration:step*.8,pitches:[p.pitch],velocity:r===0?.82:.62,track:t,voice:"generated-guitar",stringIndex:p.stringIndex,fret:p.fret,articulation:`strum-${sym}`,generatedBy:`${h.name}|>GuitarVoicing|>GuitarStrum`,harmonyIndex:i}));}});return out;}
function followEvents(block,h,t,diagnostics){
  const toks=tokenize(block.body),out=[];let d=1;
  h.events.forEach((c,idx)=>{let local=0,last=null;for(let raw of toks){if(raw===",")break;let m=raw.match(/^(@\d+(?:d|t)?):$/);if(m){d=dur(m[1])||d;continue;}if(local>=c.duration)break;if(raw==="_"){local+=d;continue;}let pitch;if(raw==="."){pitch=last;}else{let pc;if(raw==="root")pc=c.rootPc;else if(raw==="bass")pc=c.bassPc;else if(raw==="third")pc=degreePc(c,3);else if(raw==="fifth")pc=degreePc(c,5);else if(raw==="seventh")pc=degreePc(c,7);else if(raw==="ninth")pc=degreePc(c,9);else if(raw==="octave")pc=c.rootPc;else{const tm=raw.match(/^tone\((\d+)\)$/);if(tm)pc=tonePc(c,+tm[1]);}
      if(pc!=null){pitch=pcNear(pc,t.toLowerCase().includes("bass")?43:60)+(raw==="octave"?12:0);}else{const abs=midiFromNote(raw);if(abs!=null)pitch=abs;}}
    if(pitch==null){
      if(["third","fifth","seventh","ninth"].includes(raw)) diagnostics.push({kind:"error",message:`Track ${t}: chord degree ${raw} unavailable in ${c.symbol}`});
      else diagnostics.push({kind:"warning",message:`Track ${t}: unsupported follow token ${raw}`});
      local+=d;continue;
    }
    last=pitch;out.push({type:"note",time:c.time+local,duration:Math.min(d,c.duration-local),pitches:[pitch],velocity:.72,track:t,voice:"follow",generatedBy:`follow ${h.name}`,harmonyIndex:idx});local+=d;}});return out;
}
function compilePipeline(p,h,t,diagnostics){const names=p.steps.map(x=>x.name);let e=[];if(names[0]==="BassRoot")e=genBass(h,t,p.steps[0].args);else if(names[0]==="WalkingBass")e=genWalk(h,t,p.steps[0].args);else if(names[0]==="PianoVoicing")e=genVoicing(h,t,p.steps[0].args,false);else if(names[0]==="PadVoicing"||names[0]==="StringsVoicing")e=genVoicing(h,t,p.steps[0].args,true);else if(names[0]==="Arpeggio")e=genArp(h,t,p.steps[0].args);else if(names[0]==="GuitarVoicing"&&names[1]==="GuitarStrum")e=genGuitar(h,t,p.steps[0].args,p.steps[1].args);else diagnostics.push({kind:"warning",message:`Track ${t}: unsupported harmony pipeline ${names.join(" |> ")}`});return{events:e,pipeline:names};}

export function compile(source){
  const ir=baseCompile(source), diagnostics=[...ir.diagnostics], meter=meterOf(source), key=keyOf(source), harmonies=new Map(), dependencies=[];
  try{for(const b of findBlocks(source,"chords")){const h=parseHarmony(b,key,meter,diagnostics);harmonies.set(h.name,h);}}catch(e){diagnostics.push({kind:"error",message:e.message});}
  let tblocks=[];try{tblocks=findBlocks(source,"track");}catch(e){diagnostics.push({kind:"error",message:e.message});}
  for(const tb of tblocks){const track=ir.tracks.find(x=>x.name===tb.name);if(!track)continue;
    try{
      for(const f of findBlocks(tb.body,"follow")){const h=harmonies.get(f.name);if(!h){diagnostics.push({kind:"error",message:`Track ${tb.name}: unknown harmony ${f.name}`});continue;}const e=followEvents(f,h,tb.name,diagnostics);track.events.push(...e);track.length=Math.max(track.length,h.length);track.dependency=h.name;dependencies.push({source:h.name,target:tb.name,kind:"follow"});}
      const p=pipelineOf(tb.body);if(p){const h=harmonies.get(p.source);if(!h){diagnostics.push({kind:"error",message:`Track ${tb.name}: unknown harmony ${p.source}`});}else{const r=compilePipeline(p,h,tb.name,diagnostics);track.events.push(...r.events);track.length=Math.max(track.length,h.length);track.dependency=h.name;track.pipeline=r.pipeline;dependencies.push({source:h.name,target:tb.name,kind:"pipeline",pipeline:r.pipeline});}}
    }catch(e){diagnostics.push({kind:"error",message:`Track ${tb.name}: ${e.message}`});}
  }
  const events=ir.tracks.flatMap(t=>t.events).sort((a,b)=>a.time-b.time);const hlist=[...harmonies.values()];const length=Math.max(ir.length,...hlist.map(h=>h.length),...ir.tracks.map(t=>t.length));
  return {...ir,version:3,timeSignature:meter,meter,key,harmonies:hlist,dependencies,events,diagnostics,length,compilationStages:["Parser","AST","Name/Type Resolution","Harmony Resolution","Expansion","Instrument Performance Compilation","Performance IR"]};
}

export { chordOf, findBlocks, keyOf, parseHarmony, pipelineOf, followEvents, compilePipeline };
