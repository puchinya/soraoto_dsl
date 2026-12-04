#!/usr/bin/env node
'use strict';

// Read-only reanalysis of the authenticated historical C08 audio ledger.
// This tool never opens a plugin harness, renders, writes evidence, or calls audio APIs.
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const runner=require('./run-issue7-contact-loss-v1.cjs');
const offline=require('./issue7-physical-root-cause-offline-v1-core.cjs');
const loss=require('./physical-fit-v4-loss.cjs');
const features=require('./analyze-issue7-physical-identification.cjs');

const root=runner.ROOT;
const home=os.homedir();
const commonDirectory=execFileSync('rtk',
  ['git','rev-parse','--path-format=absolute','--git-common-dir'],
  {cwd:root,encoding:'utf8'}).trim();
const roots=runner.resolveRoots({root,home,commonDirectory,epoch:runner.ACTIVE_EPOCH});
const windows=Object.freeze([[0,10],[10,30],[30,80],[80,200],[200,500]]);
const FFT_SIZE=2048,HOP=512,HALF_BAND_BINS=1;

function assert(condition,code){if(!condition)throw new Error(code);}
function mean(values){
  assert(values.length>0&&values.every(Number.isFinite),'BLOCKED_HISTORY_ANALYSIS_EMPTY_OR_NONFINITE');
  return values.reduce((sum,value)=>sum+value,0)/values.length;
}
function windowEnergy(audio){
  const rate=audio.sampleRate;
  assert(rate===48000,'BLOCKED_HISTORY_ANALYSIS_SAMPLE_RATE');
  return windows.map(([startMs,endMs])=>{
    const start=Math.floor(startMs*rate/1000),end=Math.floor(endMs*rate/1000);
    let sumSquares=0;
    for(let i=start;i<end;i++)sumSquares+=audio.left[i]*audio.left[i]+audio.right[i]*audio.right[i];
    const frameCount=end-start,meanSquare=sumSquares/(2*frameCount);
    return {startMs,endMs,frameCount,sumSquares,meanSquare,
      rmsDbfs:20*Math.log10(Math.max(Math.sqrt(meanSquare),1e-12))};
  });
}
function regressionSlopeDbPerSecond(power,times){
  const valuesDb=power.map(value=>10*Math.log10(Math.max(value,1e-30)));
  const tMean=mean(times),vMean=mean(valuesDb);
  let numerator=0,denominator=0;
  for(let i=0;i<times.length;i++){
    numerator+=(times[i]-tMean)*(valuesDb[i]-vMean);
    denominator+=(times[i]-tMean)**2;
  }
  assert(denominator>0,'BLOCKED_HISTORY_ANALYSIS_DECAY_WINDOW');
  return numerator/denominator;
}
function harmonicTimeSpectrum(audio,f0){
  const sampleRate=audio.sampleRate,binHz=sampleRate/FFT_SIZE;
  assert(Number.isFinite(f0)&&f0>0,'BLOCKED_HISTORY_ANALYSIS_F0');
  const frames=loss.frameSpectra(audio,FFT_SIZE);
  const frameTimesSeconds=frames.map((_,i)=>(i*HOP+(FFT_SIZE-1)/2)/sampleRate);
  const nyquistHz=sampleRate/2,maxResolved=Math.floor(nyquistHz/f0),harmonics=[];
  for(let harmonic=1;harmonic<=maxResolved;harmonic++){
    const centerHz=harmonic*f0,centerBin=Math.round(centerHz/binHz);
    const firstBin=centerBin-HALF_BAND_BINS,lastBin=centerBin+HALF_BAND_BINS;
    if(firstBin<1||lastBin>=frames[0].length)continue;
    const bandPower=frames.map(spectrum=>{
      let power=0;
      for(let bin=firstBin;bin<=lastBin;bin++)power+=spectrum[bin]*spectrum[bin];
      return power;
    });
    assert(bandPower.every(Number.isFinite),'BLOCKED_HISTORY_ANALYSIS_SPECTRUM');
    harmonics.push({harmonic,centerHz,centerBin,firstBin,lastBin,
      firstBinHz:firstBin*binHz,lastBinHz:lastBin*binHz,bandPower,
      decayDbPerSecond:regressionSlopeDbPerSecond(bandPower,frameTimesSeconds)});
  }
  const firstAboveNyquist=maxResolved+1;
  return {sampleRate,fftSize:FFT_SIZE,hopSamples:HOP,bandHalfWidthBins:HALF_BAND_BINS,
    frameCount:frames.length,frameTimesSeconds,measuredF0Hz:f0,binHz,nyquistHz,
    resolvedHarmonicCount:harmonics.length,harmonics,
    unresolved:[{harmonic:firstAboveNyquist,targetHz:firstAboveNyquist*f0,reason:'ABOVE_NYQUIST'}]};
}
function summarizeOfficial(cell){
  return {pitch:cell.pitch,velocity:cell.velocity,earlyResidualDb:cell.earlyResidualDb,
    lateResidualDb:cell.lateResidualDb,postAttackShapeErrorDb:cell.postAttackShapeErrorDb,
    levelErrorDb:cell.levelErrorDb,dominantResidual:cell.dominantResidual,
    hardFailures:cell.hardFailures,peakDbfs:cell.peakDbfs,finite:cell.finite,guardHits:cell.guardHits};
}

// Reauthenticate both-root ledger contents, the archived frozen comparison set,
// the original diagnostic WASM hash, and every stored alpha report without checking
// today's PR HEAD or altering the historical artifacts.
const state=runner.readExperimentState(roots);
assert(state.status==='READY'&&state.executionHead==='cbd17ccbb099101ed501cdbb21819a92bc127943',
  'BLOCKED_HISTORY_ANALYSIS_EXECUTION_HEAD');
assert(state.charged===42&&state.completed===42&&state.ambiguous===0&&
  state.calls.length===42&&state.candidateResults.length===6,
  'BLOCKED_HISTORY_ANALYSIS_C08_LEDGER_SHAPE');
const references=runner.referenceRows({root,home,commonDirectory});
assert(references.length===7,'BLOCKED_HISTORY_ANALYSIS_REFERENCE_COVERAGE');
const verification=runner.verifyStoredAlphaResults(roots,state,{root,home,commonDirectory,
  refs:references,skipCurrentAuthority:true,
  expectedIdentity:{wasmSha256:state.prepare.build.wasm.sha256}});
assert(verification.status==='PASS'&&verification.verifiedAlphaCount===6&&
  verification.charged===42&&verification.completed===42&&verification.ambiguous===0&&
  !verification.baselineUnsafe,
  'BLOCKED_HISTORY_ANALYSIS_STORED_RESULTS_VERIFY');

const referenceByCell=new Map(references.map(row=>[row.pitch+':'+row.velocity,row]));
const sharedGainDb=state.candidateResults[0].sharedGainDb;
const alphaReports=[];
for(const result of state.candidateResults){
  const calls=state.calls.slice(result.alphaOrder*7,result.alphaOrder*7+7);
  assert(calls.length===7&&calls.every(row=>row.status==='COMPLETE'),
    'BLOCKED_HISTORY_ANALYSIS_INCOMPLETE_ALPHA');
  const cells=[];
  for(const call of calls){
    const reference=referenceByCell.get(call.cell.pitch+':'+call.cell.velocity);
    assert(reference,'BLOCKED_HISTORY_ANALYSIS_REFERENCE_CELL');
    const model=loss.decodeFloat32StereoWav(call.audio.bytes);
    assert(model.sampleRate===reference.audio.sampleRate,'BLOCKED_HISTORY_ANALYSIS_RATE_MISMATCH');
    const modelFeatures=features.analyze(model.left,model.right,call.cell.pitch,model.sampleRate);
    const referenceFeatures=features.analyze(reference.audio.left,reference.audio.right,
      call.cell.pitch,reference.audio.sampleRate);
    const official=result.official.cells.find(row=>row.pitch===call.cell.pitch&&
      row.velocity===call.cell.velocity);
    assert(official,'BLOCKED_HISTORY_ANALYSIS_OFFICIAL_CELL');
    const researchLoss=loss.cellLoss(reference.audio,model,call.cell.pitch,sharedGainDb);
    cells.push({pitch:call.cell.pitch,velocity:call.cell.velocity,
      wavSha256:call.audio.sha256,metadataSha256:call.metadata.sha256,
      official:summarizeOfficial(official),researchLoss,
      absoluteWindowEnergy:{model:windowEnergy(model),reference:windowEnergy(reference.audio)},
      measuredFundamentalHz:{model:modelFeatures.f0Hz,reference:referenceFeatures.f0Hz},
      harmonicDecayAndTimeSpectrum:{
        model:harmonicTimeSpectrum(model,modelFeatures.f0Hz),
        reference:harmonicTimeSpectrum(reference.audio,referenceFeatures.f0Hz)}});
  }
  const computedLoss=mean(cells.map(cell=>cell.researchLoss.total));
  assert(Math.abs(computedLoss-result.familyLoss)<=1e-8*Math.max(1,Math.abs(result.familyLoss)),
    'BLOCKED_HISTORY_ANALYSIS_RESEARCH_LOSS_MISMATCH');
  alphaReports.push({alpha:result.alpha,alphaOrder:result.alphaOrder,
    familyLoss:result.familyLoss,recomputedCellMeanLoss:computedLoss,
    sharedGainDb:result.sharedGainDb,
    officialEligibility:result.official.metrics.cellFailureCount===0,
    officialCellFailureCount:result.official.metrics.cellFailureCount,
    officialFailureCells:result.official.cells.filter(cell=>cell.hardFailures.length)
      .map(cell=>({pitch:cell.pitch,velocity:cell.velocity,failures:cell.hardFailures})),cells});
}
const baseline=alphaReports.find(row=>row.alpha===1);
const research=alphaReports.filter(row=>row.alpha!==1)
  .sort((a,b)=>a.familyLoss-b.familyLoss||a.alphaOrder-b.alphaOrder);
const bestResearch=research[0];
const report={schemaVersion:1,issue:7,purpose:'READ_ONLY_HISTORICAL_ANALYSIS',
  sourceHead:state.executionHead,wasmSha256:state.prepare.build.wasm.sha256,
  c08:{status:'AUTHENTICATED_HISTORICAL_LEDGER',charged:state.charged,
    completed:state.completed,ambiguous:state.ambiguous,verifiedAlphaCount:verification.verifiedAlphaCount,
    frozenEvidenceUnchanged:true,writes:0,renders:0,acousticCalls:0},
  reference:{archiveSha256:offline.ARCHIVE_SHA256,
    sourceManifestSha256:offline.P3_SOURCE_MANIFEST_SHA256,cellCount:references.length,sampleRate:48000},
  analysis:{windowEnergy:'sum(left^2 + right^2) over 0-10, 10-30, 30-80, 80-200, 200-500 ms',
    harmonicSpectrum:'Hann 2048, hop 512, +/- 1 FFT bin around measured-f0 harmonics',
    alphaOneFamilyLoss:baseline.familyLoss,bestResearchAlpha:bestResearch.alpha,
    bestResearchFamilyLoss:bestResearch.familyLoss,
    bestResearchDeltaFromAlphaOne:bestResearch.familyLoss-baseline.familyLoss,
    bestResearchRelativeChange:(bestResearch.familyLoss-baseline.familyLoss)/baseline.familyLoss,
    bestResearchEligible:bestResearch.officialEligibility},alphaReports};
process.stdout.write(JSON.stringify(report));
