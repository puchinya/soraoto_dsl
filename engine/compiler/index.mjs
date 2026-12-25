// The compiler of soraotoDSL: source text in, a song that the engine or a MIDI file can be made of out. Needs no browser.
import * as H from "./harmony.mjs";
import { helpers as noteHelpers } from "./notes.mjs";

const coreCompile = H.compile;
const { midiFromNote } = noteHelpers;

function clamp(v,a,b){return Math.max(a,Math.min(b,v));}
function stripComments(s){return String(s).replace(/\/\*[\s\S]*?\*\//g,"").replace(/\/\/.*$/gm,"");}
function dbToGain(v){const m=String(v??"").match(/^(-?\d+(?:\.\d+)?)db$/i);return m?Math.pow(10,+m[1]/20):Number(v);}
function timeToSeconds(v){const s=String(v??"").trim();let m=s.match(/^(-?\d+(?:\.\d+)?)(ms|s)$/i);if(!m)return null;return +m[1]*(m[2].toLowerCase()==="ms"?.001:1);}
function hzValue(v){const s=String(v??"").trim();let m=s.match(/^(-?\d+(?:\.\d+)?)(khz|hz)$/i);if(!m)return null;return +m[1]*(m[2].toLowerCase()==="khz"?1000:1);}
function unitValue(v){const s=String(v??"").trim();if(/^[-+]?\d+(?:\.\d+)?db$/i.test(s))return {type:"Db",value:dbToGain(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?(?:ms|s)$/i.test(s))return {type:"Time",value:timeToSeconds(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?(?:khz|hz)$/i.test(s))return {type:"Hz",value:hzValue(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?bpm$/i.test(s))return {type:"Bpm",value:parseFloat(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?bit$/i.test(s))return {type:"BitDepth",value:parseInt(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?bar$/i.test(s))return {type:"Bar",value:parseFloat(s),raw:s};if(/^[-+]?\d+(?:\.\d+)?$/.test(s))return {type:"Float",value:+s,raw:s};if(s==="true"||s==="false")return {type:"Bool",value:s==="true",raw:s};return {type:"String",value:s.replace(/^['"]|['"]$/g,""),raw:s};}
function scalar(body,key,fallback=null){const re=new RegExp("\\b"+key.replace(/[.*+?^${}()|[\]\\]/g,"\\$&")+"\\s*:\\s*([^\\n\\r}]+)");const m=body.match(re);return m?m[1].trim():fallback;}
/** `name: value` fields. Line ends mean nothing, so a value also ends before the next name. */
function propsOf(body){const out={};const re=/(?:^|[\s,])([A-Za-z_][\w.-]*)\s*:\s*((?:"[^"\n]*"|'[^'\n]*'|[^\n\r{}"'])+?)\s*,?(?=\s+[A-Za-z_][\w.-]*\s*:|\s*$)/gm;let m;while((m=re.exec(body)))out[m[1]]=unitValue(m[2]);return out;}
function findKeywordBlocks(src,keyword){return H.findBlocks(src,keyword);}
function findNamedBlocks(src){const out=[];const re=/\b([A-Za-z_][\w.]*)\s*\{/g;let m;while((m=re.exec(src))){const name=m[1];const open=src.indexOf("{",m.index);let d=1,i=open+1,q=null,esc=false;for(;i<src.length&&d;i++){const ch=src[i];if(q){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===q)q=null;continue;}if(ch==='"'||ch==="'"){q=ch;continue;}if(ch==="{")d++;else if(ch==="}")d--;}if(!d)out.push({name,body:src.slice(open+1,i-1),start:m.index,end:i});re.lastIndex=i;}return out;}
function topLevelNamedBlocks(src){return findNamedBlocks(src);}
function blockByName(src,name){return findNamedBlocks(src).find(b=>b.name===name)||null;}
function parseArgList(text){const vals=[];let b="",d=0,q=null;for(let i=0;i<String(text).length;i++){const ch=text[i];if(q){b+=ch;if(ch===q&&text[i-1]!=="\\")q=null;continue;}if(ch==='"'||ch==="'"){q=ch;b+=ch;continue;}if(ch==="["||ch==="(")d++;if(ch==="]"||ch===")")d--;if(ch===","&&d===0){vals.push(b.trim());b="";}else b+=ch;}if(b.trim())vals.push(b.trim());return vals;}

function parseImports(src){const out=[];let m;const re=/\bimport\s+(?:(component|plugin)\s+([A-Za-z_]\w*)\s+from\s+)?["']([^"']+)["']/g;while((m=re.exec(src)))out.push({kind:m[1]||"module",name:m[2]||null,path:m[3]});return out;}
function parseAssets(src){const b=findKeywordBlocks(src,"assets")[0];const out={};if(!b)return out;let m;const re=/([A-Za-z_]\w*)\s*=\s*["']([^"']+)["']/g;while((m=re.exec(b.body)))out[m[1]]=m[2];return out;}
function parseTypeDecls(src){const structs=[],enums=[];let m;const sr=/\bstruct\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)\}/g;while((m=sr.exec(src)))structs.push({name:m[1],body:m[2].trim()});const er=/\benum\s+([A-Za-z_]\w*)\s*\{([\s\S]*?)\}/g;while((m=er.exec(src)))enums.push({name:m[1],values:m[2].split(/\s+/).filter(Boolean)});return {structs,enums};}

function barBeats(meter){return meter[0]*(4/meter[1]);}
function parseStructure(src,meter){const sb=findKeywordBlocks(src,"structure")[0];const sections=[];if(!sb)return sections;let cursor=0;const re=/([A-Za-z_][\w.]*)\s*\{\s*bars\s*:\s*(\d+(?:\.\d+)?)\s*\}/g;let m;while((m=re.exec(sb.body))){const bars=+m[2],beats=bars*barBeats(meter);sections.push({name:m[1],bars,startBeat:cursor,endBeat:cursor+beats,startBar:cursor/barBeats(meter)+1,endBar:(cursor+beats)/barBeats(meter)+1});cursor+=beats;}return sections;}
function sectionMap(sections){return new Map(sections.map(s=>[s.name,s]));}
function resolvePosition(raw,sections,meter){if(raw==null)return 0;let s=String(raw).trim();const bm=s.match(/^(\d+(?:\.\d+)?)bar$/);if(bm)return (+bm[1]-1)*barBeats(meter);const sm=s.match(/^([A-Za-z_][\w.]*)(?:\.(start|end))?(?:\s*\+\s*(\d+(?:\.\d+)?)bar)?$/);if(sm){const sec=sections.get(sm[1]);if(!sec)return null;let v=sm[2]==="end"?sec.endBeat:sec.startBeat;if(sm[3])v+=+sm[3]*barBeats(meter);return v;}return Number.isFinite(+s)?+s:null;}

function parseTempo(src,meter){const fixed=(src.match(/\btempo\s*:\s*(\d+(?:\.\d+)?)\s*bpm/i)||[])[1];const map=[];if(fixed)map.push({kind:"step",beat:0,bpm:+fixed});const tb=findKeywordBlocks(src,"tempo")[0];if(tb){let m;const step=/(\d+(?:\.\d+)?)bar\s*:\s*(\d+(?:\.\d+)?)bpm/g;while((m=step.exec(tb.body)))map.push({kind:"step",beat:(+m[1]-1)*barBeats(meter),bpm:+m[2]});const ramp=/(\d+(?:\.\d+)?)bar\s*->\s*(\d+(?:\.\d+)?)bar\s*\{\s*(\d+(?:\.\d+)?)bpm\s*->\s*(\d+(?:\.\d+)?)bpm(?:\s*curve\s*:\s*([A-Za-z_]+))?/g;while((m=ramp.exec(tb.body)))map.push({kind:"ramp",startBeat:(+m[1]-1)*barBeats(meter),endBeat:(+m[2]-1)*barBeats(meter),startBpm:+m[3],endBpm:+m[4],curve:m[5]||"linear"});}if(!map.length)map.push({kind:"step",beat:0,bpm:120});return map.sort((a,b)=>(a.beat??a.startBeat)-(b.beat??b.startBeat));}
function parseMeterMap(src,baseMeter){const out=[{beat:0,meter:baseMeter}];const mb=findKeywordBlocks(src,"meter")[0];if(mb){let m;const re=/(\d+(?:\.\d+)?)bar\s*:\s*(\d+)\s*\/\s*(\d+)/g;while((m=re.exec(mb.body)))out.push({beat:(+m[1]-1)*barBeats(baseMeter),meter:[+m[2],+m[3]]});}return out.sort((a,b)=>a.beat-b.beat);}


function parseDynamics(src){
  const b=H.findBlocks(src,"dynamics")[0],out={p:.35,mp:.5,mf:.65,f:.85,pp:.25,ff:1};
  if(!b)return out;let m;const re=/([A-Za-z_]\w*)\s*:\s*(\d*\.?\d+)/g;while((m=re.exec(b.body)))out[m[1]]=clamp(+m[2],0,1);return out;
}
const CONTROL=/^control\s+([A-Za-z_][\w.]*)\s*:\s*([^\s,{}]+)/;
const PEDALS=["sustain","sostenuto","una_corda","half_pedal"],PEDAL_CCS=[64,66,67];
/** A `control` as an event of the note stream. compileFoundation moves it to the controls of the track. */
function controlEvent(path,raw,time,trackName,diagnostics){
  const pedal=PEDALS.find(p=>path===`piano.${p}`),value=Number(raw);
  if(!pedal){diagnostics.push({kind:"warning",message:`Track ${trackName}: control ${path} is not supported yet`});return [];}
  if(!(value>=0&&value<=1)){diagnostics.push({kind:"error",message:`Track ${trackName}: control ${path} must be 0..1 (got ${raw})`});return [];}
  return [{type:"control",target:pedal,time,value}];
}
/** The text of a block without its nested blocks. */
function ownText(body){return removeRanges(body,findNamedBlocks(body));}
function ownField(own,key,fallback=null){return own.match(new RegExp("\\b"+key+"\\s*:\\s*([^\\s,]+)"))?.[1]??fallback;}
/** `control` written in a track or in one of its sections, outside notes. */
function blockControls(body,sections,trackName,diagnostics){
  const out=[],read=(text,time)=>{for(const m of ownText(text).matchAll(new RegExp(CONTROL.source.slice(1),"g")))out.push(...controlEvent(m[1],m[2],time,trackName,diagnostics));};
  read(body,0);
  for(const [name,section] of sections){const b=blockByName(body,name);if(b)read(b.body,section.startBeat);}
  return out;
}
function coreScan(text){
  const out=[];let i=0;const ws=()=>{while(i<text.length&&/\s/.test(text[i]))i++;};
  while(i<text.length){ws();if(i>=text.length)break;if(text[i]===','){out.push(',');i++;continue;}
    if(text.startsWith('tuplet',i)&&!/[A-Za-z0-9_]/.test(text[i+6]||'')){const hm=text.slice(i).match(/^tuplet\s+(\d+)\s*:\s*(\d+)\s*\{/);if(hm){const open=i+hm[0].lastIndexOf('{'),end=matching(text,open,'{','}');out.push({kind:'tuplet',n:+hm[1],m:+hm[2],body:text.slice(open+1,end)});i=end+1;continue;}}
    if(text.startsWith('articulation',i)&&!/[A-Za-z0-9_]/.test(text[i+12]||'')){const hm=text.slice(i).match(/^articulation\s+([A-Za-z_]\w*)\s*\{/);if(hm){const open=i+hm[0].lastIndexOf('{'),end=matching(text,open,'{','}');out.push({kind:'articulation',name:hm[1],body:text.slice(open+1,end)});i=end+1;continue;}}
    if(text.startsWith('fragment',i)&&!/[A-Za-z0-9_]/.test(text[i+8]||'')){const hm=text.slice(i).match(/^fragment\s*\{/);if(hm){const open=i+hm[0].lastIndexOf('{'),end=matching(text,open,'{','}');let j=end+1;while(j<text.length&&/\s/.test(text[j]))j++;const rm=text.slice(j).match(/^\*\s*(\d+)/);out.push({kind:'fragment',body:text.slice(open+1,end),count:rm?+rm[1]:1});i=rm?j+rm[0].length:end+1;continue;}}
    if(text.startsWith('control',i)&&(i===0||/[\s,]/.test(text[i-1]))){const hm=text.slice(i).match(CONTROL);if(hm){out.push({kind:'control',path:hm[1],value:hm[2]});i+=hm[0].length;continue;}}
    if(text[i]==='('){const end=matching(text,i,'(',')');if(end>i){let j=end+1;while(j<text.length&&/\s/.test(text[j]))j++;const rm=text.slice(j).match(/^\*\s*(\d+)/);if(rm){out.push({kind:'repeat',body:text.slice(i+1,end),count:+rm[1]});i=j+rm[0].length;continue;}}}
    // A chord is one token, together with a duration and a velocity in front of it.
    let j=i;while(j<text.length&&!/[\s,{}]/.test(text[j])){const end=text[j]==='['?matching(text,j,'[',']'):-1;j=end>j?end+1:j+1;}let token=text.slice(i,j);i=j;ws();if(i<text.length&&text[i]==='{'){const end=matching(text,i,'{','}');out.push({kind:'event',token,attrs:propsOf(text.slice(i+1,end))});i=end+1;}else out.push(token);
  }
  return out;
}
function durationSpec(raw,barLen){const m=String(raw).match(/^@(bar|\d+)(d?)(t?)/);if(!m)return null;if(m[1]==='bar'&&(m[2]||m[3]))return {beats:barLen,len:m[0].length,error:'@bar does not accept dotted/triplet modifiers'};let beats=m[1]==='bar'?barLen:4/+m[1];if(m[2])beats*=1.5;if(m[3])beats*=2/3;return {beats,len:m[0].length};}
function velocitySpec(raw,dyn){const m=String(raw).match(/^!([A-Za-z_]\w*|\d*\.?\d+)/);if(!m)return null;return {value:m[1] in dyn?dyn[m[1]]:clamp(+m[1],0,1),len:m[0].length};}
function cloneCursor(st){return {dur:st.dur,vel:st.vel,lastPitch:st.lastPitch,lastGroup:st.lastGroup?[...st.lastGroup]:null,articulation:st.articulation};}
function parseCoreStream(text,opt,state=null,scale=1){
  const barLen=barBeats(opt.meter),dyn=opt.dynamics;let st=state||{time:opt.offset||0,barStart:opt.offset||0,dur:.5,vel:.8,lastPitch:null,lastGroup:null,lastSound:null,articulation:null};const events=[],diagnostics=[];
  const run=(tokens,localScale)=>{for(let item of tokens){
    if(item===','){const used=st.time-st.barStart;if(used>barLen+1e-6)diagnostics.push({kind:'error',message:`Track ${opt.track}: bar exceeds ${opt.meter[0]}/${opt.meter[1]} by ${(used-barLen).toFixed(3)} beat(s)`});st.time=Math.max(st.time,st.barStart+barLen);st.barStart+=barLen;continue;}
    if(typeof item==='object'&&item.kind==='control'){events.push(...controlEvent(item.path,item.value,st.time,opt.track,diagnostics));continue;}
    if(typeof item==='object'&&item.kind==='fragment'){const outer=st;for(let n=0;n<(item.count||1);n++){const start=outer.time;st={time:start,barStart:outer.barStart,dur:.5,vel:.8,lastPitch:null,lastGroup:null,lastSound:null,articulation:null};run(coreScan(item.body),localScale);const end=st.time;st=outer;st.time=end;}continue;}
    if(typeof item==='object'&&item.kind==='repeat'){const snap=cloneCursor(st);for(let n=0;n<item.count;n++){if(n>0){const t=st.time,b=st.barStart;Object.assign(st,cloneCursor(snap));st.time=t;st.barStart=b;}run(coreScan(item.body),localScale);}continue;}
    if(typeof item==='object'&&item.kind==='tuplet'){run(coreScan(item.body),localScale*(item.m/item.n));continue;}
    if(typeof item==='object'&&item.kind==='articulation'){const old=st.articulation;st.articulation=item.name;run(coreScan(item.body),localScale);st.articulation=old;continue;}
    let attrs=null,raw=typeof item==='object'?item.token:item;if(typeof item==='object')attrs=item.attrs;
    if(!raw)continue;
    let ds=durationSpec(raw,barLen);if(ds&&raw.endsWith(':')){st.dur=ds.beats*localScale;continue;}
    let vs=velocitySpec(raw,dyn);if(vs&&raw.endsWith(':')){st.vel=vs.value;continue;}
    let d=st.dur,v=st.vel,pos=0;ds=durationSpec(raw,barLen);if(ds){d=ds.beats*localScale;pos+=ds.len;}vs=velocitySpec(raw.slice(pos),dyn);if(vs){v=vs.value;pos+=vs.len;}raw=raw.slice(pos);if(!raw)continue;
    if(raw==='_'){st.time+=d;continue;}
    if(raw==='~'){if(!st.lastSound){diagnostics.push({kind:'error',message:`Track ${opt.track}: sustain '~' without sounding event`});st.time+=d;continue;}st.lastSound.duration+=d;st.time+=d;continue;}
    let pitches=[];
    if(raw==='.'){if(!st.lastGroup){diagnostics.push({kind:'error',message:`Track ${opt.track}: retrigger '.' without Note Group`});st.time+=d;continue;}pitches=[...st.lastGroup];}
    else if(raw==='+'||raw==='-'||/^[+-]\d+$/.test(raw)){if(st.lastPitch==null){diagnostics.push({kind:'error',message:`Track ${opt.track}: relative pitch without cursor`});st.time+=d;continue;}st.lastPitch+=raw==='+'?1:raw==='-'?-1:+raw;pitches=[st.lastPitch];}
    else if(raw.startsWith('[')&&raw.endsWith(']')){const parts=raw.slice(1,-1).trim().split(/\s+/).filter(Boolean);if(!parts.length){st.time+=d;continue;}const root=midiFromNote(parts[0]);if(root==null){diagnostics.push({kind:'error',message:`Track ${opt.track}: chord root must be absolute pitch`});st.time+=d;continue;}pitches=[root];for(const x of parts.slice(1)){const a=midiFromNote(x);if(a!=null)pitches.push(a);else if(/^[+-]\d+$/.test(x))pitches.push(root+(+x));else diagnostics.push({kind:'error',message:`Track ${opt.track}: bad chord tone ${x}`});}st.lastPitch=root;}
    else {const a=midiFromNote(raw);if(a==null){diagnostics.push({kind:'warning',message:`Track ${opt.track}: unsupported note token "${raw}"`});continue;}st.lastPitch=a;pitches=[a];}
    st.lastGroup=[...pitches];const gate=attrs?.gate?.value??1;const ev={type:'note',time:st.time,duration:d*Math.max(0,Math.min(2,gate)),pitches,velocity:v,track:opt.track,voice:opt.voice||'main'};if(st.articulation)ev.articulation=st.articulation;if(attrs){if(attrs.articulation)ev.articulation=attrs.articulation.value;if(attrs.expression)ev.expression=attrs.expression.value;if(attrs.pressure)ev.pressure=attrs.pressure.value;ev.attributes=attrs;}events.push(ev);st.lastSound=ev;st.time+=d;
  }};
  run(coreScan(text),scale);return {events,length:st.time-(opt.offset||0),state:st,diagnostics};
}
function compileNotesBlock(body,opt){const voices=H.findBlocks(body,'voice'),events=[],diagnostics=[];let length=0;if(voices.length){for(const vb of voices){const r=parseCoreStream(vb.body,{...opt,voice:vb.name});events.push(...r.events);diagnostics.push(...r.diagnostics);length=Math.max(length,r.length);}const rem=removeRanges(body,voices);const r=parseCoreStream(rem,{...opt,voice:'main'});events.push(...r.events);diagnostics.push(...r.diagnostics);length=Math.max(length,r.length);}else{const r=parseCoreStream(body,opt);events.push(...r.events);diagnostics.push(...r.diagnostics);length=r.length;}return {events,length,diagnostics};}
function recompileExplicitNotes(trackBlock,track,sections,meter,dynamics,diagnostics){const sectionBlocks=[];const rebuilt=[];let len=0;for(const [sn,sec] of sections){const sb=blockByName(trackBlock.body,sn);if(!sb)continue;sectionBlocks.push(sb);for(const nb of H.findBlocks(sb.body,'notes')){const r=compileNotesBlock(nb.body,{track:track.name,offset:sec.startBeat,meter,dynamics});rebuilt.push(...r.events);diagnostics.push(...r.diagnostics);len=Math.max(len,sec.startBeat+r.length);}}
  const rem=removeRanges(trackBlock.body,sectionBlocks);for(const nb of H.findBlocks(rem,'notes')){const r=compileNotesBlock(nb.body,{track:track.name,offset:0,meter,dynamics});rebuilt.push(...r.events);diagnostics.push(...r.diagnostics);len=Math.max(len,r.length);}if(rebuilt.length||H.findBlocks(trackBlock.body,'notes').length){
    // Replace the legacy first-pass explicit-note result completely.  Keeping the
    // old track.length here made multi-voice top-level notes inherit a stale
    // parser length (typically + one bar), which in turn extended playback.
    const preserved=(track.events||[]).filter(e=>e.type!=='note'||e.voice==='guitar'||e.voice==='guitar-tab'||String(e.voice||'').startsWith('generated')||e.voice==='follow');
    track.events=preserved;
    track.events.push(...rebuilt);
    const preservedEnd=preserved.reduce((m,e)=>Math.max(m,(e.time||0)+(e.duration||0)),0);
    track.length=Math.max(len,preservedEnd);
  }}

function parsePatternDefs(src){const out=new Map();const re=/\bpattern\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([A-Za-z_]\w*(?:<[^>]+>)?))?\s*\{/g;let m;while((m=re.exec(src))){const open=src.indexOf("{",m.index);let d=1,i=open+1;for(;i<src.length&&d;i++){if(src[i]==="{")d++;else if(src[i]==="}")d--;}const params=parseArgList(m[2]).map(p=>{const mm=p.match(/^([A-Za-z_]\w*)\s*:\s*([^=]+?)(?:\s*=\s*(.+))?$/);return mm?{name:mm[1],type:mm[2].trim(),default:mm[3]?.trim()??null}:null;}).filter(Boolean);const body=src.slice(open+1,i-1);let returnType=m[3]||null;if(!returnType){if(H.findBlocks(body,"notes").length)returnType="NotesFragment";else if(H.findBlocks(body,"drums").length)returnType="DrumFragment";}out.set(m[1],{name:m[1],params,returnType,body});re.lastIndex=i;}return out;}
function parseFnDefs(src){const out=new Map();const re=/\bfn\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*->\s*([A-Za-z_][\w<>]*)\s*\{/g;let m;while((m=re.exec(src))){const open=src.indexOf("{",m.index);let d=1,i=open+1;for(;i<src.length&&d;i++){if(src[i]==="{")d++;else if(src[i]==="}")d--;}out.set(m[1],{name:m[1],params:parseArgList(m[2]),returnType:m[3],body:src.slice(open+1,i-1).trim()});re.lastIndex=i;}return out;}
function parseMacroDefs(src){const out=[];const re=/\bmacro\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([^\{]+))?\s*\{/g;let m;while((m=re.exec(src))){const open=src.indexOf("{",m.index);let d=1,i=open+1;for(;i<src.length&&d;i++){if(src[i]==="{")d++;else if(src[i]==="}")d--;}out.push({name:m[1],signature:m[2],returns:(m[3]||"").trim(),body:src.slice(open+1,i-1)});re.lastIndex=i;}return out;}
function evalFn(fnName,t,defs){const fn=defs.get(fnName);if(!fn)return null;let expr=fn.body.trim();const ret=expr.match(/(?:return\s+)?([^;\n]+)$/)?.[1]||expr;function val(x){x=x.trim();const uv=unitValue(x);if(uv.type!=="String")return uv.value;if(x==="t")return t;let m=x.match(/^ease_in\((.+)\)$/);if(m){const z=val(m[1]);return z*z;}m=x.match(/^ease_out\((.+)\)$/);if(m){const z=val(m[1]);return 1-(1-z)*(1-z);}m=x.match(/^lerp\((.+),(.+),(.+)\)$/);if(m){const a=val(m[1]),b=val(m[2]),u=val(m[3]);return a+(b-a)*u;}return +x;}return val(ret);}

function compilePatternCall(def,argsText,repeat,trackName,offset,meter,dynamics){const args=parseArgList(argsText);const vals={};def.params.forEach((p,i)=>vals[p.name]=args[i]??p.default??"");let body=def.body;for(const [k,v] of Object.entries(vals))body=body.replace(new RegExp("\\b"+k+"\\b","g"),v);const notes=H.findBlocks(body,"notes")[0],drums=H.findBlocks(body,"drums")[0];if(!notes&&!drums)return {events:[],length:0,diagnostics:[{kind:"error",message:`Pattern ${def.name}: must produce one finite fragment`} ]};let all=[],len=0,diagnostics=[];for(let r=0;r<(repeat||1);r++){let rr;if(notes)rr=compileNotesBlock(notes.body,{track:trackName,offset:offset+len,meter,dynamics});else{const dr=parseDrumBody(drums.body,trackName,offset+len,120);rr={events:dr.events,length:dr.length,diagnostics:[]};}for(const e of rr.events){e.generatedBy=`pattern ${def.name}`;e.provenance={...(e.provenance||{}),kind:"pattern",name:def.name,args:[...args],iteration:r};}all.push(...rr.events);diagnostics.push(...(rr.diagnostics||[]));len+=rr.length;}return {events:all,length:len,diagnostics};}
function patternCallsIn(body,patterns,trackName,offset,meter,dynamics){const events=[];let length=0;const diagnostics=[];for(const [pn,pd] of patterns){const re=new RegExp("\\b"+pn+"\\s*\\(([^)]*)\\)\\s*(?:\\*\\s*(\\d+))?","g");let m;while((m=re.exec(body))){const r=compilePatternCall(pd,m[1],m[2]?+m[2]:1,trackName,offset+length,meter,dynamics);events.push(...r.events);diagnostics.push(...r.diagnostics);length+=r.length;}}return {events,length,diagnostics};}
function sectionCalls(body,patterns,trackName,sections,meter,dynamics){const events=[];let length=0,diagnostics=[];const sectionRanges=[];for(const [name,sec] of sections){const sb=blockByName(body,name);if(!sb)continue;sectionRanges.push(sb);const r=patternCallsIn(sb.body,patterns,trackName,sec.startBeat,meter,dynamics);events.push(...r.events);diagnostics.push(...r.diagnostics);length=Math.max(length,sec.startBeat+r.length);}const rem=removeRanges(body,sectionRanges);const top=patternCallsIn(rem,patterns,trackName,0,meter,dynamics);events.push(...top.events);diagnostics.push(...top.diagnostics);length=Math.max(length,top.length);return {events,length,diagnostics};}

function parseSectionHarmony(src,key,meter,sections,diagnostics){const harmonies=[];for(const hb of H.findBlocks(src,"chords")){const all=[];const secBlocks=[];for(const [sn,sec] of sections){const sb=blockByName(hb.body,sn);if(!sb)continue;secBlocks.push(sb);const ph=H.parseHarmony({name:hb.name,body:sb.body},key,meter,diagnostics);for(const e of ph.events){const shifted={...e,time:e.time+sec.startBeat,index:all.length};if(shifted.time+shifted.duration>sec.endBeat+1e-6)diagnostics.push({kind:"error",message:`Harmony ${hb.name}/${sn}: exceeds section length`});all.push(shifted);}}const rem=removeRanges(hb.body,secBlocks);const top=H.parseHarmony({name:hb.name,body:rem},key,meter,diagnostics);for(const e of top.events)all.push({...e,index:all.length});all.sort((a,b)=>a.time-b.time);harmonies.push({name:hb.name,type:"harmony",events:all,length:all.reduce((m,e)=>Math.max(m,e.time+e.duration),0),key});}return harmonies;}

function seeded(seed){let s=(seed|0)||1;return ()=>((s=(s*1664525+1013904223)|0)>>>0)/4294967296;}
function parseDrumBody(body,trackName,offset,tempo){let step=.25;const dm=body.match(/@(\d+)(d|t)?:/);if(dm){let b=4/+dm[1];if(dm[2]==="d")b*=1.5;if(dm[2]==="t")b*=2/3;step=b;}const events=[];let max=0,m;const re=/([A-Za-z][\w.]*)\s+"([^"]+)"/g;while((m=re.exec(body))){const lane=m[1],p=m[2].replace(/\s/g,"");max=Math.max(max,p.length);[...p].forEach((ch,i)=>{if(ch===".")return;const vel={x:.72,X:1,g:.36,o:.82,c:.70,r:.66,f:.9}[ch]??.7;events.push({type:"drum",drum:lane,symbol:ch,time:offset+i*step,duration:Math.min(.12,step*.8),velocity:vel,track:trackName});});}const hb=H.findBlocks(body,"humanize")[0];if(hb){const timing=timeToSeconds(scalar(hb.body,"timing","0ms"))||0,amount=Number(scalar(hb.body,"velocity","0"))||0,seed=Number(scalar(hb.body,"seed","0"))||0;if((timing||amount)&&!seed)throw new Error(`Track ${trackName}: humanize requires seed`);const rnd=seeded(seed);for(const e of events){e.time=Math.max(offset,e.time+((rnd()*2-1)*timing)/(60/tempo));e.velocity=clamp(e.velocity+(rnd()*2-1)*amount,0,1);e.provenance={kind:"humanize",seed};}}return {events,length:max*step};}
function sectionDrums(trackBlock,track,sections,tempo){const db=H.findBlocks(trackBlock.body,"drums")[0];if(!db)return null;const secEvents=[];let found=false,len=0;for(const [sn,sec] of sections){const sb=blockByName(db.body,sn);if(!sb)continue;found=true;const r=parseDrumBody(sb.body,track.name,sec.startBeat,tempo);secEvents.push(...r.events);len=Math.max(len,sec.startBeat+r.length);}if(!found)return null;
  // A humanize block at drums scope applies to all section-generated events.
  const hb=H.findBlocks(db.body,"humanize")[0];if(hb){const timing=timeToSeconds(scalar(hb.body,"timing","0ms"))||0,amount=Number(scalar(hb.body,"velocity","0"))||0,seed=Number(scalar(hb.body,"seed","0"))||0;if((timing||amount)&&!seed)throw new Error(`Track ${track.name}: humanize requires seed`);const rnd=seeded(seed);for(const e of secEvents){e.time=Math.max(0,e.time+((rnd()*2-1)*timing)/(60/tempo));e.velocity=clamp(e.velocity+(rnd()*2-1)*amount,0,1);e.provenance={...(e.provenance||{}),kind:"humanize",seed};}}
  return {events:secEvents,length:len};}


const SPECIAL_INSTRUMENTS=['bass','violin','harp','accordion','organ','steel','sax','vocal','piano'];
function stripScalarLines(body,keys){let s=body;for(const k of keys)s=s.replace(new RegExp('^\\s*'+k+'\\s*:\\s*[^\\n\\r]+$','gm'),'');return s;}
function annotate(events,data){for(const e of events)Object.assign(e,data);return events;}
function compileSpecialInstrument(trackBlock,track,meter,dynamics,diagnostics){
  const found=[];
  for(const kind of SPECIAL_INSTRUMENTS){for(const b of H.findBlocks(trackBlock.body,kind))found.push({kind,block:b});}
  if(!found.length)return;
  const specialRanges=found.map(x=>x.block);const outside=removeRanges(trackBlock.body,specialRanges);if(!H.findBlocks(outside,'notes').length){track.events=(track.events||[]).filter(e=>e.type!=='note'||e.voice!=='main');}
  // Prefer the first explicit performance block as the track's semantic instrument.
  track.instrument=found[0].kind==='sax'?'sax':found[0].kind;
  track.performance=track.performance||[];
  for(const {kind,block:b} of found){
    const desc={kind,props:propsOf(b.body),events:[]};
    if(kind==='piano'){
      const voices=H.findBlocks(b.body,'voice');
      for(const vb of voices){const r=parseCoreStream(vb.body,{track:track.name,voice:vb.name,offset:0,meter,dynamics});annotate(r.events,{performanceKind:'piano',pedal:scalar(b.body,'pedal','auto')});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);}
    } else if(kind==='vocal'){
      for(const ph of H.findBlocks(b.body,'phrase')){const nb=H.findBlocks(ph.body,'notes')[0];if(!nb)continue;const r=parseCoreStream(nb.body,{track:track.name,voice:'vocal',offset:0,meter,dynamics});annotate(r.events,{performanceKind:'vocal',lyric:String(ph.name||'').replace(/^['"]|['"]$/g,''),pronunciation:scalar(ph.body,'pronunciation','auto'),breath:scalar(ph.body,'breath','auto'),vibrato:scalar(ph.body,'vibrato','natural')});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);}
    } else if(kind==='organ'){
      for(const man of H.findBlocks(b.body,'manual')){const nb=H.findBlocks(man.body,'notes')[0];if(!nb)continue;const r=parseCoreStream(nb.body,{track:track.name,voice:`organ:${man.name}`,offset:0,meter,dynamics});annotate(r.events,{performanceKind:'organ',manual:man.name,stops:scalar(man.body,'stops','[]')});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);}
      const ped=H.findBlocks(b.body,'pedal')[0];if(ped){const r=parseCoreStream(ped.body,{track:track.name,voice:'organ:pedal',offset:0,meter,dynamics});annotate(r.events,{performanceKind:'organ',manual:'pedal'});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);}
    } else if(kind==='accordion'){
      const right=H.findBlocks(b.body,'right')[0];if(right){const r=parseCoreStream(right.body,{track:track.name,voice:'accordion:right',offset:0,meter,dynamics});annotate(r.events,{performanceKind:'accordion',hand:'right',bellows:scalar(b.body,'bellows','auto')});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);}const left=H.findBlocks(b.body,'left')[0];if(left)desc.leftHand=left.body.trim();
    } else if(kind==='harp'){
      for(const gl of H.findBlocks(b.body,'gliss')){const from=midiFromNote(String(scalar(gl.body,'from','c3')).trim()),to=midiFromNote(String(scalar(gl.body,'to','c6')).trim());const dr=String(scalar(gl.body,'duration','@2')).trim();const dm=dr.match(/^@(\d+)/),duration=dm?4/+dm[1]:2;if(from!=null&&to!=null){const count=Math.max(2,Math.abs(to-from)+1),step=duration/count,dir=to>=from?1:-1;for(let n=0,p=from;dir>0?p<=to:p>=to;p+=dir,n++)desc.events.push({type:'note',time:n*step,duration:step*.8,pitches:[p],velocity:.58,track:track.name,voice:'harp-gliss',performanceKind:'harp',articulation:'gliss'});}}
      desc.pedals=scalar(b.body,'pedals','auto');
    } else if(kind==='steel'){
      desc.tuning=scalar(b.body,'tuning','E9');desc.position=scalar(b.body,'position','auto');desc.strings=scalar(b.body,'strings','[]');desc.performanceControls=[...b.body.matchAll(/pedal\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]+)/g)].map(m=>({pedal:m[1],state:m[2]}));
    } else {
      const nested=[...H.findBlocks(b.body,'slur')];let clean=removeRanges(b.body,nested);clean=stripScalarLines(clean,['style','fingering','bow','breath','tonguing']);const r=parseCoreStream(clean,{track:track.name,voice:kind,offset:0,meter,dynamics});annotate(r.events,{performanceKind:kind,style:scalar(b.body,'style',null),fingering:scalar(b.body,'fingering',null),bow:scalar(b.body,'bow',null),breath:scalar(b.body,'breath',null),tonguing:scalar(b.body,'tonguing',null)});desc.events.push(...r.events);diagnostics.push(...r.diagnostics);for(const sl of nested){const rr=parseCoreStream(sl.body,{track:track.name,voice:kind,offset:r.length,meter,dynamics});annotate(rr.events,{performanceKind:kind,articulation:'slur'});desc.events.push(...rr.events);diagnostics.push(...rr.diagnostics);}
    }
    if(desc.events.length){track.events.push(...desc.events);track.length=Math.max(track.length||0,...desc.events.map(e=>e.time+(e.duration||0)));}
    track.performance.push(desc);
  }
}

function parseClipBlocks(trackBody,trackName,sections,meter,assets){const clips=[];for(const cb of H.findBlocks(trackBody,"clip")){const fileRaw=scalar(cb.body,"file",null);let file=fileRaw;if(fileRaw){let m=String(fileRaw).match(/^asset\(["']([^"']+)["']\)$/);if(m)file=m[1];else{m=String(fileRaw).match(/^asset\(([A-Za-z_]\w*)\)$/);if(m)file=assets[m[1]]||m[1];else file=String(fileRaw).replace(/^['"]|['"]$/g,"");}}const at=resolvePosition(scalar(cb.body,"at","0"),sections,meter)??0;const lenRaw=scalar(cb.body,"length",null);const length=lenRaw?resolvePosition(lenRaw,new Map(),meter):null;clips.push({name:cb.name,track:trackName,file,at,length,source:{start:timeToSeconds(scalar((H.findBlocks(cb.body,"source")[0]||{}).body||"","start","0s"))||0,end:timeToSeconds(scalar((H.findBlocks(cb.body,"source")[0]||{}).body||"","end","0s"))||null},gain:dbToGain(scalar(cb.body,"gain","0db"))||1,fadeIn:timeToSeconds(scalar(cb.body,"fade_in","0ms"))||0,fadeOut:timeToSeconds(scalar(cb.body,"fade_out","0ms"))||0,reverse:/\breverse\s*:\s*true/.test(cb.body),warp:(H.findBlocks(cb.body,"warp")[0]?.body)||null});}return clips;}

function effectDescriptor(name,body,imports){const props=propsOf(ownText(body));const imported=imports.find(i=>(i.kind==="component"||i.kind==="plugin")&&i.name===name);let kind="primitive",impl="native";if(name==="Sidechain"||name==="StereoDelay"){kind="component";impl="wasm";}else if(name==="ChannelStrip"||name==="Reverb"||name==="Limiter"){kind="plugin";impl="wasm";}else if(imported){kind=imported.kind;impl=imported.path.endsWith(".wasm")?"wasm":"external";}return {name,kind,impl,module:imported?.path||null,props,children:findNamedBlocks(body).map(b=>effectDescriptor(b.name,b.body,imports))};}
function parseEffects(body,imports){const eb=H.findBlocks(body,"effects")[0];if(!eb)return [];const scalars=[];for(const b of findNamedBlocks(eb.body)){if(["detector","feedback_filter"].includes(b.name))continue;scalars.push(effectDescriptor(b.name,b.body,imports));}return scalars;}
function parseInstrument(body,imports){const ib=H.findBlocks(body,"instrument")[0];if(!ib)return null;const n=findNamedBlocks(ib.body)[0];return n?pluginDescriptor(n,imports):null;}
function pluginDescriptor(n,imports){const imp=imports.find(i=>i.kind==="plugin"&&i.name===n.name);return {name:n.name,kind:imp?"wasm-plugin":"builtin",module:imp?.path||null,params:propsOf(n.body)};}
function parseStereo(body){const sb=H.findBlocks(body,"stereo")[0];return sb?{balance:Number(scalar(sb.body,"balance","0"))||0,width:Math.max(0,Number(scalar(sb.body,"width","1")))}:null;}

function parseBuses(src,imports){return H.findBlocks(src,"bus").map(b=>({name:b.name,effects:findNamedBlocks(b.body).map(n=>effectDescriptor(n.name,n.body,imports)),gain:dbToGain(scalar(b.body,"gain","0db"))||1,stereo:parseStereo(b.body)}));}
/** Instruments that several tracks can play: `instrument Name { ... }` outside the tracks. */
function parseSharedInstruments(src,imports,taken,diagnostics){
  const out=[],error=message=>diagnostics.push({kind:"error",message});
  const outside=removeRanges(src,H.findBlocks(src,"track"));
  for(const b of H.findBlocks(outside,"instrument")){
    if(!b.name){error("An instrument outside a track needs a name");continue;}
    if(taken.has(b.name))error(`Instrument ${b.name}: the name is already in use`);
    taken.add(b.name);
    const own=ownText(b.body),blocks=findNamedBlocks(b.body).filter(x=>x.name!=="effects"&&x.name!=="stereo");
    if(blocks.length!==1)error(`Instrument ${b.name}: needs exactly one plugin (got ${blocks.length})`);
    for(const m of own.matchAll(/([A-Za-z_]\w*)\s*:/g))if(!["gain","pan","same_key"].includes(m[1]))error(`Instrument ${b.name}: unknown field ${m[1]}`);
    const plugin=blocks[0]?pluginDescriptor(blocks[0],imports):null,gain=dbToGain(ownField(own,"gain","0db")),pan=Number(ownField(own,"pan","0"));
    if(!Number.isFinite(gain))error(`Instrument ${b.name}: bad gain`);
    if(!(pan>=-1&&pan<=1))error(`Instrument ${b.name}: pan must be -1..1`);
    let sameKey=ownField(own,"same_key",null);
    if(sameKey!==null&&sameKey!=="merge"&&sameKey!=="independent")error(`Instrument ${b.name}: same_key must be merge or independent`);
    // The plugin's descriptor is not at hand here, so pianos are known by the name of the preset or the plugin.
    sameKey??=/piano|grand|(^|_)ep(_|$)/i.test(String(plugin?.params.preset?.value??plugin?.name??""))?"merge":"independent";
    out.push({name:b.name,instrumentDescriptor:plugin,gain,pan,stereo:parseStereo(b.body),effects:parseEffects(b.body,imports),sameKey,timelineAutomation:[],modulations:[]});
  }
  return out;
}
/** Connects a track that says `instrument -> Name`. Such a track has events and pedals, but no sound of its own. */
function pointToInstrument(track,body,instruments,diagnostics){
  const error=message=>diagnostics.push({kind:"error",message:`Track ${track.name}: ${message}`});
  if(H.findBlocks(body,"instrument").some(b=>b.name))error("a named instrument is declared outside the tracks");
  const own=ownText(body),refs=[...own.matchAll(/\binstrument\s*->\s*([A-Za-z_]\w*)?/g)];
  if(!refs.length)return;
  const instrument=instruments.find(i=>i.name===refs[0][1]);
  if(!refs[0][1])error("instrument -> needs only the name of an instrument");
  else if(!instrument)error(`unknown instrument ${refs[0][1]}`);
  if(refs.length>1||track.instrumentDescriptor||ownField(own,"instrument"))error("only one instrument is allowed");
  const where=`belongs to the instrument, not to a track that points to one`;
  for(const key of ["gain","pan"])if(ownField(own,key)!==null)error(`${key} ${where}`);
  for(const key of ["effects","stereo"])if(blockByName(body,key))error(`${key} ${where}`);
  if(track.audioClips.length)error("a track that points to an instrument cannot hold audio clips");
  track.sharedInstrument=refs[0][1]??null;
  track.instrumentDescriptor=null;track.instrument=instrument?.instrumentDescriptor?.name??track.instrument;
  track.gain=1;track.pan=0;track.stereo=null;track.effects=[];
}
/** What acts on the sound cannot go through a track that only sends events. */
function checkPointingTracks(ir,routing,sidechains,renders,diagnostics){
  const error=message=>diagnostics.push({kind:"error",message}),names=new Set(ir.tracks.filter(t=>t.sharedInstrument!==undefined).map(t=>t.name));
  for(const t of ir.tracks.filter(t=>names.has(t.name))){
    const bad=new Set();
    for(const c of t.controls||[])if(c.type==="automation"&&!PEDALS.includes(c.target))bad.add(c.target);else if(c.type==="cc"&&!PEDAL_CCS.includes(c.cc))bad.add(`CC ${c.cc}`);
    for(const a of [...(t.timelineAutomation||[]),...(t.modulations||[]).map(m=>({target:m.target.split(".").slice(1).join(".")}))])bad.add(a.target);
    for(const target of bad)error(`Track ${t.name}: ${target} acts on the whole instrument; write ${t.sharedInstrument??"Instrument"}.${target}`);
  }
  for(const e of routing)for(const end of [e.from,e.to])if(names.has(end))error(`Routing ${e.from} -> ${e.to}: ${end} points to an instrument and has no sound of its own`);
  for(const e of routing)if(ir.instruments.some(i=>i.name===e.to))error(`Routing ${e.from} -> ${e.to}: an instrument takes no sound`);
  for(const s of sidechains)if(names.has(s.from))error(`Sidechain of ${s.to}: ${s.from} points to an instrument and has no sound of its own`);
  for(const r of renders)for(const t of r.tracks)if(names.has(t))error(`Render ${r.name}: ${t} points to an instrument and has no sound of its own`);
}
function parseRouting(src){
  const rb=H.findBlocks(src,"routing")[0],edges=[];
  if(!rb)return edges;
  const re=/([A-Za-z_][\w.]*)\s*->\s*([A-Za-z_][\w.]*)(?:\s*\{([\s\S]*?)\})?/g;
  let m;
  while((m=re.exec(rb.body))){
    const body=m[3]||"";
    const gm=body.match(/\bgain\s*:\s*([^\s}]+)/);
    const mm=body.match(/\bmode\s*:\s*([^\s}]+)/);
    const gainValue=gm?unitValue(gm[1]).value:1;
    const gain=Number(gainValue);
    const mode=mm?String(unitValue(mm[1]).value):"direct";
    edges.push({from:m[1],to:m[2],gain:Number.isFinite(gain)?gain:1,mode,kind:mm?"send":"audio"});
  }
  return edges;
}
function parseMaster(src,imports){const mb=H.findBlocks(src,"master")[0];return mb?{name:"Master",effects:parseEffects(mb.body,imports),gain:dbToGain(scalar(mb.body,"gain","0db"))||1,stereo:parseStereo(mb.body)}:{name:"Master",effects:[],gain:1,stereo:null};}
function parseRenders(src){return H.findBlocks(src,"render").map(b=>({name:b.name,props:propsOf(b.body),tracks:(scalar(b.body,"tracks","")||"").replace(/[\[\]]/g,"").split(",").map(x=>x.trim()).filter(Boolean)}));}
function parseMidiExports(src){const out=[];const re=/\bexport\s+midi\s*\{([\s\S]*?)\}/g;let m;while((m=re.exec(src)))out.push({format:"midi",tracks:(scalar(m[1],"tracks","")||"").replace(/[\[\]]/g,"").split(",").map(x=>x.trim()).filter(Boolean)});return out;}

/** Values in decibels arrive as factors, so the point says that it was one. */
function automationPoint(beat,{type,value}){return type==="Db"?{beat,value,type}:{beat,value};}
function parseAutomations(src,sections,meter,fnDefs){const out=[];const re=/\bautomation\s+([A-Za-z_][\w.]*)\s*\{/g;let m;while((m=re.exec(src))){const open=src.indexOf("{",m.index);let d=1,i=open+1;for(;i<src.length&&d;i++){if(src[i]==="{")d++;else if(src[i]==="}")d--;}const body=src.slice(open+1,i-1),target=m[1];const rangeName=scalar(body,"range",null);const sec=rangeName?sections.get(String(rangeName).trim()):null;const points=[];const value=scalar(body,"value",null);if(value&&sec){const call=String(value).match(/^([A-Za-z_]\w*)\(t\)$/);for(let n=0;n<=32;n++){const t=n/32;const v=call?{value:evalFn(call[1],t,fnDefs)}:unitValue(value);points.push(automationPoint(sec.startBeat+(sec.endBeat-sec.startBeat)*t,v));}}let sm;const sre=/([A-Za-z_][\w.]*)\s*:\s*([^\n\r{}]+)/g;while((sm=sre.exec(body))){if(sm[1]==="range"||sm[1]==="value")continue;const s=sections.get(sm[1]);if(s)points.push(automationPoint(s.startBeat,unitValue(sm[2])));}out.push({target,range:rangeName,points});re.lastIndex=i;}return out;}
function parseModulations(src){const out=[];const re=/\bmodulation\s+([A-Za-z_][\w.]*)\s*\{/g;let m;while((m=re.exec(src))){const open=src.indexOf("{",m.index);let d=1,i=open+1;for(;i<src.length&&d;i++){if(src[i]==="{")d++;else if(src[i]==="}")d--;}const body=src.slice(open+1,i-1),lb=H.findBlocks(body,"lfo")[0];if(lb)out.push({target:m[1],source:{type:"lfo",shape:String(scalar(lb.body,"shape","sine")).trim(),rate:String(scalar(lb.body,"rate","1/4")).trim(),amount:unitValue(scalar(lb.body,"amount","0"))}});re.lastIndex=i;}return out;}


function performanceFamily(track,ev){
  const k=String(ev.performanceKind||track.instrument||track.name||'synth').toLowerCase();
  if(/sax|flute|brass|wind|breath/.test(k))return 'wind';
  if(/string|bow|violin|cello/.test(k))return 'strings';
  if(/guitar|harp|pluck/.test(k))return 'pluck';
  if(/piano|epiano|keys|hammer/.test(k))return 'keys';
  if(/bass/.test(k))return 'bass';
  if(/organ/.test(k))return 'organ';
  if(/vocal|choir|voice/.test(k))return 'vocal';
  return 'synth';
}
function performancePoint(list,id,offset,value){
  const n=Number(value);if(!Number.isFinite(n))return;
  const limits=id===1?[-48,48]:(id===5?[-1,1]:[0,1]);
  list.push({id,offset:Math.max(0,Number(offset)||0),value:clamp(n,limits[0],limits[1])});
}
function compilePerformanceTrack(track){
  let notes=0;const families=new Set();
  for(const ev of track.events||[]){
    if(ev.type!=='note')continue;
    notes++;const family=performanceFamily(track,ev);families.add(family);
    const d=Math.max(.03,Number(ev.duration)||.25),art=String(ev.articulation||'').toLowerCase();
    if(/staccato|spiccato/.test(art))ev.duration=d*.58;
    else if(/marcato/.test(art)){ev.duration=d*.82;ev.velocity=clamp((Number(ev.velocity)||.8)*1.08,0,1);}
    else if(/accent/.test(art))ev.velocity=clamp((Number(ev.velocity)||.8)*1.08,0,1);
    else if(/tenuto/.test(art))ev.duration=d*.96;
    else if(/legato|slur/.test(art))ev.duration=d*1.035;
    else if(/palm|mute/.test(art))ev.duration=d*.66;
    const points=[];const v=clamp(Number(ev.velocity)||.8,0,1),t1=Math.min(d*.16,.10),mid=d*.48,end=d*.9;
    if(family==='wind'){
      performancePoint(points,1,0,-.10-(1-v)*.06);performancePoint(points,1,t1,0);
      performancePoint(points,2,0,.38+v*.18);performancePoint(points,2,t1,.62+v*.24);performancePoint(points,2,end,.42+v*.12);
      performancePoint(points,3,0,.42+v*.22);performancePoint(points,3,mid,.52+v*.30);
      performancePoint(points,4,0,.72);performancePoint(points,4,t1,1);performancePoint(points,4,end,.82);
    }else if(family==='strings'){
      performancePoint(points,2,0,.30+v*.18);performancePoint(points,2,t1,.58+v*.26);performancePoint(points,2,mid,.66+v*.22);performancePoint(points,2,end,.48+v*.16);
      performancePoint(points,3,0,.40+v*.16);performancePoint(points,3,mid,.53+v*.25);
      performancePoint(points,4,0,.78);performancePoint(points,4,t1,.96);performancePoint(points,4,end,.86);
    }else if(family==='pluck'||family==='bass'){
      performancePoint(points,3,0,.58+v*.32);performancePoint(points,3,Math.min(d*.35,.20),.36+v*.18);
      performancePoint(points,4,0,1);performancePoint(points,4,end,.72);
    }else if(family==='keys'){
      performancePoint(points,3,0,.48+v*.42);performancePoint(points,3,Math.min(d*.4,.24),.35+v*.16);
      performancePoint(points,4,0,1);if(d>.4)performancePoint(points,4,end,.76);
    }else if(family==='vocal'){
      performancePoint(points,1,0,-.06);performancePoint(points,1,t1,0);
      performancePoint(points,2,0,.42);performancePoint(points,2,t1,.7+v*.16);performancePoint(points,2,end,.5);
      performancePoint(points,3,0,.46);performancePoint(points,3,mid,.62);
      performancePoint(points,4,0,.76);performancePoint(points,4,t1,1);performancePoint(points,4,end,.8);
    }else if(family==='organ'){
      performancePoint(points,3,0,.5+v*.16);performancePoint(points,4,0,.92);
    }else{
      if(d>.5){performancePoint(points,2,0,.18+v*.12);performancePoint(points,2,mid,.30+v*.18);}
      performancePoint(points,3,0,.46+v*.16);
    }
    if(Number.isFinite(Number(ev.expression)))performancePoint(points,4,0,ev.expression);
    if(Number.isFinite(Number(ev.pressure)))performancePoint(points,2,0,ev.pressure);
    const timbre=ev.attributes?.timbre?.value;if(Number.isFinite(Number(timbre)))performancePoint(points,3,0,timbre);
    const pan=ev.attributes?.pan?.value;if(Number.isFinite(Number(pan)))performancePoint(points,5,0,pan);
    points.sort((a,b)=>a.offset-b.offset||a.id-b.id);
    ev.noteExpressions=points;
    ev.performance={compiler:'instrument-performance-v2',family,articulation:ev.articulation||null,expressionPoints:points.length};
  }
  track.performance={compiler:'instrument-performance-v2',notes,families:[...families]};
}

function buildGraph(ir,src,imports){
  const buses=parseBuses(src,imports),routing=parseRouting(src),master=parseMaster(src,imports),pointing=ir.tracks.filter(t=>t.sharedInstrument!==undefined);
  const nodes=[{id:"Master",kind:"master",...master}];
  for(const t of ir.tracks)nodes.push({id:t.name,kind:"track",effects:t.effects||[],gain:t.gain,pan:t.pan,stereo:t.stereo,instrument:t.instrumentDescriptor||null});
  for(const i of ir.instruments)nodes.push({id:i.name,kind:"instrument",effects:i.effects,gain:i.gain,pan:i.pan,stereo:i.stereo,instrument:i.instrumentDescriptor,sameKey:i.sameKey});
  for(const b of buses)nodes.push({id:b.name,kind:"bus",...b});
  const toMaster=x=>({from:x.name,to:"Master",kind:"audio",gain:1,mode:"direct"});
  const edges=routing.length?[...routing]:[...ir.tracks.filter(t=>!pointing.includes(t)),...buses].map(toMaster);
  for(const i of ir.instruments)if(!edges.some(e=>e.from===i.name&&e.kind==="audio"))edges.push(toMaster(i));
  for(const t of pointing)edges.push({from:t.name,to:t.sharedInstrument,kind:"event"});
  const sidechains=[...ir.tracks,...ir.instruments].flatMap(t=>(t.effects||[]).filter(fx=>fx.name==="Sidechain").map(fx=>({from:fx.props.source?.value||"",to:t.name,effect:fx.name,kind:"sidechain"})));
  return {nodes,edges,sidechains,buses,master};
}

function compileFoundation(sourceText){
  const source=stripComments(sourceText);
  const ir=coreCompile(source);
  const diagnostics=[...ir.diagnostics.filter(d=>!/^Harmony /.test(d.message||"") && !/^Track .*: unsupported note token /.test(d.message||"") && !/^Track .*: tie /.test(d.message||""))];
  const meter=ir.meter||ir.timeSignature||[4,4], key=ir.key||H.keyOf(source), tempo=ir.tempo||120;
  const structure=parseStructure(source,meter), sections=sectionMap(structure);
  const patterns=parsePatternDefs(source), fnDefs=parseFnDefs(source), macroDefs=parseMacroDefs(source), dynamics=parseDynamics(source);
  const imports=parseImports(source), assets=parseAssets(source), constants={}, types=parseTypeDecls(source);

  // Section-aware Harmony replaces the minimal core harmony result when structure sections are used.
  if(structure.length){
    const hs=parseSectionHarmony(source,key,meter,sections,diagnostics);
    if(hs.length){ir.harmonies=hs;ir.dependencies=[];for(const t of ir.tracks){t.events=(t.events||[]).filter(e=>!e.generatedBy||!String(e.generatedBy).includes("|>"));const tb=H.findBlocks(source,"track").find(b=>b.name===t.name);if(!tb)continue;for(const f of H.findBlocks(tb.body,"follow")){const h=hs.find(x=>x.name===f.name);if(h){const e=H.followEvents(f,h,t.name,diagnostics);t.events.push(...e);t.dependency=h.name;ir.dependencies.push({source:h.name,target:t.name,kind:"follow"});}}const p=H.pipelineOf(tb.body);if(p){const h=hs.find(x=>x.name===p.source);if(h){const r=H.compilePipeline(p,h,t.name,diagnostics);t.events.push(...r.events);t.dependency=h.name;t.pipeline=r.pipeline;ir.dependencies.push({source:h.name,target:t.name,kind:"pipeline",pipeline:r.pipeline});}}}}
  }

  // Section drums and patterns.
  const tblocks=H.findBlocks(source,"track");
  ir.instruments=parseSharedInstruments(source,imports,new Set(["Master",...ir.tracks.map(t=>t.name),...H.findBlocks(source,"bus").map(b=>b.name),...H.findBlocks(source,"chords").map(b=>b.name)]),diagnostics);
  for(const t of ir.tracks){const tb=tblocks.find(b=>b.name===t.name);if(!tb)continue;
    const gainRaw=scalar(tb.body,"gain",null); if(gainRaw!=null){const g=dbToGain(gainRaw);if(Number.isFinite(g))t.gain=g;}
    const panRaw=scalar(tb.body,"pan",null); if(panRaw!=null&&Number.isFinite(+panRaw))t.pan=clamp(+panRaw,-1,1);
    recompileExplicitNotes(tb,t,sections,meter,dynamics,diagnostics);
    compileSpecialInstrument(tb,t,meter,dynamics,diagnostics);
    const dr=sectionDrums(tb,t,sections,tempo);if(dr){t.events=(t.events||[]).filter(e=>e.type!=="drum");t.events.push(...dr.events);t.length=Math.max(t.length||0,dr.length);}
    const pc=sectionCalls(tb.body,patterns,t.name,sections,meter,dynamics);diagnostics.push(...pc.diagnostics);if(pc.events.length){t.events.push(...pc.events);t.length=Math.max(t.length||0,pc.length);}
    t.effects=parseEffects(tb.body,imports);t.instrumentDescriptor=parseInstrument(tb.body,imports);if(t.instrumentDescriptor?.name)t.instrument=t.instrumentDescriptor.name;t.stereo=parseStereo(tb.body);t.audioClips=parseClipBlocks(tb.body,t.name,sections,meter,assets);
    pointToInstrument(t,tb.body,ir.instruments,diagnostics);
    const pedals=[...blockControls(tb.body,sections,t.name,diagnostics),...(t.events||[]).filter(e=>e.type==="control")];
    if(pedals.length){t.events=t.events.filter(e=>e.type!=="control");t.controls=[...(t.controls||[]),...pedals.map(e=>({...e,type:"automation"}))].sort((a,b)=>a.time-b.time);}
  }

  const tempoMap=parseTempo(source,meter),meterMap=parseMeterMap(source,meter),automations=parseAutomations(source,sections,meter,fnDefs),modulations=parseModulations(source);
  // Project-level automation is lowered into ordinary track controls where possible.
  // Deeper targets (instrument.*, stereo.*, send.*) remain in resolved IR and are
  // scheduled by the audio graph against Plugin parameters / WebAudio AudioParams.
  for(const x of [...automations,...modulations]){const [name,...path]=x.target.split("."),i=ir.instruments.find(i=>i.name===name);if(!i)continue;
    if(PEDALS.includes(path[0]))diagnostics.push({kind:"error",message:`Instrument ${name}: write ${path[0]} in a track that points to it`});
    else if(x.points)i.timelineAutomation.push({target:path.join("."),points:x.points,generatedBy:"project automation"});else i.modulations.push(x);}
  for(const a of automations){const parts=a.target.split(".");const tr=ir.tracks.find(t=>t.name===parts[0]);if(tr){if(parts.length===2&&["gain","volume","pan","expression","modulation","mod",...PEDALS].includes(parts[1])){tr.controls=tr.controls||[];for(const p of a.points)tr.controls.push({type:"automation",target:parts[1],time:p.beat,value:p.value,generatedBy:"project automation"});tr.controls.sort((x,y)=>x.time-y.time);}else{tr.timelineAutomation=tr.timelineAutomation||[];tr.timelineAutomation.push({target:parts.slice(1).join("."),points:a.points,generatedBy:"project automation"});}}}
  for(const m of modulations){const parts=m.target.split(".");const tr=ir.tracks.find(t=>t.name===parts[0]);if(tr) {tr.modulations=tr.modulations||[];tr.modulations.push(m);}}
  for(const t of ir.tracks)compilePerformanceTrack(t);
  const audioClips=ir.tracks.flatMap(t=>t.audioClips||[]);
  const graph=buildGraph(ir,source,imports);
  const renders=parseRenders(source),exports=parseMidiExports(source);
  checkPointingTracks(ir,graph.edges.filter(e=>e.kind!=="event"),graph.sidechains,renders,diagnostics);
  ir.events=ir.tracks.flatMap(t=>t.events||[]).sort((a,b)=>a.time-b.time);
  ir.length=Math.max(structure.at(-1)?.endBeat||0,...ir.tracks.map(t=>t.length||0),...ir.events.map(e=>e.time+(e.duration||0)),...audioClips.map(c=>c.at+(c.length||0)));
  ir.diagnostics=diagnostics;
  return {...ir,version:5,structure,tempoMap,meterMap,imports,assets,constants,types,dynamics,patterns:[...patterns.values()].map(p=>({name:p.name,params:p.params})),functions:[...fnDefs.values()].map(f=>({name:f.name,params:f.params,returnType:f.returnType})),macros:macroDefs,audioClips,automations,modulations,audioGraph:graph,renders,exports,resolvedProjectIR:{version:1,structure,tempoMap,meterMap,harmonies:ir.harmonies||[],tracks:ir.tracks,instruments:ir.instruments,audioClips,automations,modulations,audioGraph:graph,renders,exports,imports},compilationStages:["Parser","AST","Name / Type Resolution","Harmony Resolution","Pattern Expansion","Macro Expansion","External Component Expansion","Instrument Performance Compilation","Performance IR","Timeline Resolution","Automation / Modulation Compilation","Audio Graph Construction","Resolved Project IR"]};
};

const LANGUAGE_VERSION="Draft v0.5";
const COMPONENT_ABI="soraoto:component@1.0.0";
const PLUGIN_ABI="1.0";

function matching(text,start,open="{",close="}"){
  let depth=1,quote=null,esc=false;
  for(let i=start+1;i<text.length;i++){
    const ch=text[i];
    if(quote){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===quote)quote=null;continue;}
    if(ch==='"'||ch==="'"){quote=ch;continue;}
    if(ch===open)depth++;else if(ch===close){depth--;if(!depth)return i;}
  }
  return -1;
}
function findBlocks(src,keyword){
  const out=[],re=new RegExp("\\b"+keyword+"(?:\\s+([^\\s{]+))?\\s*\\{","g");let m;
  while((m=re.exec(src))){const open=src.indexOf("{",m.index),end=matching(src,open);if(end<0)break;out.push({name:(m[1]||"").trim(),body:src.slice(open+1,end),start:m.index,end:end+1,open});re.lastIndex=end+1;}
  return out;
}
function stripQuotes(v){return String(v).trim().replace(/^['"]|['"]$/g,"");}
function repeatText(s,n){return Array(Math.max(0,Number(n)||0)).fill(s).join("\n");}
function replaceOutsideStrings(text,re,replacer){
  let out="",last=0,quote=null,esc=false,segments=[];
  for(let i=0;i<text.length;i++){
    const ch=text[i];
    if(quote){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===quote){quote=null;segments.push({start:last,end:i+1,quoted:true});last=i+1;}continue;}
    if(ch==='"'||ch==="'"){if(i>last)segments.push({start:last,end:i,quoted:false});quote=ch;last=i;}
  }
  if(last<text.length)segments.push({start:last,end:text.length,quoted:!!quote});
  for(const seg of segments){const s=text.slice(seg.start,seg.end);out+=seg.quoted?s:s.replace(re,replacer);}
  return out;
}
function scanLets(src){
  const decls=[],re=/\blet\s+([A-Za-z_]\w*)\s*=\s*/g;let m;
  while((m=re.exec(src))){
    const name=m[1],valueStart=re.lastIndex,tail=src.slice(valueStart);let kind="value",raw="",end;
    const bm=tail.match(/^(notes|drums)\s*\{/);
    if(bm){const open=valueStart+bm[0].lastIndexOf("{"),close=matching(src,open);if(close<0)break;kind=bm[1]+"Fragment";raw=src.slice(open+1,close);end=close+1;}
    else {let i=valueStart,q=null,esc=false,paren=0,bracket=0;for(;i<src.length;i++){const ch=src[i];if(q){if(esc)esc=false;else if(ch==="\\")esc=true;else if(ch===q)q=null;continue;}if(ch==='"'||ch==="'"){q=ch;continue;}if(ch==='(')paren++;else if(ch===')')paren=Math.max(0,paren-1);else if(ch==='[')bracket++;else if(ch===']')bracket=Math.max(0,bracket-1);else if((ch==='\n'||ch==='\r'||ch===';')&&!paren&&!bracket)break;}raw=src.slice(valueStart,i).trim();end=i<src.length?i+1:i;}
    decls.push({name,kind,raw,start:m.index,end});re.lastIndex=end;
  }
  return decls;
}
function removeRanges(src,ranges){let s=src;for(const r of [...ranges].sort((a,b)=>b.start-a.start))s=s.slice(0,r.start)+" ".repeat(r.end-r.start)+s.slice(r.end);return s;}
function normalizeLetSyntax(source,diagnostics){
  if(/\bconst\s+[A-Za-z_]\w*\s*=/.test(source))diagnostics.push({kind:"error",message:"Draft v0.5: const is removed; use immutable let bindings"});
  const decls=scanLets(source),byName=new Map();
  for(const d of decls){
    if(byName.has(d.name))diagnostics.push({kind:"warning",message:`Draft v0.5 browser subset: shadowed let ${d.name} is resolved by nearest textual binding`});
    byName.set(d.name,d);
  }
  let s=removeRanges(source,decls);

  // Pattern aliases and stored pattern invocations.
  for(const d of decls){
    if(d.kind!=="value")continue;
    if(/^[A-Za-z_]\w*$/.test(d.raw)&&!/^[a-gA-G][#b]?-?\d+$/.test(d.raw)){
      const target=d.raw;
      s=replaceOutsideStrings(s,new RegExp("\\b"+d.name+"\\s*\\(","g"),()=>target+"(");
    }
  }
  // Explicit fragment splice keeps fragment cursor state isolated during canonical lowering.
  s=s.replace(/\buse\s+([A-Za-z_]\w*)\s*(?:\*\s*(\d+))?/g,(all,name,count)=>{
    const d=byName.get(name);if(!d)return all;
    const n=count?Number(count):1;
    if(d.kind==="notesFragment")return `fragment { ${d.raw} } * ${n}`;
    if(d.kind==="drumsFragment")return repeatText(d.raw,n);
    if(d.kind==="value"&&/^([A-Za-z_]\w*)\s*\([^)]*\)$/.test(d.raw))return `${d.raw} * ${n}`;
    return all;
  });

  // Scalar, pitch, String and pattern-result values. String replacement is intentionally outside quoted literals.
  for(const d of decls){
    if(d.kind!=="value")continue;
    const raw=d.raw.trim();
    if(/^[A-Za-z_]\w*$/.test(raw)&&!/^[a-gA-G][#b]?-?\d+$/.test(raw))continue; // callable alias handled above
    if(/^([A-Za-z_]\w*)\s*\([^)]*\)$/.test(raw))continue; // stored fragment call is expanded only through use
    if(/^"[\s\S]*"$/.test(raw)||/^'[\s\S]*'$/.test(raw)||/^[a-gA-G][#b]?-?\d+$/.test(raw)||/^[+-]?\d+(?:\.\d+)?(?:db|hz|khz|ms|s|bpm|bit)?$/i.test(raw)){
      s=replaceOutsideStrings(s,new RegExp("\\b"+d.name+"\\b","g"),()=>raw);
    }
  }

  // Drum lane String repeat is a grammar operation in v0.5, not general String multiplication.
  s=s.replace(/([A-Za-z][\w.]*)\s+(["'])([^"']*)\2\s*\*\s*(\d+)/g,(m,lane,q,pat,n)=>`${lane} "${pat.repeat(Number(n))}"`);
  // String let substitution above may leave a quoted literal without a repeat; the core parser accepts it directly.

  return {source:s,decls};
}
function parseCanonicalImports(src){
  const out=[],re=/\bimport\s+(?:(component|plugin)\s+([A-Za-z_]\w*)\s+from\s+)?["']([^"']+)["']/g;let m;
  while((m=re.exec(src)))out.push({kind:m[1]||(m[2]?"module":"module"),name:m[2]||null,path:m[3]});
  return out;
}
function parsePatternMeta(src){
  const out=[],re=/\bpattern\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([A-Za-z_]\w*(?:<[^>]+>)?))?\s*\{/g;let m;
  while((m=re.exec(src))){const open=src.indexOf("{",m.index),end=matching(src,open);const body=end>=0?src.slice(open+1,end):"";let result=m[3]||null;if(!result)result=/\bdrums\s*\{/.test(body)?"DrumFragment":/\bnotes\s*\{/.test(body)?"NotesFragment":null;out.push({name:m[1],signature:m[2].trim(),resultType:result,callableType:`PatternFn<${m[2].trim()||"()"}, ${result||"EventFragment<?>"}>`});if(end>=0)re.lastIndex=end+1;}
  return out;
}
function parseMacroMeta(src){
  const out=[],re=/\bmacro\s+([A-Za-z_]\w*)\s*\(([^)]*)\)\s*(?:->\s*([^\{]+))?\s*\{/g;let m;
  while((m=re.exec(src))){const open=src.indexOf("{",m.index),end=matching(src,open);const body=end>=0?src.slice(open+1,end):"";const operators=[...body.matchAll(/\b(map|filter|flat_map|window|fold|scan)\b/g)].map(x=>x[1]);out.push({name:m[1],signature:m[2].trim(),returns:(m[3]||"").trim(),operators:[...new Set(operators)],pure:true,finiteStream:true});if(end>=0)re.lastIndex=end+1;}
  return out;
}
function tokenizeLyrics(body){
  const strings=[...body.matchAll(/"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'/g)].map(m=>(m[1]??m[2]??"").replace(/\\n/g,"\n"));
  const text=(strings.length?strings.join(" "):body).trim();
  return text.match(/[^\s{}]+\{[^{}]*\}|\{[^{}]*\}|[_./|]|[^\s]+/g)||[];
}
function parseLyricToken(token,boundary){
  if(token==="_")return {kind:"melisma",melisma:true,...boundary};
  if(token===".")return {kind:"none",...boundary};
  let surface=token,reading=null,m=token.match(/^([^{}]+)\{([^{}]*)\}$/);if(m){surface=m[1];reading=m[2];}
  else {m=token.match(/^\{([^{}]*)\}$/);if(m){surface="";reading=m[1];}}
  return {kind:"lyric",surface,reading:reading??surface,...boundary};
}
function findTrackBlock(src,name){return findBlocks(src,"track").find(b=>b.name===name)||null;}
function attachLyrics(original,ir,diagnostics){
  const all=[];
  for(const track of ir.tracks||[]){
    const tb=findTrackBlock(original,track.name);if(!tb)continue;
    const lbs=findBlocks(tb.body,"lyrics");if(!lbs.length)continue;
    const notes=(track.events||[]).filter(e=>e.type==="note").sort((a,b)=>a.time-b.time);
    let noteIndex=0,lastLyric=null,pending={wordBoundaryBefore:false,phraseBoundaryBefore:false};
    const language=(tb.body.match(/\bperformance\s+vocal\s*\{[\s\S]*?\blanguage\s*:\s*["']([^"']+)["']/)||[])[1]||"und";
    for(const lb of lbs){
      for(const tok of tokenizeLyrics(lb.body)){
        if(tok==="/"){pending.wordBoundaryBefore=true;continue;}
        if(tok==="|"){pending.phraseBoundaryBefore=true;continue;}
        const e=notes[noteIndex++];if(!e){diagnostics.push({kind:"error",message:`Track ${track.name}: lyrics contain more note-consuming units than notes`});break;}
        const unit=parseLyricToken(tok,pending);pending={wordBoundaryBefore:false,phraseBoundaryBefore:false};
        if(unit.kind==="melisma"){
          if(!lastLyric){diagnostics.push({kind:"error",message:`Track ${track.name}: lyric '_' without previous lyric unit`});}
          unit.continuationOf=lastLyric?.index??null;
        }else if(unit.kind==="lyric")lastLyric={...unit,index:all.length};
        const resolved={...unit,index:all.length,track:track.name,time:e.time,duration:e.duration,language,dialect:"soraoto-vocal-v1"};
        e.lyric=resolved;all.push(resolved);
      }
    }
    track.lyrics=all.filter(x=>x.track===track.name);
  }
  return all;
}
function buildVocalEvents(lyrics){return lyrics.map(x=>({dialect:"soraoto-vocal-v1",kind:x.kind==="none"?"lyric_gap":"lyric",time:x.time,duration:x.duration,track:x.track,language:x.language,surface:x.surface??null,reading:x.reading??null,melisma:!!x.melisma,wordBoundaryBefore:!!x.wordBoundaryBefore,phraseBoundaryBefore:!!x.phraseBoundaryBefore}));}
function browserCapabilities(){return {language:LANGUAGE_VERSION,componentAbi:COMPONENT_ABI,pluginAbi:PLUGIN_ABI,pluginInterfaceSource:"1.0",f64:false,simd128:false,channelLayouts:["mono","stereo"],eventDialects:["soraoto-note-v1","soraoto-vocal-v1"],audioRateModulation:false,factoryPresets:true,noteExpressions:["pitch","pressure","timbre","volume","pan"]};}

/** Compiles a song. The result holds the tracks, the audio graph and what is wrong with the source. */
export function compile(sourceText){
  const original=String(sourceText||""),preDiagnostics=[];
  if(/\bimport\s+dsp\b/.test(original))preDiagnostics.push({kind:"error",message:"Draft v0.5: import dsp is not supported; use import plugin"});
  const prep=normalizeLetSyntax(original,preDiagnostics);
  const ir=compileFoundation(prep.source);
  const diagnostics=[...(ir.diagnostics||[]),...preDiagnostics];
  const lyrics=attachLyrics(original,ir,diagnostics),imports=parseCanonicalImports(original),patterns=parsePatternMeta(original),macros=parseMacroMeta(original);
  const conformance={language:LANGUAGE_VERSION,componentAbi:COMPONENT_ABI,pluginAbi:PLUGIN_ABI,compileTimeRuntimeBoundary:true,canonicalPluginImport:true,immutableLet:true,eventFragments:true,lyricsDialect:"soraoto-vocal-v1",capabilities:browserCapabilities()};
  const resolvedProjectIR={...(ir.resolvedProjectIR||{}),version:1,languageVersion:LANGUAGE_VERSION,componentAbi:COMPONENT_ABI,pluginAbi:PLUGIN_ABI,imports,lyrics,vocalEvents:buildVocalEvents(lyrics),conformance};
  return {...ir,version:5,languageVersion:LANGUAGE_VERSION,componentAbi:COMPONENT_ABI,pluginAbi:PLUGIN_ABI,imports,bindings:prep.decls.map(d=>({name:d.name,kind:d.kind,immutable:true})),patterns,macros,lyrics,vocalEvents:buildVocalEvents(lyrics),diagnostics,resolvedProjectIR,conformance};
}

export const version=5;
export const languageVersion=LANGUAGE_VERSION;
export const componentAbi=COMPONENT_ABI;
export const pluginAbi=PLUGIN_ABI;
export const helpers={...noteHelpers,parseChordSymbol:H.chordOf};
export const syntax={normalizeLetSyntax,parseCanonicalImports,parsePatternMeta,parseMacroMeta,tokenizeLyrics};
