'use strict';

const path=require('node:path');
const assert=require('node:assert/strict');
const {PluginHarness}=require('../../../../../test/helpers/plugin-harness.cjs');
const {analyzeBroadModalFamily,analyzeIntegerModalSequence,midiToHz}=require('./piano-pitch-estimator.cjs');

const ROOT=path.resolve(__dirname,'../../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128;
const PITCH_CASES=[{pitch:30,stringCount:1},{pitch:40,stringCount:2},{pitch:60,stringCount:3}];
const SAMPLE_RATES=[44100,48000,96000,192000];
const BUILD_DIRS={
  simd:process.env.SORAOTO_WASM_SIMD_BUILD_DIR,
  scalar:process.env.SORAOTO_WASM_SCALAR_BUILD_DIR
};

function configure(h){
  h.applyPreset('concert_grand');
  for(const [name,value] of Object.entries({engine_model:'concert_grand',
    piano_hammer_noise:0,piano_hammer_hardness:.2,piano_string_damping:0,
    piano_string_unison:0,piano_inharmonicity:0,piano_sympathetic:0,
    voice_drift:0,lfo1_pitch:0,chorus_mix:0,oversample:'x1',
    dynamic_voice_limit:false,polyphony_limit:32}))h.setPlain(name,value);
}

function render(h,pitch,sampleRate){
  const frames=Math.floor(sampleRate*1.6),left=new Float32Array(frames),right=new Float32Array(frames);
  let offset=0,peak=0;
  while(offset<frames){
    const size=Math.min(BLOCK,frames-offset);
    const events=offset===0?[{kind:1,noteId:1,pitch,velocity:.82,offset:0}]:[];
    const out=h.process(size,{events})[0];
    left.set(out[0],offset);right.set(out[1],offset);
    for(let i=0;i<size;i++){
      assert.ok(Number.isFinite(out[0][i])&&Number.isFinite(out[1][i]),
        `nonfinite sample at pitch ${pitch}, ${sampleRate} Hz`);
      peak=Math.max(peak,Math.abs(out[0][i]),Math.abs(out[1][i]));
    }
    offset+=size;
  }
  assert.ok(peak>1e-8,`silent final output at pitch ${pitch}, ${sampleRate} Hz`);
  const expectedF0=midiToHz(pitch);
  const family=analyzeBroadModalFamily(left,right,{sampleRate,
    expectedF0,startMs:60,endMs:1200,maxOrder:8,onsetIndex:0});
  assert.notEqual(family.result,'MEASUREMENT_INVALID',
    `broad modal analysis invalid at pitch ${pitch}, ${sampleRate} Hz`);
  const sequence=analyzeIntegerModalSequence(left,right,{sampleRate,
    expectedF0,startMs:60,endMs:1500,modeCount:8,tolerance:.01,onsetIndex:0});
  assert.equal(sequence.result,'INTEGER_MODAL_SEQUENCE',
    `MIDI ${pitch} at ${sampleRate} Hz: first-eight mode errors `+
    JSON.stringify(sequence.modes.map(mode=>mode.relativeError)));
  return {left,right,peak,family,sequence};
}

function runBuild(label,buildDir){
  if(!buildDir)throw new Error(`SORAOTO_WASM_${label.toUpperCase()}_BUILD_DIR is required`);
  const results=[];
  for(const sampleRate of SAMPLE_RATES){
    for(const {pitch,stringCount} of PITCH_CASES){
      const previous=process.env.SORAOTO_WASM_BUILD_DIR;
      process.env.SORAOTO_WASM_BUILD_DIR=path.resolve(buildDir);
      const h=new PluginHarness(ROOT,FILE,{sampleRate,maxFrames:BLOCK});
      try{
        configure(h);
        const guardBefore=typeof h.e.soraoto_supersynth_guard_hit_count==='function'
          ?h.e.soraoto_supersynth_guard_hit_count()>>>0:null;
        const rendered=render(h,pitch,sampleRate);
        if(guardBefore!==null)assert.equal(h.e.soraoto_supersynth_guard_hit_count()>>>0,guardBefore,
          `${label} MIDI ${pitch} at ${sampleRate} Hz hit a numeric guard`);
        if(typeof h.e.soraoto_supersynth_grand_contact_diagnostic==='function')
          assert.equal(Math.round(h.e.soraoto_supersynth_grand_contact_diagnostic(0)),stringCount,
            `${label} MIDI ${pitch} must exercise ${stringCount} active strings`);
        assert.ok(rendered.family.half_integer_to_strongest_integer_db<=-24,
          `${label} MIDI ${pitch} at ${sampleRate} Hz: half-integer family is `+
          `${rendered.family.half_integer_to_strongest_integer_db.toFixed(2)} dB `+
          'relative to the strongest integer-family component (required <= -24 dB)');
        results.push({pitch,stringCount,sampleRate,peak:rendered.peak,
          maxFirstEightRelativeError:Math.max(...rendered.sequence.modes.map(mode=>mode.relativeError)),
          halfIntegerToStrongestIntegerDb:rendered.family.half_integer_to_strongest_integer_db});
      }finally{
        h.close();
        if(previous===undefined)delete process.env.SORAOTO_WASM_BUILD_DIR;
        else process.env.SORAOTO_WASM_BUILD_DIR=previous;
      }
    }
  }
  return results;
}

const simd=runBuild('simd',BUILD_DIRS.simd);
const scalar=runBuild('scalar',BUILD_DIRS.scalar);
for(let i=0;i<simd.length;i++){
  const a=simd[i],b=scalar[i];
  assert.equal(a.pitch,b.pitch);
  assert.equal(a.sampleRate,b.sampleRate);
  assert.ok(a.halfIntegerToStrongestIntegerDb<=-24&&b.halfIntegerToStrongestIntegerDb<=-24);
  assert.ok(Math.abs(a.halfIntegerToStrongestIntegerDb-
    b.halfIntegerToStrongestIntegerDb)<=2,
    `scalar/SIMD modal ratio differs by more than 2 dB for MIDI ${a.pitch} at ${a.sampleRate} Hz`);
}

console.log(JSON.stringify({pass:true,builds:{simd:BUILD_DIRS.simd,scalar:BUILD_DIRS.scalar},
  pitchCases:PITCH_CASES,sampleRates:SAMPLE_RATES,cases:simd.length+scalar.length,
  simd,scalar}));
