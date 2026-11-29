'use strict';

const path=require('node:path');
const assert=require('node:assert/strict');
const {PluginHarness}=require('../../../../../test/helpers/plugin-harness.cjs');

const ROOT=path.resolve(__dirname,'../../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128;
const PITCH_CASES=[{pitch:30,stringCount:1},{pitch:40,stringCount:2},{pitch:60,stringCount:3}];
const DIAG={count:0,force:1,active:2,incident:3,zsum:4,portVelocity:5,
  bridgeVelocity:6,bridgeForce:7,boardVelocity:8,effectiveImpedance:9,
  bridgeZsum:10,mobility:11,stringBase:16,stringStride:7};

function near(actual,expected,label){
  assert.ok(Number.isFinite(actual)&&Number.isFinite(expected),`${label} must be finite`);
  const tolerance=2.0e-4*Math.max(Math.abs(actual),Math.abs(expected))+2.0e-8;
  assert.ok(Math.abs(actual-expected)<=tolerance,
    `${label}: actual=${actual} expected=${expected} tolerance=${tolerance}`);
}

const buildDir=process.env.SORAOTO_WASM_STAGE3D_BUILD_DIR;
if(!buildDir)throw new Error('SORAOTO_WASM_STAGE3D_BUILD_DIR is required');
const results=[];
for(const {pitch,stringCount} of PITCH_CASES){
  const previous=process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR=path.resolve(buildDir);
  const h=new PluginHarness(ROOT,FILE,{sampleRate:48000,maxFrames:BLOCK});
  try{
    h.applyPreset('concert_grand');
    for(const [name,value] of Object.entries({engine_model:'concert_grand',piano_hammer_noise:0,
      piano_hammer_hardness:.2,voice_drift:0,lfo1_pitch:0,chorus_mix:0,oversample:'x1',
      dynamic_voice_limit:false,polyphony_limit:32}))h.setPlain(name,value);
    assert.equal(typeof h.e.soraoto_supersynth_grand_contact_diagnostic,'function',
      'Stage3D bridge diagnostics are required');
    const guardBefore=h.e.soraoto_supersynth_guard_hit_count()>>>0;
    let sample=null;
    for(let block=0;block<257;block++){
      const events=block===0?[{kind:1,noteId:100+pitch,pitch,velocity:.84,offset:0}]:[];
      const out=h.process(BLOCK,{events})[0];
      for(const channel of out)for(const value of channel)
        assert.ok(Number.isFinite(value),`MIDI ${pitch} generated a nonfinite sample`);
      const diag=Array.from({length:37},(_,field)=>
        h.e.soraoto_supersynth_grand_contact_diagnostic(field));
      if(Math.round(diag[DIAG.count])===stringCount&&Math.abs(diag[DIAG.boardVelocity])>1.0e-9
        &&Math.abs(diag[DIAG.bridgeForce])>1.0e-9){sample=diag;break;}
    }
    assert.ok(sample,`MIDI ${pitch} did not expose a nonzero Stage3D board-return sample`);
    assert.equal(h.e.soraoto_supersynth_guard_hit_count()>>>0,guardBefore,
      `MIDI ${pitch} Stage3D bridge sample hit a numeric guard`);
    const count=Math.round(sample[DIAG.count]);
    const mobility=sample[DIAG.mobility],effectiveZ=sample[DIAG.effectiveImpedance];
    const vBoard=sample[DIAG.boardVelocity],vBridge=sample[DIAG.bridgeVelocity];
    const force=sample[DIAG.bridgeForce];
    let zsum=0,weighted=0,stringPower=0;
    for(let i=0;i<count;i++){
      const base=DIAG.stringBase+i*DIAG.stringStride;
      const zi=sample[base+1],incident=sample[base+6];
      assert.ok(zi>0,`MIDI ${pitch} string ${i} bridge impedance must be positive`);
      zsum+=zi;weighted+=zi*incident;
      const reflected=vBridge-incident;
      stringPower+=zi*(incident*incident-reflected*reflected);
    }
    near(sample[DIAG.bridgeZsum],zsum,`MIDI ${pitch} bridge impedance sum`);
    near(effectiveZ,zsum/mobility,`MIDI ${pitch} effective bridge impedance`);
    near(vBridge,(2*weighted+effectiveZ*vBoard)/(zsum+effectiveZ),
      `MIDI ${pitch} bridge velocity`);
    near(force,effectiveZ*(vBridge-vBoard),`MIDI ${pitch} bridge force`);
    near(stringPower,force*vBridge,`MIDI ${pitch} port power`);
    near(force*vBridge,force*force/effectiveZ+force*vBoard,
      `MIDI ${pitch} bridge/board power split`);
    results.push({pitch,stringCount,count,mobility,effectiveImpedance:effectiveZ,
      boardVelocity:vBoard,bridgeVelocity:vBridge,bridgeForce:force,
      guardHitsDuringDiagnostic:(h.e.soraoto_supersynth_guard_hit_count()>>>0)-guardBefore});
  }finally{
    h.close();
    if(previous===undefined)delete process.env.SORAOTO_WASM_BUILD_DIR;
    else process.env.SORAOTO_WASM_BUILD_DIR=previous;
  }
}
console.log(JSON.stringify({pass:true,buildDir:path.resolve(buildDir),results}));
