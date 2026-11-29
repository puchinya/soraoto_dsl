'use strict';

const path=require('node:path');
const fs=require('node:fs');
const crypto=require('node:crypto');
const {PluginHarness}=require('../../../../test/helpers/plugin-harness.cjs');
const {estimatePianoPitch}=require('./tools/piano-pitch-estimator.cjs');
const ROOT=path.resolve(__dirname,'../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BASELINE_WASM_SHA256='f36b18c705a4ac1c965f10712ae2ebde86106c6048b3f5f6a59036e721163fd3';
const BLOCK=128;
const DIAG={transverse:14,bridge:15,contact:16,longitudinal:17};
const BOARD={preLeft:10,preRight:11,postLeft:12,postRight:13};

function check(value,message){if(!value)throw new Error(message);}
function makeHarness(buildDir=process.env.SORAOTO_WASM_BUILD_DIR,sampleRate=48000){
  const previous=process.env.SORAOTO_WASM_BUILD_DIR;
  if(buildDir)process.env.SORAOTO_WASM_BUILD_DIR=path.resolve(buildDir);
  try{return new PluginHarness(ROOT,FILE,{sampleRate,maxFrames:BLOCK});}
  finally{if(previous===undefined)delete process.env.SORAOTO_WASM_BUILD_DIR;else process.env.SORAOTO_WASM_BUILD_DIR=previous;}
}
function prepareGrand(h,{noise=0,hardness=.2}={}){
  h.applyPreset('concert_grand');
  for(const [name,value] of Object.entries({engine_model:'concert_grand',piano_hammer_noise:noise,
      piano_hammer_hardness:hardness,voice_drift:0,lfo1_pitch:0,chorus_mix:0,
      oversample:'x1',dynamic_voice_limit:false,polyphony_limit:32}))h.setPlain(name,value);
}
function capture(h,frames,events=[]){
  const out=h.process(frames,{events})[0];
  for(const channel of out)for(const sample of channel)check(Number.isFinite(sample),'non-finite output sample');
  return out;
}
function render(h,{pitch=60,velocity=.82,frames=8192,noteId=1}={}){
  const left=new Float32Array(frames),right=new Float32Array(frames);
  let pos=0,peak=0;
  while(pos<frames){
    const n=Math.min(BLOCK,frames-pos);
    const events=pos===0?[{kind:1,noteId,pitch,velocity,offset:0}]:[];
    const out=capture(h,n,events);left.set(out[0],pos);right.set(out[1],pos);
    for(let i=0;i<n;i++)peak=Math.max(peak,Math.abs(out[0][i]),Math.abs(out[1][i]));
    pos+=n;
  }
  return {left,right,peak};
}
function rms(samples,start,end){
  let sum=0,count=0;
  for(let i=Math.max(0,Math.floor(start));i<Math.min(samples.length,Math.floor(end));i++){
    sum+=samples[i]*samples[i];count++;
  }
  return Math.sqrt(sum/Math.max(1,count));
}
function measurePitchAndDecay(){
  const h=makeHarness();
  try{
    prepareGrand(h);
    const sampleRate=48000;
    const output=render(h,{pitch:60,velocity:.82,frames:Math.floor(1.6*sampleRate)});
    const estimate=estimatePianoPitch(output.left,output.right,
      {sampleRate,expectedMidiPitch:60});
    check(estimate.result!=='MEASUREMENT_INVALID'&&Number.isFinite(estimate.pitch_error_cents),
      `synthetic pitch measurement invalid ${JSON.stringify(estimate)}`);
    const early=rms(output.left,.08*sampleRate,.25*sampleRate);
    const middle=rms(output.left,.25*sampleRate,.60*sampleRate);
    const decayRatio=middle/Math.max(1.0e-12,early);
    check(Number.isFinite(decayRatio)&&decayRatio>0,'synthetic decay measurement invalid');
    return {pitchErrorCents:estimate.pitch_error_cents,earlyRms:early,
      middleRms:middle,decayRatio};
  }finally{h.close();}
}
function rmsDifference(a,b,start=0,end=Math.min(a.length,b.length)){
  let sum=0,n=0;
  for(let i=start;i<Math.min(end,a.length,b.length);i++){const d=a[i]-b[i];sum+=d*d;n++;}
  return Math.sqrt(sum/Math.max(1,n));
}
function runSourceAblation(mask){
  const h=makeHarness();
  try{
    prepareGrand(h,{noise:.62});
    const e=h.e;
    for(const name of ['soraoto_supersynth_diagnostic_set_ablation_mask',
      'soraoto_supersynth_soundboard_diag_reset','soraoto_supersynth_soundboard_diag_sum_squares',
      'soraoto_supersynth_soundboard_diag_frames'])
      check(typeof e[name]==='function',`guard diagnostic export missing ${name}`);
    e.soraoto_supersynth_diagnostic_set_ablation_mask(mask);
    e.soraoto_supersynth_soundboard_diag_reset();
    render(h,{pitch:40,frames:12288});
    const frames=e.soraoto_supersynth_soundboard_diag_frames()>>>0;
    const values=Object.fromEntries(Object.entries(DIAG).map(([name,index])=>
      [name,e.soraoto_supersynth_soundboard_diag_sum_squares(index)]));
    return {frames,values,ablated:mask===0?null:Object.keys(DIAG).find(name=>mask===(1<<DIAG[name])-1)};
  }finally{h.close();}
}
function runBoardSourceSeparation(mix){
  const h=makeHarness();
  try{
    prepareGrand(h);
    for(const name of ['soraoto_supersynth_soundboard_diag_reset',
      'soraoto_supersynth_soundboard_diag_sum_squares',
      'soraoto_supersynth_soundboard_diag_frames'])
      check(typeof h.e[name]==='function',`board diagnostic export missing ${name}`);
    h.setPlain('piano_soundboard_mix',mix);
    h.setPlain('piano_sympathetic',0);
    h.e.soraoto_supersynth_soundboard_diag_reset();
    const output=render(h,{pitch:60,frames:8192});
    const frames=h.e.soraoto_supersynth_soundboard_diag_frames()>>>0;
    const values=Object.fromEntries(Object.entries(BOARD).map(([name,index])=>
      [name,Math.sqrt(h.e.soraoto_supersynth_soundboard_diag_sum_squares(index)/
        Math.max(1,frames))]));
    return {frames,peak:output.peak,values};
  }finally{h.close();}
}
function compareBuilds(leftDir,rightDir,label){
  if(!leftDir||!rightDir)return null;
  const left=makeHarness(leftDir),right=makeHarness(rightDir);
  try{
    prepareGrand(left);prepareGrand(right);
    const a=render(left,{frames:4096}),b=render(right,{frames:4096});
    const diff=Math.max(rmsDifference(a.left,b.left),rmsDifference(a.right,b.right));
    check(diff<3.0e-5,`${label} output mismatch ${diff}`);
    return diff;
  }finally{left.close();right.close();}
}
function compareNonGrandBuilds(currentDir,baselineDir){
  const baselineWasm=path.join(path.resolve(baselineDir),FILE);
  const baselineWasmSha256=crypto.createHash('sha256').update(fs.readFileSync(baselineWasm)).digest('hex');
  check(baselineWasmSha256===BASELINE_WASM_SHA256,
    `historical non-grand baseline WASM identity mismatch ${baselineWasmSha256}`);
  const differences={};
  for(const [engine,preset] of [['piano','soft_piano'],['wavetable','supersaw_lead']]){
    const current=makeHarness(currentDir),baseline=makeHarness(baselineDir);
    try{
      for(const h of [current,baseline]){
        h.applyPreset(preset);
        h.setPlain('engine_model',engine);
        h.setPlain('voice_drift',0);
        h.setPlain('lfo1_pitch',0);
      }
      const a=render(current,{pitch:60,frames:4096});
      const b=render(baseline,{pitch:60,frames:4096});
      differences[engine]={left:rmsDifference(a.left,b.left),right:rmsDifference(a.right,b.right)};
      check(Math.max(differences[engine].left,differences[engine].right)<3.0e-5,
        `${engine} historical baseline output mismatch ${JSON.stringify(differences[engine])}`);
    }finally{current.close();baseline.close();}
  }
  return {baselineWasmSha256,differences};
}

const probe=makeHarness();
const descriptor=probe.descriptor;
check(probe.e.soraoto_plugin_abi_version()===0x00010000,'Plugin ABI changed');
check(descriptor.name==='SuperSynth v9'&&descriptor.version==='9.0.0','plugin identity changed');
check(descriptor.parameters.length===157,'parameter schema changed');
check(descriptor.parameters.find(x=>x.path==='engine_model')?.enum_values?.includes('concert_grand'),
  'concert_grand engine identity missing');
const hasDiagnostics=typeof probe.e.soraoto_supersynth_guard_hit_count==='function';
probe.close();

// Diagnostic, SIMD, scalar and release paths exercise only generated notes.
const main=makeHarness();
prepareGrand(main);
const guardBefore=hasDiagnostics?main.e.soraoto_supersynth_guard_hit_count()>>>0:null;
const normal=render(main,{pitch:60,frames:8192});
check(normal.peak>1.0e-7&&normal.peak<1.2,`unsafe or silent concert-grand output ${normal.peak}`);
if(hasDiagnostics)check((main.e.soraoto_supersynth_guard_hit_count()>>>0)===guardBefore,
  'ordinary concert-grand rendering hit a numeric guard');
main.close();

// Engine 2 and the default wavetable retain finite output and the published v1 ABI.
for(const engine of ['piano','wavetable']){
  const h=makeHarness();
  try{
    h.applyPreset(engine==='piano'?'soft_piano':'supersaw_lead');
    h.setPlain('engine_model',engine);
    const out=render(h,{pitch:60,frames:4096});
    check(out.peak>1.0e-8&&out.peak<1.2,`${engine} same-build regression ${out.peak}`);
  }finally{h.close();}
}

// Retarget/retrigger, legato, reset and 32-voice stealing stay finite.
{
  const h=makeHarness();
  try{
    prepareGrand(h);
    h.setPlain('voice_mode','legato');
    capture(h,BLOCK,[{kind:1,noteId:1,pitch:60,velocity:.8,offset:0}]);
    for(let i=0;i<6;i++)capture(h,BLOCK);
    capture(h,BLOCK,[{kind:1,noteId:2,pitch:67,velocity:.75,offset:0}]);
    capture(h,BLOCK,[{kind:1,noteId:2,pitch:64,velocity:.82,offset:0}]);
    capture(h,BLOCK,[{kind:2,noteId:2,pitch:64,velocity:0,offset:0}]);
    const events=[];
    for(let i=0;i<33;i++)events.push({kind:1,noteId:100+i,pitch:36+(i%48),velocity:.7,offset:0});
    capture(h,BLOCK,events);
    if(typeof h.e.soraoto_supersynth_active_voice_count==='function')
      check((h.e.soraoto_supersynth_active_voice_count()>>>0)<=32,'voice limit exceeded during stealing');
    h.e.soraoto_plugin_stop_processing();
    h.e.soraoto_plugin_reset();
    h.e.soraoto_plugin_start_processing();
    if(typeof h.e.soraoto_supersynth_active_voice_count==='function')
      check((h.e.soraoto_supersynth_active_voice_count()>>>0)===0,'reset retained active voices');
  }finally{h.close();}
}

// A mid-contact UI edit cannot change the frozen felt; the following strike uses it.
{
  const a=makeHarness(),b=makeHarness();
  try{
    prepareGrand(a,{hardness:.15});prepareGrand(b,{hardness:.15});
    capture(a,BLOCK,[{kind:1,noteId:1,pitch:60,velocity:.84,offset:0}]);
    capture(b,BLOCK,[{kind:1,noteId:1,pitch:60,velocity:.84,offset:0}]);
    a.setPlain('piano_hammer_hardness',.92);
    for(let i=0;i<12;i++){
      const xa=capture(a,BLOCK),xb=capture(b,BLOCK);
      check(rmsDifference(xa[0],xb[0])<1.0e-8&&rmsDifference(xa[1],xb[1])<1.0e-8,
        'hardness edit altered an already active contact');
    }
    const nextA=capture(a,BLOCK,[{kind:1,noteId:2,pitch:60,velocity:.84,offset:0}]);
    const nextB=capture(b,BLOCK,[{kind:1,noteId:2,pitch:60,velocity:.84,offset:0}]);
    check(Math.max(rmsDifference(nextA[0],nextB[0]),rmsDifference(nextA[1],nextB[1]))>1.0e-8,
      'later strike did not apply the changed hardness');
  }finally{a.close();b.close();}
}

let ablationSummary=null;
let boardSourceSeparation=null;
if(hasDiagnostics){
  const baseline=runSourceAblation(0);
  check(baseline.frames>0,'source diagnostics recorded no frames');
  for(const name of ['transverse','bridge','contact'])
    check(baseline.values[name]>0,`baseline dry source ${name} is silent`);
  const authoredProfile=JSON.parse(fs.readFileSync(path.join(ROOT,
    'wasm/plugins/dsp/super-synth/presets.json'),'utf8')).concert_grand.engine_config;
  check(authoredProfile.radiation.dry_longitudinal_gain===0&&baseline.values.longitudinal===0,
    'longitudinal diagnostic must respect the authored zero dry gain');
  const ablations={};
  for(const [name,index] of Object.entries(DIAG)){
    const result=runSourceAblation(1<<(index-14));
    check(result.frames>0,`${name} ablation recorded no frames`);
    check(result.values[name]===0,`${name} dry source was not removed by ablation`);
    ablations[name]=result.values[name];
  }
  const boardOff=runBoardSourceSeparation(0);
  const boardOn=runBoardSourceSeparation(.62);
  check(boardOff.frames>0&&boardOn.frames>0,'board source diagnostics recorded no frames');
  for(const side of ['Left','Right']){
    check(boardOff.values[`pre${side}`]>0&&boardOn.values[`pre${side}`]>0,
      `pre-radiation board source ${side} is silent`);
    check(boardOff.values[`post${side}`]===0,
      `zero soundboard mix left ${side} radiation audible`);
    check(boardOn.values[`post${side}`]>0,
      `nonzero soundboard mix omitted ${side} radiation`);
    check(Math.abs(boardOff.values[`pre${side}`]-boardOn.values[`pre${side}`])<1.0e-9,
      `soundboard mix changed the measured ${side} pre-radiation source`);
  }
  boardSourceSeparation={off:boardOff.values,on:boardOn.values};
  // With no new note after the collision, the dry contact-transient path must
  // remain silent after the captured terminal contact has separated.
  const h=makeHarness();
  try{
    prepareGrand(h,{noise:.62});
    h.e.soraoto_supersynth_soundboard_diag_reset();
    capture(h,BLOCK,[{kind:1,noteId:77,pitch:60,velocity:.82,offset:0}]);
    for(let i=0;i<32;i++)capture(h,BLOCK);
    h.e.soraoto_supersynth_soundboard_diag_reset();
    for(let i=0;i<64;i++)capture(h,BLOCK);
    check(h.e.soraoto_supersynth_soundboard_diag_sum_squares(DIAG.contact)===0,
      'contact transient reappeared without a new strike');
  }finally{h.close();}
  ablationSummary={baseline:baseline.values,ablated:ablations};
}

const scalarDiff=compareBuilds(process.env.SORAOTO_WASM_BUILD_DIR,
  process.env.SORAOTO_CONTACT_SCALAR_BUILD_DIR,'SIMD/scalar');
const releaseDiff=compareBuilds(process.env.SORAOTO_WASM_BUILD_DIR,
  process.env.SORAOTO_CONTACT_RELEASE_BUILD_DIR,'diagnostic/release');
const baselineComparison=process.env.SORAOTO_CONTACT_BASELINE_BUILD_DIR
  ?compareNonGrandBuilds(process.env.SORAOTO_WASM_BUILD_DIR,
      process.env.SORAOTO_CONTACT_BASELINE_BUILD_DIR)
  :'NOT RUN: historical baseline WASM was not selected';
const pitchAndDecay=measurePitchAndDecay();

// Report fixed synthetic-render timing; it is diagnostic and has no fragile threshold.
const timed=makeHarness();
let elapsedNs=0;
try{
  prepareGrand(timed);
  const start=process.hrtime.bigint();
  render(timed,{pitch:60,frames:8192});
  elapsedNs=Number(process.hrtime.bigint()-start);
}finally{timed.close();}
console.log('PASS grand-contact runtime',JSON.stringify({abi:'1.0',parameters:descriptor.parameters.length,
  diagnosticBuild:hasDiagnostics,syntheticFrames:8192,scalarDiff,releaseDiff,
  ablationSummary,boardSourceSeparation,syntheticNsPerFrame:elapsedNs/8192,
  baselineComparison,pitchAndDecay}));
