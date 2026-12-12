#!/usr/bin/env node
'use strict';

// Reads the pinned R13 AP4/AP6 comparison outputs from its private archive.
// This authenticates and reports archived claims; it does not reconstruct roots or matrices.
const crypto=require('node:crypto');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');

const INPUT_SHA256='7cd3a5a4e6f53c4f0c8c9eda1eb5cd9b139f50ea7f6787f322a5063851953823';
const OUTPUT_SHA256=Object.freeze({
  'results/ap4-final.json':'6e2a1d50d037cbe93fd83041145edda2a0446f130e242aa6cc71899321694a9a',
  'results/ap6-final.json':'88d13fa43b51fbd4e856065444dff8d71f6eed56ec0246f9212e05c8a1d4ac52',
  'results/summary/ap6-selection-basis.json':'9192a89e797caf39caa8b5b844f5cc38d7e92b6aa6d73ed5282d3750f13e2abc',
  'results/summary/bmap-ap4-ap6-comparison.csv':'d9e6687c79cac17303cce2983f1f251d10cc1b218f740a7934ed76ef181e46cf'
});
const PRESET_SNAPSHOT_SHA256='df80ba0cfb8a4f0c879335236f33bcb09393e1fd7053728ebd46419001cff6ba';
const AP4_DEFAULT_REPLAY_SHA256='5ad71528cbe6e2bb973b459512a033bbcef8a3091004663a37a71fa67a803c54';

function sha256(bytes){return crypto.createHash('sha256').update(bytes).digest('hex');}
function assert(condition,code){if(!condition)throw new Error(code);}
function canonical(value){
  if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;
  if(value&&typeof value==='object')return `{${Object.keys(value).sort()
    .map(key=>`${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
function parseArgs(args){
  if(args.length!==4||args[0]!=='--archive'||args[2]!=='--ap4-default-replay')
    throw new Error('usage: analyze-issue7-ap6-anchor-comparison.cjs --archive <R13.zip> --ap4-default-replay <ap4-default-initial-replay.json>');
  const archive=path.resolve(args[1]);
  const ap4DefaultReplay=path.resolve(args[3]);
  assert(fs.statSync(archive).isFile(),'BLOCKED_R13_ARCHIVE_NOT_FILE');
  const actual=sha256(fs.readFileSync(archive));
  assert(actual===INPUT_SHA256,'BLOCKED_R13_ARCHIVE_SHA256');
  assert(fs.statSync(ap4DefaultReplay).isFile(),'BLOCKED_AP4_DEFAULT_REPLAY_NOT_FILE');
  const replaySha256=sha256(fs.readFileSync(ap4DefaultReplay));
  assert(replaySha256===AP4_DEFAULT_REPLAY_SHA256,'BLOCKED_AP4_DEFAULT_REPLAY_SHA256');
  return {archive,archiveSha256:actual,ap4DefaultReplay,ap4DefaultReplaySha256:replaySha256};
}
function readPinnedEntry(root,relative){
  const bytes=fs.readFileSync(path.join(root,relative));
  assert(sha256(bytes)===OUTPUT_SHA256[relative],`BLOCKED_R13_OUTPUT_SHA256:${relative}`);
  return bytes;
}
function archivedFloat32Score(row){
  const result=row.float32QuantizedVerification;
  assert(result&&result.independentVerification?.pass===true,
    'BLOCKED_R13_ARCHIVED_FLOAT32_VERIFICATION_RECORD');
  assert(row.independentVerification?.pass===true,
    'BLOCKED_R13_ARCHIVED_DOUBLE_VERIFICATION_RECORD');
  assert(Number.isFinite(result.exactScore?.minimaxScoreCents),
    'BLOCKED_R13_ARCHIVED_FLOAT32_MINIMAX_SCORE');
  return result.exactScore.minimaxScoreCents;
}
function coefficientManifestHash(row){
  const quantized=row.float32QuantizedVerification;
  const snapshot={pitchMidi:row.pitchMidi,internalRateHz:row.internalRateHz,
    Bfraction:row.Bfraction,id72:row.id72,prepared:row.selected.prepared,
    coefficients:quantized.candidate,tuning:quantized.tuning};
  return sha256(Buffer.from(canonical(snapshot)));
}
function main(){
  const {archive,archiveSha256,ap4DefaultReplay,ap4DefaultReplaySha256}=parseArgs(process.argv.slice(2));
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'issue7-r13-ap6-compare-'));
  try{
    const names=execFileSync('rtk',['unzip','-Z1',archive],{encoding:'utf8'}).trim().split(/\r?\n/);
    assert(names.every(name=>name&&!name.startsWith('/')&&!name.split('/').includes('..')),
      'BLOCKED_R13_ARCHIVE_PATH');
    execFileSync('rtk',['unzip','-q',archive,'-d',tmp],{stdio:'ignore'});
    const ap4Bytes=readPinnedEntry(tmp,'results/ap4-final.json');
    const ap6Bytes=readPinnedEntry(tmp,'results/ap6-final.json');
    const basisBytes=readPinnedEntry(tmp,'results/summary/ap6-selection-basis.json');
    const comparisonBytes=readPinnedEntry(tmp,'results/summary/bmap-ap4-ap6-comparison.csv');
    const presetBytes=fs.readFileSync(path.join(tmp,'deps/source-snapshot/wasm/plugins/dsp/super-synth/presets.json'));
    assert(sha256(presetBytes)===PRESET_SNAPSHOT_SHA256,'BLOCKED_R13_PRESET_SNAPSHOT_SHA256');
    const ap4=JSON.parse(ap4Bytes.toString('utf8')),ap6=JSON.parse(ap6Bytes.toString('utf8'));
    const ap4Default=JSON.parse(fs.readFileSync(ap4DefaultReplay,'utf8'));
    const basis=JSON.parse(basisBytes.toString('utf8'));
    assert(Array.isArray(ap4)&&ap4.length===150&&Array.isArray(ap6)&&ap6.length===20,
      'BLOCKED_R13_AP4_AP6_ROW_COUNTS');
    assert(Array.isArray(ap4Default)&&ap4Default.length===30&&
      ap4Default.every(row=>row.Bfraction===1&&row.order===4&&
        row.independentVerification?.pass===true&&
        row.float32QuantizedVerification?.independentVerification?.pass===true),
      'BLOCKED_AP4_DEFAULT_REPLAY_VERIFICATION');
    assert(basis.thresholdCents===1&&basis.selectionRule.includes('exceeds 1 cent'),
      'BLOCKED_R13_AP6_SELECTION_RULE');
    const table=new Map(ap4.filter(row=>row.Bfraction===1).map(row=>[
      `${row.pitchMidi}:${row.internalRateHz}:${row.id72}`,row]));
    const replayedTable=new Map(ap4Default.map(row=>[
      `${row.pitchMidi}:${row.internalRateHz}:${row.id72}`,row]));
    const rows=ap6.map(ap6Row=>{
      const key=`${ap6Row.pitchMidi}:${ap6Row.internalRateHz}:${ap6Row.id72}`;
      const ap4Row=table.get(key);
      const replayedRow=replayedTable.get(key);
      assert(ap4Row&&replayedRow,'BLOCKED_R13_MATCHING_AP4_INCUMBENT');
      const ap4Score=archivedFloat32Score(ap4Row),ap6Score=archivedFloat32Score(ap6Row);
      const replayedAp4Score=archivedFloat32Score(replayedRow);
      assert(ap6Row.Bfraction===1&&ap4Row.B===ap6Row.B,
        'BLOCKED_R13_B_MAP_TARGET_MISMATCH');
      return {pitchMidi:ap6Row.pitchMidi,internalRateHz:ap6Row.internalRateHz,
        id72:ap6Row.id72,B:ap6Row.B,archivedAp4Float32MinimaxCents:ap4Score,
        archivedAp4DefaultReplayFloat32MinimaxCents:replayedAp4Score,
        archivedAp6Float32MinimaxCents:ap6Score,deltaFromArchivedAp4Cents:ap6Score-ap4Score,
        deltaFromArchivedAp4DefaultReplayCents:ap6Score-replayedAp4Score,
        archivedAp4CoefficientManifestSha256:coefficientManifestHash(ap4Row),
        archivedAp4DefaultReplayCoefficientManifestSha256:coefficientManifestHash(replayedRow),
        archivedAp6CoefficientManifestSha256:coefficientManifestHash(ap6Row),
        archivedVerificationClaim:'RECORDED_PASS_NOT_RECOMPUTED'};
    }).sort((a,b)=>a.pitchMidi-b.pitchMidi||a.internalRateHz-b.internalRateHz||a.id72-b.id72);
    const csvLines=comparisonBytes.toString('utf8').trim().split(/\r?\n/);
    assert(csvLines.length===rows.length+1,'BLOCKED_R13_COMPARISON_CSV_ROW_COUNT');
    const originalDeltas=rows.map(row=>row.deltaFromArchivedAp4Cents);
    const replayedDeltas=rows.map(row=>row.deltaFromArchivedAp4DefaultReplayCents);
    const ap4Scores=rows.map(row=>row.archivedAp4Float32MinimaxCents);
    const replayedAp4Scores=rows.map(row=>row.archivedAp4DefaultReplayFloat32MinimaxCents);
    const ap6Scores=rows.map(row=>row.archivedAp6Float32MinimaxCents);
    const output={schemaVersion:2,purpose:'R13_ARCHIVED_AP4_AP6_EVIDENCE_READBACK',
      inputManifest:{archiveSha256:archiveSha256,presetSnapshotSha256:sha256(presetBytes),
        ap4DefaultReplaySha256,
        ap4ResultsSha256:sha256(ap4Bytes),ap6ResultsSha256:sha256(ap6Bytes),
        ap6SelectionBasisSha256:sha256(basisBytes),comparisonCsvSha256:sha256(comparisonBytes)},
      selection:{ap4DefaultBMapRows:30,ap6SelectedRows:rows.length,
        thresholdCents:basis.thresholdCents,selectionRule:basis.selectionRule,
        anchors:[21,36,60,84,108],internalRatesHz:[352800,384000],id72:[0,.5,1]},
      archiveReadback:{status:'PASS',rootAndMatrixRecomputation:'NOT_PERFORMED'},
      comparison:{vsArchivedAp4Final:{improved:originalDeltas.filter(value=>value<0).length,
        worsened:originalDeltas.filter(value=>value>0).length,equal:originalDeltas.filter(value=>value===0).length,
        ap4WorstMatchedCents:Math.max(...ap4Scores)},
        vsArchivedAp4DefaultReplay:{improved:replayedDeltas.filter(value=>value<0).length,
          worsened:replayedDeltas.filter(value=>value>0).length,equal:replayedDeltas.filter(value=>value===0).length,
          ap4WorstMatchedCents:Math.max(...replayedAp4Scores)},
        ap6WorstSelectedCents:Math.max(...ap6Scores),
        archivedAp4RowsAtOrBelowOneCent:ap4Scores.filter(value=>value<=1).length,
        archivedAp4DefaultReplayRowsAtOrBelowOneCent:replayedAp4Scores.filter(value=>value<=1).length,
        archivedAp6RowsAtOrBelowOneCent:ap6Scores.filter(value=>value<=1).length},
      interpretation:'This readback authenticates the archived 20-row AP6 selection, matched archived AP4 final results, and archived AP4 default replay. It does not independently reconstruct ordered roots or matrices from coefficients. The other 10 AP4 rows did not meet AP6 selection criteria. No topology or coefficient is promoted.',
      rows};
    process.stdout.write(JSON.stringify(output));
  }finally{fs.rmSync(tmp,{recursive:true,force:true});}
}
main();
