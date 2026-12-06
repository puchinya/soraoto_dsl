#!/usr/bin/env node
'use strict';

// Deterministically capture Engine-2 reference streams from the pinned pre-lifecycle build.
// This is a local WASM replay only; it does not contact the C08 store or render through Web Audio.
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const zlib=require('node:zlib');
const {PluginHarness,paramDef,normalize}=require('../../../../../../wasm/test/helpers/plugin-harness.cjs');

const ROOT=path.resolve(__dirname,'../../../../../../');
const FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128,TRAILING_BLOCKS=96,SAMPLE_RATE=48000;
const BASELINE_COMMIT='bcf34bb325bfd41f06e48b4b6dc73520b14526c1';
const LIFECYCLE_INTRODUCED_COMMIT='5e6a20d05de4bdbb7f8fa60db9d6d5f892de6a0f';
const controls=[
  ['piano_hammer_hardness',.15,.85],['piano_hammer_noise',.15,.85],
  ['piano_string_unison',.15,.85],['piano_inharmonicity',.15,.85],
  ['piano_soundboard_size',.15,.85]
];
function fail(message){throw new Error(message);}
function parseArgs(args){
  const values={};
  for(let i=0;i<args.length;i++){
    if(args[i]==='--mode'||args[i]==='--output')values[args[i].slice(2)]=args[++i];
    else fail(`unknown argument: ${args[i]}`);
  }
  if(!['scalar','simd'].includes(values.mode))fail('BLOCKED_ENGINE2_REFERENCE_MODE_REQUIRED');
  if(!values.output)fail('BLOCKED_ENGINE2_REFERENCE_OUTPUT_REQUIRED');
  if(!process.env.SORAOTO_WASM_BUILD_DIR)fail('BLOCKED_ENGINE2_REFERENCE_BUILD_DIR_REQUIRED');
  return values;
}
function sha256(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
function render(name,initialValue,updatedValue){
  const h=new PluginHarness(ROOT,FILE,{sampleRate:SAMPLE_RATE,maxFrames:BLOCK});
  try{
    h.applyPreset('soft_piano');
    for(const [key,value] of Object.entries({engine_model:'piano',voice_drift:0,
      voice_lfo_spread:0,voice_age_motion:0,voice_timbre_spread:0,
      voice_pan_spread:0,chorus_mix:0,oversample:'x1'}))h.setPlain(key,value);
    const def=paramDef(h.descriptor,name);
    if(!def)fail(`BLOCKED_ENGINE2_REFERENCE_PARAMETER:${name}`);
    h.setPlain(name,initialValue);
    h.process(BLOCK,{events:[{kind:1,noteId:9501,pitch:60,velocity:.82,offset:0}]});
    for(let i=0;i<4;i++)h.process(BLOCK,{});
    h.setPlain(name,updatedValue);
    const chunks=[];
    for(let i=0;i<TRAILING_BLOCKS;i++)chunks.push(h.process(BLOCK,{})[0]);
    const audio=[new Float32Array(TRAILING_BLOCKS*BLOCK),new Float32Array(TRAILING_BLOCKS*BLOCK)];
    for(let block=0;block<chunks.length;block++)for(let channel=0;channel<2;channel++)
      audio[channel].set(chunks[block][channel],block*BLOCK);
    return audio;
  }finally{h.close();}
}
function packInterleaved(audio){
  const out=Buffer.alloc(audio[0].length*8);
  for(let frame=0;frame<audio[0].length;frame++){
    out.writeFloatLE(audio[0][frame],frame*8);out.writeFloatLE(audio[1][frame],frame*8+4);
  }
  return out;
}

const args=parseArgs(process.argv.slice(2));
const wasmPath=path.join(path.resolve(process.env.SORAOTO_WASM_BUILD_DIR),FILE);
const wasm=fs.readFileSync(wasmPath),streams=[],payloads=[];
let offsetFrames=0;
for(const [name,initialValue,updatedValue] of controls){
  for(const [streamCase,value] of [['unchanged',initialValue],['changed',updatedValue]]){
    const audio=render(name,initialValue,value),packed=packInterleaved(audio);
    payloads.push(packed);
    streams.push({parameter:name,case:streamCase,initialValue,updatedValue:value,
      offsetFrames,frameCount:audio[0].length,channels:['left','right']});
    offsetFrames+=audio[0].length;
  }
}
const raw=Buffer.concat(payloads),compressed=zlib.gzipSync(raw,{level:9});
const output=path.resolve(args.output),manifestPath=output.replace(/\.f32le\.gz$/,'')+'.json';
fs.mkdirSync(path.dirname(output),{recursive:true});
fs.writeFileSync(output,compressed);
const manifest={schemaVersion:1,purpose:'PINNED_PRE_LIFECYCLE_ENGINE2_REFERENCE',
  baselineSourceCommit:BASELINE_COMMIT,lifecycleIntroducedAt:LIFECYCLE_INTRODUCED_COMMIT,
  mode:args.mode,sampleRate:SAMPLE_RATE,blockFrames:BLOCK,preUpdateBlocks:4,
  trailingBlocks:TRAILING_BLOCKS,note:{id:9501,pitch:60,velocity:.82},
  preset:'soft_piano',engine:'piano',controls:controls.map(([parameter,initialValue,updatedValue])=>
    ({parameter,initialValue,updatedValue})),streams,
  wasmSha256:sha256(wasm),uncompressedSha256:sha256(raw),compressedSha256:sha256(compressed),
  uncompressedBytes:raw.length,compressedBytes:compressed.length,
  numericalComparison:{sameModeMaxAbsoluteTolerance:1e-6,
    rationale:'The reference and current stream are replayed with matching scalar or SIMD build mode, same sample rate, block size, parameters, preset, event order, and toolchain family; 1e-6 is a float32-output tolerance and must be reported with observed maxima.'}};
fs.writeFileSync(manifestPath,`${JSON.stringify(manifest,null,2)}\n`);
process.stdout.write(JSON.stringify({mode:args.mode,wasmSha256:manifest.wasmSha256,
  uncompressedSha256:manifest.uncompressedSha256,compressedSha256:manifest.compressedSha256,
  streams:streams.length,frameCountPerStream:TRAILING_BLOCKS*BLOCK,
  output,manifestPath}));
