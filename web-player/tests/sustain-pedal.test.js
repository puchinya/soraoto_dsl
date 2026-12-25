const fs=require("fs"),path=require("path"),vm=require("vm"),R=path.resolve(__dirname,"..");
const app=fs.readFileSync(path.join(R,"src/js/app.js"),"utf8");
function check(x,m){if(!x)throw new Error(m);}
function fn(name){const a=app.indexOf(`function ${name}(`);let i=app.indexOf("{",app.indexOf(")",a)),d=0;for(;i<app.length;i++){if(app[i]==="{")d++;else if(app[i]==="}"&&!--d)break;}return app.slice(a,i+1);}
const names=["interpolateControl","automationAt","ccAt","pitchBendAt","sustainValueAt","sustainPedalChanges","sustainedEndBeat","lfoValue","musicalPeriodBeats","prepareWasmInstrumentTrack","scheduleWasmNoteEvent"];
const ctx=vm.createContext({Math,Number,String});vm.runInContext("let wasmNoteSerial=1;"+names.map(fn).join("\n"),ctx);
function play(controls,withPedal,events=[{type:"note",time:0,duration:1,velocity:.8,pitches:[60]}]){
  const pedal=[],offs=[],node={parameterIds:withPedal?{sustain_pedal:149}:{},setNamedParameter:(n,v,t)=>pedal.push([n,v,t]),noteOn(){},noteOff:(id,v,t)=>offs.push(t)};
  const track={name:"P",controls,events},beat=b=>b*.5;
  ctx.prepareWasmInstrumentTrack(node,null,track,{length:8},beat,10);for(const e of events)ctx.scheduleWasmNoteEvent(node,track,e,beat,10);
  return{pedal,offs};
}
const auto=(...p)=>p.map(([time,value])=>({type:"automation",target:"sustain",time,value})),cc=(...p)=>p.map(([time,value])=>({type:"cc",cc:64,time,value}));
const flat=x=>JSON.stringify(x,(k,v)=>typeof v==="number"?+v.toFixed(6):v),same=(a,b)=>flat(a)===flat(b);
const down=t=>["sustain_pedal",1,t+.05],up=t=>["sustain_pedal",0,t];
let r=play(auto([.5,1],[4,0],[4.5,1],[6,0]),true);
check(same(r.pedal,[down(10.25),up(12),down(12.25),up(13)]),`automation pedal ${JSON.stringify(r.pedal)}`);
check(same(r.offs,[10.5]),"with a real pedal the key is released as written");
check(same(play(cc([.5,127],[1,100],[4,20]),true).pedal,[down(10.25),up(12)]),"CC 64 switches at 64 and repeats nothing");
check(same(play(auto([0,1]),true).pedal,[down(10),up(11)]),"a pedal left down is released after the last note");
check(same(play(cc([1,127],[1.1,0]),true).pedal,[["sustain_pedal",1,10.525],up(10.55)]),"a short pedal still goes down before it comes up");
check(play([],true).pedal.length===0,"no pedal data must leave the instrument's own setting alone");
r=play(auto([.5,1],[4,0]),false);check(r.pedal.length===0&&same(r.offs,[12]),"an instrument without a pedal still gets longer notes");
check(same(play(auto([3,1],[4,0]),false).offs,[10.5]),"the pedal is up before its first point");

// The descriptor really offers the pedal, and a song reaches it.
const d=JSON.parse(fs.readFileSync(path.join(R,"../wasm/plugins/dsp/super-synth/descriptor.json"),"utf8")),p=d.parameters.find(x=>x.path==="sustain_pedal");
check(p&&p.interpolation==="step","sustain_pedal must be a step parameter");
global.window=global;global.SoraotoCompiler=require("../../engine/compiler/index.mjs");
const ir=SoraotoCompiler.compile("project { version: 1 tempo: 60bpm meter: 4/4 structure { A { bars: 1 } B { bars: 1 } } track P { instrument: piano notes { @1: c4 @1: c4 } } automation P.sustain { \n A: 1\n B: 0\n } }");
check(same(ctx.sustainPedalChanges(ir.tracks[0]),[{time:0,down:true},{time:4,down:false}]),"song sustain does not become pedal changes");
console.log("PASS sustain pedal reaches the instrument");
