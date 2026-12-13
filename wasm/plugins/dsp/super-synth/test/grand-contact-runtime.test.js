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
const FLOAT_EPSILON=2**-23;
const DIAG={transverse:14,bridge:15,contact:16,longitudinal:17};
const BOARD={preLeft:10,preRight:11,postLeft:12,postRight:13};
const CONTACT_DIAG={count:0,force:1,active:2,incident:3,zsum:4,portVelocity:5,
  bridgeVelocity:6,bridgeForce:7,boardVelocity:8,bridgeZ:9,bridgeZsum:10,
  bridgeMobility:11,
  stringBase:16,stringStride:8,stringReflected:7};
const CONTACT_VOICE={active:0,id:1,contact:2,compression:3,velocity:4,force:5,hardness:6};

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
    check(estimate.result==='PASS'&&Number.isFinite(estimate.pitch_error_cents),
      `deterministic synthetic pitch fixture must PASS ${JSON.stringify(estimate)}`);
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
function contactDebugReady(h){
  return typeof h.e.soraoto_supersynth_grand_contact_diagnostic==='function'&&
    typeof h.e.soraoto_supersynth_grand_contact_voice_index_for_note==='function'&&
    typeof h.e.soraoto_supersynth_grand_contact_voice_value==='function'&&
    typeof h.e.soraoto_supersynth_grand_contact_trace_reset==='function'&&
    typeof h.e.soraoto_supersynth_grand_contact_trace_count==='function'&&
    typeof h.e.soraoto_supersynth_grand_contact_trace_value==='function';
}
function contactDiag(h){
  check(contactDebugReady(h),'production-junction diagnostic exports missing');
  return Array.from({length:40},(_,i)=>h.e.soraoto_supersynth_grand_contact_diagnostic(i));
}
function contactVoice(h,noteId){
  const index=h.e.soraoto_supersynth_grand_contact_voice_index_for_note(noteId)|0;
  check(index>=0,`voice ${noteId} not found`);
  return {index,active:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.active),
    id:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.id),
    contact:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.contact),
    compression:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.compression),
    velocity:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.velocity),
    force:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.force),
    hardness:h.e.soraoto_supersynth_grand_contact_voice_value(index,CONTACT_VOICE.hardness)};
}
function near(actual,expected,relative=2.0e-5,absolute=1.0e-10,label='values'){
  check(Number.isFinite(actual)&&Number.isFinite(expected),`${label} must be finite`);
  const error=Math.abs(actual-expected),limit=absolute+relative*Math.max(Math.abs(actual),Math.abs(expected));
  check(error<=limit,`${label} mismatch actual=${actual} expected=${expected} error=${error} limit=${limit}`);
}
function verifyProductionContactScatter(d,label){
  const count=Math.round(d[CONTACT_DIAG.count]),force=d[CONTACT_DIAG.force];
  const incident=d[CONTACT_DIAG.incident],zsum=d[CONTACT_DIAG.zsum];
  check(count>=1&&count<=3,`${label}: actual string count ${count}`);
  check(Number.isFinite(force)&&force>=0&&zsum>0,`${label}: valid measured contact force/impedance`);
  let sumZ=0,weighted=0,wavePower=0,waveMagnitudePower=0;
  const delta=force/(2*zsum);
  for(let i=0;i<count;i++){
    const base=CONTACT_DIAG.stringBase+i*CONTACT_DIAG.stringStride;
    const zi=d[base],zb=d[base+1],a=d[base+2],b=d[base+3],outA=d[base+4],outB=d[base+5];
    check(zi>0&&zb>0,`${label}: positive production impedance for string ${i}`);
    sumZ+=zi;weighted+=zi*(a+b);
    near(outA,b+delta,3.0e-5,2.0e-9,`${label}: string ${i} out_a impulse`);
    near(outB,a+delta,3.0e-5,2.0e-9,`${label}: string ${i} out_b impulse`);
    const allocatedForceA=force*zi/zsum;
    const allocatedForceB=force*zi/zsum;
    const forceRoundoffA=2*FLOAT_EPSILON*zi*(Math.abs(outA)+Math.abs(b))+
      4*FLOAT_EPSILON*Math.abs(allocatedForceA)+1.0e-10;
    const forceRoundoffB=2*FLOAT_EPSILON*zi*(Math.abs(outB)+Math.abs(a))+
      4*FLOAT_EPSILON*Math.abs(allocatedForceB)+1.0e-10;
    near(2*zi*(outA-b),allocatedForceA,2.0e-5,forceRoundoffA,
      `${label}: string ${i} measured out_a force allocation`);
    near(2*zi*(outB-a),allocatedForceB,2.0e-5,forceRoundoffB,
      `${label}: string ${i} measured out_b force allocation`);
    const waveMagnitude=zi*(outA*outA+outB*outB+a*a+b*b);
    waveMagnitudePower+=waveMagnitude;
    wavePower+=zi*(outA*outA+outB*outB-a*a-b*b);
  }
  near(sumZ,zsum,2.0e-5,2.0e-8,`${label}: summed impedance`);
  near(weighted/zsum,incident,3.0e-5,2.0e-8,`${label}: measured full incident velocity`);
  const expectedWavePower=force*(incident+force/(2*zsum));
  check(Math.abs(wavePower-expectedWavePower)<=
      8*FLOAT_EPSILON*waveMagnitudePower+1.0e-10,
    `${label}: actual scattered-wave power mismatch actual=${wavePower} `+
      `expected=${expectedWavePower} floatBound=${8*FLOAT_EPSILON*waveMagnitudePower+1.0e-10}`);
  near(d[CONTACT_DIAG.portVelocity],incident+force/(2*zsum),3.0e-5,2.0e-8,
    `${label}: actual contact port velocity`);
}
function verifyProductionBridge(d,label){
  const count=Math.round(d[CONTACT_DIAG.count]),zb=d[CONTACT_DIAG.bridgeZ];
  const mobility=d[CONTACT_DIAG.bridgeMobility];
  const vBoard=d[CONTACT_DIAG.boardVelocity],vBridge=d[CONTACT_DIAG.bridgeVelocity];
  const force=d[CONTACT_DIAG.bridgeForce];
  check(count>=1&&count<=3&&zb>0&&mobility>0,
    `${label}: actual bridge inputs are valid`);
  let zsum=0,weighted=0,stringPower=0;
  for(let i=0;i<count;i++){
    const base=CONTACT_DIAG.stringBase+i*CONTACT_DIAG.stringStride;
    const zi=d[base+1],atBridge=d[base+6];
    check(zi>0,`${label}: positive bridge impedance ${i}`);
    zsum+=zi;weighted+=zi*atBridge;
  }
  const expectedEffectiveImpedance=zsum/mobility;
  const expectedVelocity=(2*weighted+expectedEffectiveImpedance*vBoard)/
    (zsum+expectedEffectiveImpedance);
  const expectedForce=zb*(vBridge-vBoard);
  for(let i=0;i<count;i++){
    const base=CONTACT_DIAG.stringBase+i*CONTACT_DIAG.stringStride;
    const zi=d[base+1],atBridge=d[base+6],reflected=d[base+CONTACT_DIAG.stringReflected];
    near(reflected,vBridge-atBridge,3.0e-5,2.0e-8,
      `${label}: measured pre-termination reflection ${i}`);
    stringPower+=zi*(atBridge*atBridge-reflected*reflected);
  }
  const portPower=force*vBridge,boardReturnPower=force*vBoard;
  near(d[CONTACT_DIAG.bridgeZsum],zsum,2.0e-5,2.0e-8,`${label}: bridge impedance sum`);
  near(zb,expectedEffectiveImpedance,3.0e-5,2.0e-8,
    `${label}: normalized mobility maps to effective impedance`);
  near(vBridge,expectedVelocity,3.0e-5,2.0e-8,`${label}: production bridge velocity`);
  near(force,expectedForce,3.0e-5,2.0e-8,`${label}: production bridge force`);
  near(stringPower,portPower,1.0e-3,1.0e-10,`${label}: actual pre-termination string power`);
  near(portPower,force*force/zb+boardReturnPower,1.0e-3,1.0e-10,
    `${label}: actual bridge/board-return power split`);
  return {vBoard,force,boardReturnPower,stringPower,mobility,effectiveImpedance:zb};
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
const hasContactDiagnostics=contactDebugReady(probe);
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

// Legato retarget/retrigger and reset stay finite in their own monophonic fixture.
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
    h.e.soraoto_plugin_stop_processing();
    h.e.soraoto_plugin_reset();
    h.e.soraoto_plugin_start_processing();
    if(typeof h.e.soraoto_supersynth_active_voice_count==='function')
      check((h.e.soraoto_supersynth_active_voice_count()>>>0)===0,'reset retained active voices');
  }finally{h.close();}
}

// The 33rd poly note must replace a real occupied voice and initialize a new
// hammer state. Legato coverage above is deliberately isolated from stealing.
{
  const h=makeHarness(),fresh=makeHarness();
  try{
    prepareGrand(h,{hardness:.15});prepareGrand(fresh,{hardness:.92});
    h.setPlain('voice_mode','poly');fresh.setPlain('voice_mode','poly');
    const events=[];
    for(let i=0;i<32;i++)events.push({kind:1,noteId:100+i,pitch:36+(i%48),velocity:.7,offset:0});
    capture(h,1,events);
    if(hasDiagnostics){
      check((h.e.soraoto_supersynth_active_voice_count()>>>0)===32,
        'poly fixture must occupy all 32 voices before stealing');
      check(hasContactDiagnostics,'voice-steal proof requires contact-state diagnostics');
      const before=Array.from({length:32},(_,i)=>{
        const state=contactVoice(h,100+i);
        check(state.active===1&&state.contact===1&&state.force>0&&state.compression>0,
          `voice ${100+i} must hold a live hammer state before stealing`);
        return state;
      });
      h.setPlain('piano_hammer_hardness',.92);
      capture(h,1,[{kind:1,noteId:132,pitch:60,velocity:.84,offset:0}]);
      const newState=contactVoice(h,132);
      check((h.e.soraoto_supersynth_active_voice_count()>>>0)===32&&
        newState.active===1&&newState.contact===1&&
        newState.force>0&&newState.compression>0,
        '33rd poly strike must initialize a live stolen voice');
      const removed=before.filter(x=>
        h.e.soraoto_supersynth_grand_contact_voice_index_for_note(x.id)<0);
      check(removed.length===1,
        'one previously occupied voice must actually be stolen');
      const reused=before.find(x=>x.index===newState.index);
      check(reused!==undefined,
        'new note must reuse one of the previously occupied voice slots');
      check(h.e.soraoto_supersynth_grand_contact_voice_index_for_note(reused.id)<0&&
        removed[0].index===reused.index,
        'the new strike must replace the identity formerly occupying its reused slot');
      capture(fresh,1,[{kind:1,noteId:999,pitch:60,velocity:.84,offset:0}]);
      const clean=contactVoice(fresh,999);
      for(const field of ['hardness','velocity','compression','force'])
        near(newState[field],clean[field],3.0e-5,2.0e-8,`stolen voice reset ${field}`);
      check((h.e.soraoto_supersynth_guard_hit_count()>>>0)===0,
        'poly voice stealing must not hit a numeric guard');
      check((fresh.e.soraoto_supersynth_guard_hit_count()>>>0)===0,
        'fresh poly strike must not hit a numeric guard');
    }else{
      const events2=[];
      for(let i=0;i<32;i++)events2.push({kind:1,noteId:200+i,pitch:36+(i%48),velocity:.7,offset:0});
      capture(fresh,1,events2);
      capture(h,1,[{kind:1,noteId:132,pitch:60,velocity:.84,offset:0}]);
      capture(fresh,1,[{kind:1,noteId:999,pitch:60,velocity:.84,offset:0}]);
    }
  }finally{h.close();fresh.close();}
}

// A mid-contact UI edit cannot change the frozen felt; the next strike uses it.
if(hasContactDiagnostics){
  const a=makeHarness(),b=makeHarness();
  try{
    prepareGrand(a,{hardness:.15});prepareGrand(b,{hardness:.15});
    a.setPlain('voice_mode','poly');b.setPlain('voice_mode','poly');
    capture(a,1,[{kind:1,noteId:1,pitch:60,velocity:.84,offset:0}]);
    capture(b,1,[{kind:1,noteId:1,pitch:60,velocity:.84,offset:0}]);
    for(let i=0;i<8;i++){capture(a,1);capture(b,1);}
    const beforeA=contactVoice(a,1),beforeB=contactVoice(b,1);
    for(const s of [beforeA,beforeB])
      check(s.contact===1&&s.force>0&&s.compression>0,
        'hardness edit must begin from observed active contact with nonzero force');
    near(beforeA.force,beforeB.force,1.0e-7,1.0e-10,'pre-edit contact force');
    near(beforeA.compression,beforeB.compression,1.0e-7,1.0e-10,'pre-edit compression');
    a.setPlain('piano_hammer_hardness',.92);
    let separated=false;
    for(let i=0;i<512;i++){
      const xa=capture(a,1),xb=capture(b,1),sa=contactVoice(a,1),sb=contactVoice(b,1);
      near(sa.hardness,sb.hardness,1.0e-7,1.0e-10,
        'frozen hardness must not follow the live UI parameter');
      near(sa.force,sb.force,2.0e-6,1.0e-9,'frozen-contact force');
      near(sa.compression,sb.compression,2.0e-6,1.0e-10,'frozen-contact compression');
      near(sa.velocity,sb.velocity,2.0e-6,1.0e-9,'frozen-contact hammer velocity');
      check(rmsDifference(xa[0],xb[0])<1.0e-8&&rmsDifference(xa[1],xb[1])<1.0e-8,
        'hardness edit changed output before the original contact separated');
      if(sa.contact===0){
        check(sa.force>0&&sa.compression===0,
          'terminal separation must retain its nonzero force impulse');
        separated=true;break;
      }
    }
    check(separated,'observed contact did not reach terminal separation');
    capture(a,1,[{kind:2,noteId:1,pitch:60,velocity:0,offset:0}]);
    capture(b,1,[{kind:2,noteId:1,pitch:60,velocity:0,offset:0}]);
    capture(a,1,[{kind:1,noteId:2,pitch:60,velocity:.84,offset:0}]);
    capture(b,1,[{kind:1,noteId:2,pitch:60,velocity:.84,offset:0}]);
    const nextA=contactVoice(a,2),nextB=contactVoice(b,2);
    check(nextA.hardness>nextB.hardness+.1&&nextA.contact===1&&nextB.contact===1,
      'the next strike must use the edited hardness');
    check(nextA.force>0&&nextB.force>0,'following strikes must start with nonzero contact force');
  }finally{a.close();b.close();}
}

// These test-only snapshots read the actual engine-9 gather/scatter and
// pre-termination bridge path. The same cases run in SIMD and forced-scalar
// diagnostic WASM; the production release exposes no diagnostic exports.
if(hasContactDiagnostics){
  for(const [pitch,expectedCount] of [[30,1],[40,2],[60,3]]){
    const h=makeHarness();
    try{
      prepareGrand(h);h.setPlain('voice_mode','poly');
      capture(h,1,[{kind:1,noteId:40+pitch,pitch,velocity:.84,offset:0}]);
      const d=contactDiag(h);
      check(Math.round(d[CONTACT_DIAG.count])===expectedCount,
        `MIDI ${pitch} production path must have ${expectedCount} active strings`);
      check(d[CONTACT_DIAG.active]===1&&d[CONTACT_DIAG.force]>0,
        `MIDI ${pitch} must exercise an active nonzero-force collision`);
      verifyProductionContactScatter(d,`MIDI ${pitch} contact junction`);
    }finally{h.close();}
  }

  // Observe the terminal separation sample, not a separately reconstructed
  // scatter equation, and verify its final force remains in both outgoing waves.
  {
    const h=makeHarness();
    try{
      prepareGrand(h);h.setPlain('voice_mode','poly');
      capture(h,1,[{kind:1,noteId:77,pitch:60,velocity:.84,offset:0}]);
      let state=contactVoice(h,77),d=contactDiag(h),terminal=false;
      for(let i=0;i<4096;i++){
        if(state.contact===0&&state.force>0){
          check(d[CONTACT_DIAG.active]===0&&d[CONTACT_DIAG.force]>0,
            'separated production contact must retain its terminal impulse');
          verifyProductionContactScatter(d,'terminal separation impulse');
          terminal=true;break;
        }
        capture(h,1);state=contactVoice(h,77);d=contactDiag(h);
      }
      check(terminal,'production contact did not expose a nonzero terminal separation sample');
    }finally{h.close();}
  }

  // Wait for a nonzero measured board return and verify the production bridge
  // solve and local pre-termination power identity for 1/2/3 string groups.
  for(const [pitch,expectedCount] of [[30,1],[40,2],[60,3]]){
    const h=makeHarness();
    try{
      prepareGrand(h);h.setPlain('voice_mode','poly');
      capture(h,BLOCK,[{kind:1,noteId:88+pitch,pitch,velocity:.84,offset:0}]);
      let snapshot=null;
      for(let i=0;i<256;i++){
        const d=contactDiag(h);
        if(Math.round(d[CONTACT_DIAG.count])===expectedCount&&
           Math.abs(d[CONTACT_DIAG.boardVelocity])>1.0e-9&&
           Math.abs(d[CONTACT_DIAG.bridgeForce])>1.0e-9){snapshot=d;break;}
        capture(h,BLOCK);
      }
      check(snapshot!==null,
        `MIDI ${pitch} production bridge diagnostic never observed board return`);
      const observed=verifyProductionBridge(snapshot,`MIDI ${pitch} bridge junction`);
      check(Math.abs(observed.vBoard)>1.0e-9&&Number.isFinite(observed.boardReturnPower),
        `MIDI ${pitch} bridge diagnostic must measure actual board return`);
    }finally{h.close();}
  }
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
  diagnosticBuild:hasDiagnostics,productionJunctionDiagnostics:hasContactDiagnostics,
  syntheticFrames:8192,scalarDiff,releaseDiff,
  ablationSummary,boardSourceSeparation,syntheticNsPerFrame:elapsedNs/8192,
  baselineComparison,pitchAndDecay}));
