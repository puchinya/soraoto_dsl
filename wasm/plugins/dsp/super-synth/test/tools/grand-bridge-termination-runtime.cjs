'use strict';

const path=require('node:path');
const assert=require('node:assert/strict');
const {PluginHarness}=require('../../../../../test/helpers/plugin-harness.cjs');
const {analyzeBroadModalFamily,analyzeIntegerModalSequence,midiToHz}=require('./piano-pitch-estimator.cjs');

const ROOT=path.resolve(__dirname,'../../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128;
const PITCH_CASES=[{pitch:30,stringCount:1},{pitch:36,stringCount:2},
  {pitch:60,stringCount:3},{pitch:84,stringCount:3}];
const SAMPLE_RATES=[44100,48000,96000,192000];
const TRACE={stringCount:0,incident0:1,incident1:2,incident2:3,
  reflected0:4,reflected1:5,reflected2:6,bridgeVelocity:7,bridgeForce:8,boardVelocity:9};
const BUILD_DIRS={
  simd:process.env.SORAOTO_WASM_SIMD_BUILD_DIR,
  scalarDiagnostic:process.env.SORAOTO_WASM_SCALAR_DIAGNOSTIC_BUILD_DIR,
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

function render(h,pitch,sampleRate,{trace=false,stringCount=0}={}){
  const frames=Math.floor(sampleRate*1.6),left=new Float32Array(frames),right=new Float32Array(frames);
  const waveguide=trace?new Float32Array(frames):null;
  let offset=0,peak=0;
  while(offset<frames){
    const size=Math.min(BLOCK,frames-offset);
    const events=offset===0?[{kind:1,noteId:1,pitch,velocity:.82,offset:0}]:[];
    if(trace)h.e.soraoto_supersynth_grand_contact_trace_reset();
    const out=h.process(size,{events})[0];
    left.set(out[0],offset);right.set(out[1],offset);
    for(let i=0;i<size;i++){
      assert.ok(Number.isFinite(out[0][i])&&Number.isFinite(out[1][i]),
        `nonfinite sample at pitch ${pitch}, ${sampleRate} Hz`);
      peak=Math.max(peak,Math.abs(out[0][i]),Math.abs(out[1][i]));
    }
    if(trace){
      const traceCount=h.e.soraoto_supersynth_grand_contact_trace_count()>>>0;
      assert.equal(traceCount,size,
        `MIDI ${pitch} at ${sampleRate} Hz must expose every production waveguide sample`);
      for(let i=0;i<traceCount;i++){
        const activeCount=Math.round(h.e.soraoto_supersynth_grand_contact_trace_value(i,TRACE.stringCount));
        assert.equal(activeCount,stringCount,`MIDI ${pitch} waveguide trace active-string count`);
        const incident=h.e.soraoto_supersynth_grand_contact_trace_value(i,TRACE.incident0);
        assert.ok(Number.isFinite(incident),`MIDI ${pitch} waveguide incident trace must be finite`);
        waveguide[offset+i]=incident;
      }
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
    JSON.stringify(sequence.modes.map(({mode,relativeError,prominenceDb,relativePeakDb})=>
      ({mode,relativeError,prominenceDb,relativePeakDb}))));
  let waveguideSequence=null;
  if(trace){
    waveguideSequence=analyzeIntegerModalSequence(waveguide,waveguide,{sampleRate,
      expectedF0,startMs:60,endMs:1500,modeCount:8,tolerance:.01,onsetIndex:0});
    assert.equal(waveguideSequence.result,'INTEGER_MODAL_SEQUENCE',
      `MIDI ${pitch} at ${sampleRate} Hz: production waveguide first-eight errors `+
      JSON.stringify(waveguideSequence.modes.map(({mode,relativeError,prominenceDb,relativePeakDb})=>
        ({mode,relativeError,prominenceDb,relativePeakDb}))));
  }
  return {left,right,peak,family,sequence,waveguideSequence};
}

function requireDiagnosticExports(h,label){
  for(const name of ['soraoto_supersynth_guard_hit_count',
    'soraoto_supersynth_active_voice_count',
    'soraoto_supersynth_grand_contact_diagnostic',
    'soraoto_supersynth_grand_contact_trace_reset',
    'soraoto_supersynth_grand_contact_trace_count',
    'soraoto_supersynth_grand_contact_trace_value'])
    assert.equal(typeof h.e[name],'function',`${label} diagnostic export ${name} is required`);
}

function runBuild(label,buildDir,{diagnostic=false}={}){
  if(!buildDir)throw new Error(`SORAOTO_WASM_${label.toUpperCase()}_BUILD_DIR is required`);
  const results=[];
  for(const sampleRate of SAMPLE_RATES){
    for(const {pitch,stringCount} of PITCH_CASES){
      const previous=process.env.SORAOTO_WASM_BUILD_DIR;
      process.env.SORAOTO_WASM_BUILD_DIR=path.resolve(buildDir);
      const h=new PluginHarness(ROOT,FILE,{sampleRate,maxFrames:BLOCK});
      try{
        if(diagnostic)requireDiagnosticExports(h,label);
        configure(h);
        const guardBefore=diagnostic?h.e.soraoto_supersynth_guard_hit_count()>>>0:null;
        if(diagnostic){
          assert.equal(guardBefore,0,`${label} fresh diagnostic build must start with zero guards`);
          assert.equal(h.e.soraoto_supersynth_active_voice_count()>>>0,0,
            `${label} fresh diagnostic build must start with zero active voices`);
        }
        const rendered=render(h,pitch,sampleRate,{trace:diagnostic,stringCount});
        if(diagnostic){
          assert.equal(h.e.soraoto_supersynth_guard_hit_count()>>>0,0,
            `${label} MIDI ${pitch} at ${sampleRate} Hz hit a numeric guard`);
          assert.equal(h.e.soraoto_supersynth_active_voice_count()>>>0,1,
            `${label} MIDI ${pitch} at ${sampleRate} Hz must retain one active voice`);
          assert.equal(Math.round(h.e.soraoto_supersynth_grand_contact_diagnostic(0)),stringCount,
            `${label} MIDI ${pitch} must exercise ${stringCount} active strings`);
        }
        assert.ok(rendered.family.half_integer_to_strongest_integer_db<=-24,
          `${label} MIDI ${pitch} at ${sampleRate} Hz: half-integer family is `+
          `${rendered.family.half_integer_to_strongest_integer_db.toFixed(2)} dB `+
          'relative to the strongest integer-family component (required <= -24 dB)');
        results.push({pitch,stringCount,sampleRate,peak:rendered.peak,
          maxFirstEightRelativeError:Math.max(...rendered.sequence.modes.map(mode=>mode.relativeError)),
          waveguideMaxFirstEightRelativeError:rendered.waveguideSequence
            ?Math.max(...rendered.waveguideSequence.modes.map(mode=>mode.relativeError)):null,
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

function verifyActualBridgeReflections(label,buildDir){
  const buildVariable=label==='scalarDiagnostic'
    ?'SORAOTO_WASM_SCALAR_DIAGNOSTIC_BUILD_DIR'
    :`SORAOTO_WASM_${label.toUpperCase()}_BUILD_DIR`;
  if(!buildDir)throw new Error(`${buildVariable} is required`);
  const previous=process.env.SORAOTO_WASM_BUILD_DIR;
  process.env.SORAOTO_WASM_BUILD_DIR=path.resolve(buildDir);
  const h=new PluginHarness(ROOT,FILE,{sampleRate:48000,maxFrames:BLOCK});
  try{
    requireDiagnosticExports(h,label);
    configure(h);
    assert.equal(h.e.soraoto_supersynth_guard_hit_count()>>>0,0,
      `${label} fresh reflection fixture must start with zero guards`);
    assert.equal(h.e.soraoto_supersynth_active_voice_count()>>>0,0,
      `${label} fresh reflection fixture must start with zero active voices`);
    let measured=null;
    for(let block=0;block<32;block++){
      h.e.soraoto_supersynth_grand_contact_trace_reset();
      const out=h.process(BLOCK,{events:block===0?[
        {kind:1,noteId:60,pitch:60,velocity:.82,offset:0}]:[]})[0];
      for(const channel of out)for(const value of channel)
        assert.ok(Number.isFinite(value),`${label} MIDI 60 reflection fixture output must be finite`);
      assert.equal(h.e.soraoto_supersynth_grand_contact_trace_count()>>>0,BLOCK,
        `${label} reflection fixture must expose each production waveguide sample`);
      assert.equal(h.e.soraoto_supersynth_active_voice_count()>>>0,1,
        `${label} MIDI 60 reflection fixture must retain exactly one active voice`);
      let nonzeroReflection=false;
      for(let frame=0;frame<BLOCK;frame++){
        const count=Math.round(h.e.soraoto_supersynth_grand_contact_trace_value(frame,TRACE.stringCount));
        assert.equal(count,3,`${label} MIDI 60 trace must report three active strings`);
        const bridgeVelocity=h.e.soraoto_supersynth_grand_contact_trace_value(frame,TRACE.bridgeVelocity);
        for(let string=0;string<count;string++){
          const incident=h.e.soraoto_supersynth_grand_contact_trace_value(frame,TRACE[`incident${string}`]);
          const reflected=h.e.soraoto_supersynth_grand_contact_trace_value(frame,TRACE[`reflected${string}`]);
          assert.ok(Number.isFinite(incident)&&Number.isFinite(reflected),
            `${label} MIDI 60 actual pre-termination wave capture must be finite`);
          const expected=bridgeVelocity-incident;
          const tolerance=2.0e-8+3.0e-5*Math.max(Math.abs(reflected),Math.abs(expected));
          assert.ok(Math.abs(reflected-expected)<=tolerance,
            `${label} MIDI 60 measured reflection ${string} mismatch: actual=${reflected} expected=${expected}`);
          if(Math.abs(incident)+Math.abs(reflected)>1.0e-8)nonzeroReflection=true;
        }
      }
      const diag=Array.from({length:40},(_,field)=>
        h.e.soraoto_supersynth_grand_contact_diagnostic(field));
      if(Math.round(diag[0])===3&&Math.abs(diag[6])>1.0e-9&&Math.abs(diag[7])>1.0e-9
        &&nonzeroReflection)measured={diag,traceFrame:BLOCK-1};
      if(measured)break;
    }
    assert.ok(measured,`${label} MIDI 60 did not expose a nonzero actual pre-termination reflection`);
    const {diag,traceFrame}=measured;
    let stringPower=0,waveMagnitude=0;
    for(let string=0;string<3;string++){
      const base=16+string*8,zi=diag[base+1],incident=diag[base+6],reflected=diag[base+7];
      const tracedIncident=h.e.soraoto_supersynth_grand_contact_trace_value(traceFrame,
        TRACE[`incident${string}`]);
      const tracedReflected=h.e.soraoto_supersynth_grand_contact_trace_value(traceFrame,
        TRACE[`reflected${string}`]);
      assert.ok(zi>0,`${label} MIDI 60 actual string bridge impedance must be positive`);
      assert.ok(Math.abs(incident-tracedIncident)<=2.0e-8+3.0e-5*Math.abs(incident),
        `${label} diagnostic snapshot must reuse the actual incident wave capture`);
      assert.ok(Math.abs(reflected-tracedReflected)<=2.0e-8+3.0e-5*Math.abs(reflected),
        `${label} diagnostic snapshot must reuse the actual reflected wave capture`);
      stringPower+=zi*(incident*incident-reflected*reflected);
      waveMagnitude+=zi*(incident*incident+reflected*reflected);
    }
    const bridgePower=diag[7]*diag[6];
    assert.ok(Math.abs(stringPower-bridgePower)<=1.0e-3*Math.max(Math.abs(stringPower),
      Math.abs(bridgePower))+8*2**-23*waveMagnitude+1.0e-10,
      `${label} actual waveguide reflection power must match the bridge port`);
    assert.equal(h.e.soraoto_supersynth_guard_hit_count()>>>0,0,
      `${label} actual reflection fixture must finish with zero guards`);
    assert.equal(h.e.soraoto_supersynth_active_voice_count()>>>0,1,
      `${label} actual reflection fixture final active voice count`);
    return {buildDir:path.resolve(buildDir),pitch:60,stringCount:3,traceFrames:BLOCK,
      stringPower,bridgePower,guardHits:0,activeVoices:1};
  }finally{
    h.close();
    if(previous===undefined)delete process.env.SORAOTO_WASM_BUILD_DIR;
    else process.env.SORAOTO_WASM_BUILD_DIR=previous;
  }
}

const diagnostic=runBuild('simd',BUILD_DIRS.simd,{diagnostic:true});
const scalarDiagnostic=runBuild('scalarDiagnostic',BUILD_DIRS.scalarDiagnostic,{diagnostic:true});
const reflectionProbes=[
  verifyActualBridgeReflections('simd',BUILD_DIRS.simd),
  verifyActualBridgeReflections('scalarDiagnostic',BUILD_DIRS.scalarDiagnostic)
];
const release=runBuild('scalar',BUILD_DIRS.scalar);
const releaseComparison=[];
for(let i=0;i<diagnostic.length;i++){
  const a=diagnostic[i],b=release[i];
  assert.equal(a.pitch,b.pitch);
  assert.equal(a.sampleRate,b.sampleRate);
  assert.ok(a.halfIntegerToStrongestIntegerDb<=-24&&b.halfIntegerToStrongestIntegerDb<=-24);
  assert.ok(Math.abs(a.halfIntegerToStrongestIntegerDb-
    b.halfIntegerToStrongestIntegerDb)<=2,
    `scalar/SIMD modal ratio differs by more than 2 dB for MIDI ${a.pitch} at ${a.sampleRate} Hz`);
  releaseComparison.push({pitch:a.pitch,sampleRate:a.sampleRate,
    diagnosticModeError:a.maxFirstEightRelativeError,
    releaseModeError:b.maxFirstEightRelativeError,
    halfIntegerRatioDeltaDb:a.halfIntegerToStrongestIntegerDb-b.halfIntegerToStrongestIntegerDb});
}

console.log(JSON.stringify({pass:true,pitchCases:PITCH_CASES,
  activeStringCounts:PITCH_CASES.map(({pitch,stringCount})=>({pitch,stringCount})),
  sampleRates:SAMPLE_RATES,
  combinedDiagnosticAndReleaseCases:diagnostic.length+scalarDiagnostic.length+release.length,
  diagnosticMatrix:{buildDir:BUILD_DIRS.simd,cases:diagnostic.length,results:diagnostic},
  scalarDiagnosticMatrix:{buildDir:BUILD_DIRS.scalarDiagnostic,
    cases:scalarDiagnostic.length,results:scalarDiagnostic},
  actualReflectionProbes:{cases:reflectionProbes.length,results:reflectionProbes},
  releaseComparison:{buildDir:BUILD_DIRS.scalar,cases:release.length,results:release,
    paired:releaseComparison}}));
