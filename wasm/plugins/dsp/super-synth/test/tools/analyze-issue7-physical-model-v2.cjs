#!/usr/bin/env node
'use strict';

// Read-only reanalysis of the authenticated historical C08 audio ledger.
// This tool never opens a plugin harness, renders, writes evidence, or calls audio APIs.
const os=require('node:os');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const runner=require('./run-issue7-contact-loss-v1.cjs');
const contactCore=require('./issue7-contact-loss-v1-core.cjs');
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
const ONSET_FRAME=48,ONSET_HOP=48,ONSET_MARGINS_DB=Object.freeze([30,36,42]);
const PARTIAL_FFT_SIZE=4096,PARTIAL_HOP=512;

function assert(condition,code){if(!condition)throw new Error(code);}
function mean(values){
  assert(values.length>0&&values.every(Number.isFinite),'BLOCKED_HISTORY_ANALYSIS_EMPTY_OR_NONFINITE');
  return values.reduce((sum,value)=>sum+value,0)/values.length;
}
function windowEnergy(audio,origin=0){
  const rate=audio.sampleRate;
  assert(rate===48000,'BLOCKED_HISTORY_ANALYSIS_SAMPLE_RATE');
  return windows.map(([startMs,endMs])=>{
    const start=Math.max(0,origin+Math.floor(startMs*rate/1000));
    const end=Math.min(audio.left.length,origin+Math.floor(endMs*rate/1000));
    assert(end>start,'BLOCKED_HISTORY_ANALYSIS_ENERGY_WINDOW');
    let sumSquares=0;
    for(let i=start;i<end;i++)sumSquares+=audio.left[i]*audio.left[i]+audio.right[i]*audio.right[i];
    const frameCount=end-start,meanSquare=sumSquares/(2*frameCount);
    return {startMs,endMs,frameCount,sumSquares,meanSquare,
      rmsDbfs:20*Math.log10(Math.max(Math.sqrt(meanSquare),1e-12))};
  });
}
function linearFitDbPerSecond(power,times){
  assert(power.length===times.length&&power.length>=3,'BLOCKED_HISTORY_ANALYSIS_DECAY_WINDOW');
  const valuesDb=power.map(value=>10*Math.log10(Math.max(value,1e-30)));
  const tMean=mean(times),vMean=mean(valuesDb);
  let numerator=0,denominator=0;
  for(let i=0;i<times.length;i++){
    numerator+=(times[i]-tMean)*(valuesDb[i]-vMean);
    denominator+=(times[i]-tMean)**2;
  }
  assert(denominator>0,'BLOCKED_HISTORY_ANALYSIS_DECAY_WINDOW');
  const slope=numerator/denominator,intercept=vMean-slope*tMean;
  const residuals=valuesDb.map((value,index)=>value-(intercept+slope*times[index]));
  const residualRms=Math.sqrt(residuals.reduce((sum,value)=>sum+value*value,0)/power.length);
  const standardError=Math.sqrt(residuals.reduce((sum,value)=>sum+value*value,0)/
    Math.max(1,power.length-2)/denominator);
  return {slopeDbPerSecond:slope,interceptDb:intercept,residualRmsDb:residualRms,
    slopeStandardErrorDbPerSecond:standardError,
    slope95Percent:[slope-1.96*standardError,slope+1.96*standardError],sampleCount:power.length};
}
function frameRms(audio){
  const count=Math.floor((audio.left.length-ONSET_FRAME)/ONSET_HOP)+1,values=[];
  for(let frame=0;frame<count;frame++){
    const start=frame*ONSET_HOP;let power=0;
    for(let i=start;i<start+ONSET_FRAME;i++)power+=audio.left[i]**2+audio.right[i]**2;
    values.push(Math.sqrt(power/(2*ONSET_FRAME)));
  }
  return values;
}
function detectOnset(audio,marginDb){
  const levels=frameRms(audio),peak=Math.max(...levels);
  assert(peak>0&&Number.isFinite(peak),'BLOCKED_HISTORY_ANALYSIS_SILENT_ONSET');
  const initial=levels.slice(0,Math.min(levels.length,20)).sort((a,b)=>a-b);
  const noise=initial[Math.floor((initial.length-1)*0.2)]||0;
  const threshold=Math.min(peak*.8,Math.max(peak*10**(-marginDb/20),noise*1.5));
  let frame=-1;
  for(let i=0;i<levels.length;i++)if(levels[i]>=threshold){frame=i;break;}
  assert(frame>=0,`BLOCKED_HISTORY_ANALYSIS_ONSET_NOT_FOUND: margin=${marginDb} peak=${peak} threshold=${threshold}`);
  return {index:frame*ONSET_HOP,threshold,marginDb,frameMs:ONSET_FRAME*1000/audio.sampleRate,
    crossingRule:'first 1ms stereo-RMS frame at or above the threshold',
    initialNoiseFloorRms:noise,peakRms:peak};
}
function onsetSummary(audio,knownNoteOnIndex){
  const detections=ONSET_MARGINS_DB.map(marginDb=>detectOnset(audio,marginDb));
  const center=detections.find(item=>item.marginDb===36);
  const indices=detections.map(item=>item.index);
  return {knownNoteOnIndex,acousticIndex:center.index,
    uncertaintySamples:[Math.min(...indices)-ONSET_FRAME,Math.max(...indices)+ONSET_FRAME],
    uncertaintyMs:[(Math.min(...indices)-ONSET_FRAME)*1000/audio.sampleRate,
      (Math.max(...indices)+ONSET_FRAME)*1000/audio.sampleRate],detections};
}
function onsetWindowRows(reference,model,referenceOnset,modelOnset,gainDb,referenceShiftMs=0,modelShiftMs=0){
  const referenceShift=Math.round(referenceShiftMs*reference.sampleRate/1000);
  const modelShift=Math.round(modelShiftMs*model.sampleRate/1000);
  const refOrigin=Math.max(0,referenceOnset.acousticIndex+referenceShift);
  const modelOrigin=Math.max(0,modelOnset.acousticIndex+modelShift);
  const refRows=windowEnergy(reference,refOrigin),modelRows=windowEnergy(model,modelOrigin);
  return refRows.map((ref,index)=>({startMs:ref.startMs,endMs:ref.endMs,
    referenceRmsDbfs:ref.rmsDbfs,modelRmsDbfs:modelRows[index].rmsDbfs,
    sharedGainAdjustedModelRmsDbfs:modelRows[index].rmsDbfs+gainDb,
    modelMinusReferenceDb:modelRows[index].rmsDbfs+gainDb-ref.rmsDbfs}));
}
function onsetAttribution(reference,model,gainDb){
  const referenceOnset=onsetSummary(reference,'UNKNOWN_REFERENCE_NOTE_ON');
  const modelOnset=onsetSummary(model,0);
  const rawReference=windowEnergy(reference),rawModel=windowEnergy(model);
  const raw=rawReference.map((ref,index)=>({startMs:ref.startMs,endMs:ref.endMs,
    referenceRmsDbfs:ref.rmsDbfs,modelRmsDbfs:rawModel[index].rmsDbfs,
    sharedGainAdjustedModelRmsDbfs:rawModel[index].rmsDbfs+gainDb,
    modelMinusReferenceDb:rawModel[index].rmsDbfs+gainDb-ref.rmsDbfs}));
  const relative=onsetWindowRows(reference,model,referenceOnset,modelOnset,gainDb,0);
  const jitter=[[-1,0],[1,0],[0,-1],[0,1],[-1,1],[1,-1]].map(([referenceShiftMs,modelShiftMs])=>({
    referenceShiftMs,modelShiftMs,
    windows:onsetWindowRows(reference,model,referenceOnset,modelOnset,gainDb,referenceShiftMs,modelShiftMs)}));
  return {alignmentMethod:'independent common 1ms stereo-RMS detector; each signal origin is its first 36dB-below-peak frame; no loss-minimizing shift',
    detector:{frameSamples:ONSET_FRAME,hopSamples:ONSET_HOP,marginsDb:ONSET_MARGINS_DB,
      noiseRule:'threshold=min(0.8*globalPeak, max(globalPeak*10^(-marginDb/20), 1.5*20th-percentile initial 20ms frame RMS))',
      crossingRule:'first 1ms stereo-RMS frame at or above threshold'},
    sharedGainDb:gainDb,
    gainMethod:'one stored sharedGainDb is applied to model dBFS in every raw and onset-relative window; no per-window gain is fitted',
    reference:referenceOnset,model:modelOnset,
    rawWindows:raw,onsetRelativeWindows:relative,jitterSensitivity:{independentOriginShiftsMs:[-1,0,1],results:jitter,
      perWindowDeltaDbRange:windows.map((window,index)=>{
        const values=[relative[index].modelMinusReferenceDb,...jitter.map(run=>run.windows[index].modelMinusReferenceDb)];
        return {startMs:window[0],endMs:window[1],minDb:Math.min(...values),maxDb:Math.max(...values)};
      })}};
}
function channelPowerFrames(audio){
  const size=PARTIAL_FFT_SIZE,hop=PARTIAL_HOP,count=Math.floor((audio.left.length-size)/hop)+1;
  const channels={left:[],right:[],stereoPower:[]},binHz=audio.sampleRate/size;
  for(let frame=0;frame<count;frame++){
    const start=frame*hop,windowSum=(size-1)/2;
    for(const name of ['left','right']){
      const real=new Float64Array(size),imag=new Float64Array(size),samples=audio[name];let average=0;
      for(let i=0;i<size;i++)average+=samples[start+i];average/=size;
      for(let i=0;i<size;i++)real[i]=(samples[start+i]-average)*(0.5-0.5*Math.cos(2*Math.PI*i/(size-1)));
      features.fft(real,imag);
      const power=new Float64Array(size/2+1);
      for(let bin=1;bin<power.length;bin++)power[bin]=(real[bin]**2+imag[bin]**2)/(windowSum*windowSum);
      channels[name].push(power);
    }
    const stereo=new Float64Array(size/2+1);
    for(let bin=1;bin<stereo.length;bin++)stereo[bin]=channels.left[frame][bin]+channels.right[frame][bin];
    channels.stereoPower.push(stereo);
  }
  return {channels,binHz,frameCount:count,frameTimesSeconds:Array.from({length:count},(_,i)=>(i*hop+(size-1)/2)/audio.sampleRate)};
}
function localPeaks(power,firstBin,lastBin,binHz){
  const peaks=[];
  for(let bin=Math.max(2,firstBin);bin<=Math.min(power.length-2,lastBin);bin++){
    if(power[bin]<power[bin-1]||power[bin]<power[bin+1])continue;
    const a=Math.log(Math.max(power[bin-1],1e-30)),b=Math.log(Math.max(power[bin],1e-30)),c=Math.log(Math.max(power[bin+1],1e-30));
    const denominator=a-2*b+c,delta=Math.abs(denominator)>1e-12?0.5*(a-c)/denominator:0;
    peaks.push({frequencyHz:(bin+Math.max(-0.5,Math.min(0.5,delta)))*binHz,power:power[bin],bin});
  }
  return peaks.sort((a,b)=>b.power-a.power);
}
function median(values){if(!values.length)return null;const sorted=[...values].sort((a,b)=>a-b);return sorted[Math.floor((sorted.length-1)/2)];}
function analyzePartialFamilies(audio,f0,onset){
  assert(Number.isFinite(f0)&&f0>0,'BLOCKED_HISTORY_ANALYSIS_F0');
  const stft=channelPowerFrames(audio),nyquist=audio.sampleRate/2,maxHarmonic=Math.floor(nyquist/f0),families=[];
  for(let harmonic=1;harmonic<=maxHarmonic;harmonic++){
    const target=harmonic*f0,halfWidth=Math.min(f0*0.42,Math.max(stft.binHz*3,target*0.035));
    const firstBin=Math.max(1,Math.floor((target-halfWidth)/stft.binHz)),lastBin=Math.min(stft.channels.left[0].length-2,Math.ceil((target+halfWidth)/stft.binHz));
    if(firstBin>=lastBin)continue;
    const outerFirst=Math.max(1,Math.floor((target-halfWidth*1.8)/stft.binHz));
    const outerLast=Math.min(stft.channels.left[0].length-2,Math.ceil((target+halfWidth*1.8)/stft.binHz));
    const rows={};
    for(const channel of ['left','right','stereoPower']){
    const powers=[],noisePowers=[],snrDb=[],primaryHz=[],splitCounts=[];
      let previousHz=target;
      for(let frame=0;frame<stft.frameCount;frame++){
        const p=stft.channels[channel][frame];
        let signal=0;for(let bin=firstBin;bin<=lastBin;bin++)signal+=p[bin];
        const noise=[];for(let bin=outerFirst;bin<=outerLast;bin++)if(bin<firstBin||bin>lastBin)noise.push(p[bin]);
        const noiseDensity=median(noise)||1e-30,noisePower=noiseDensity*(lastBin-firstBin+1);
        const local=localPeaks(p,firstBin,lastBin,stft.binHz);
        const tracked=local.length?local.reduce((best,item)=>Math.abs(item.frequencyHz-previousHz)<Math.abs(best.frequencyHz-previousHz)?item:best,local[0]):{frequencyHz:null,power:0};
        if(tracked.frequencyHz!==null)previousHz=tracked.frequencyHz;
        const validPeaks=local.filter(item=>local[0]&&item.power>=local[0].power*10**(-9/10));
        powers.push(signal);noisePowers.push(noisePower);snrDb.push(10*Math.log10(Math.max(signal,1e-30)/Math.max(noisePower,1e-30)));
        primaryHz.push(tracked.frequencyHz);splitCounts.push(validPeaks.length);
      }
      const relativeTimes=stft.frameTimesSeconds.map(time=>time-onset.acousticIndex/audio.sampleRate);
      const windowsResult={};
      for(const [name,startMs,endMs] of [['early',30,150],['late',150,450]]){
        const candidates=relativeTimes.map((time,index)=>({time,power:powers[index],noisePower:noisePowers[index],
          snr:snrDb[index],frequencyHz:primaryHz[index],splitCount:splitCounts[index]}))
          .filter(row=>row.time>=startMs/1000&&row.time<endMs/1000);
        const good=candidates.filter(row=>row.snr>=6&&Number.isFinite(row.power));
        const coverage=candidates.length?good.length/candidates.length:0;
        const fit=coverage>=0.6&&good.length>=5?linearFitDbPerSecond(good.map(row=>row.power),good.map(row=>row.time)):null;
        windowsResult[name]={coverage,frameCount:candidates.length,resolvedFrameCount:good.length,
          medianSnrDb:median(candidates.map(row=>row.snr)),fitStatus:fit?'RESOLVED':'UNRESOLVED_LOW_SNR_OR_COVERAGE',fit,
          medianBandPowerDbfs:median(candidates.map(row=>10*Math.log10(Math.max(row.power,1e-30)))),
          medianNoiseFloorDbfs:median(candidates.map(row=>10*Math.log10(Math.max(row.noisePower,1e-30)))),
          medianAssignedPeakHz:median(good.map(row=>row.frequencyHz).filter(Number.isFinite)),
          medianSplitPeakCount:median(good.map(row=>row.splitCount))};
      }
      const all=relativeTimes.map((time,index)=>({time,snr:snrDb[index],frequencyHz:primaryHz[index],splitCount:splitCounts[index]}))
        .filter(row=>row.time>=0.03&&row.time<=0.45&&row.snr>=6);
      const assigned=all.map(row=>row.frequencyHz).filter(Number.isFinite);
      const sortedHz=[...assigned].sort((a,b)=>a-b);
      rows[channel]={earlyLate:windowsResult,medianSnrDb:median(all.map(row=>row.snr)),
        coverage:relativeTimes.filter(time=>time>=0.03&&time<=0.45).length?
          all.length/relativeTimes.filter(time=>time>=0.03&&time<=0.45).length:0,
        medianAssignedPeakHz:median(assigned),trackedPeakBandwidth95To5Hz:sortedHz.length?
          sortedHz[Math.floor(.95*(sortedHz.length-1))]-sortedHz[Math.floor(.05*(sortedHz.length-1))]:null,
        medianSplitPeakCount:median(all.map(row=>row.splitCount)),
        unresolvedMeansNoReliableBandFit:true};
    }
    families.push({family:`H${harmonic}`,targetHz:target,assignedBandHz:[firstBin*stft.binHz,lastBin*stft.binHz],
      assignedBandWidthHz:(lastBin-firstBin)*stft.binHz,peakTracking:'strongest local peak initially; nearest peak to prior frame thereafter; split peaks are local maxima >=9dB below family maximum',channels:rows});
  }
  return {sampleRate:audio.sampleRate,fftSize:PARTIAL_FFT_SIZE,hopSamples:PARTIAL_HOP,
    frequencyResolutionHz:stft.binHz,measuredF0Hz:f0,acousticOnsetIndex:onset.acousticIndex,
    powerConstruction:'independent Hann STFT per channel; stereoPower sums left and right power spectra, never waveforms',
    familyAssignment:'bands are centered at integer multiples of measured F0; strongest local peak starts the track and later frames follow the nearest peak; signal families are not asserted to be isolated physical modes',
    fitUncertainty:'ordinary least-squares conditional standard error and nominal 95% slope interval; residual RMS is reported; interval does not include peak-family or onset-detector uncertainty',
    decayWindowsMs:{early:[30,150],late:[150,450]},minimumResolvedCoverage:.6,
    snrThresholdDb:6,families,unresolvedAboveNyquist:{firstFamily:`H${maxHarmonic+1}`,targetHz:(maxHarmonic+1)*f0,reason:'ABOVE_NYQUIST'}};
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
const terminalSelectionStored=runner.readDual(roots,'experiment/selection.json',{required:true});
const terminalSelection=JSON.parse(terminalSelectionStored.bytes.toString('utf8'));
assert(terminalSelection.status==='PHYSICAL_CONTACT_LOSS_FAMILY_INSUFFICIENT'
  && terminalSelection.eligible?.length===0&&terminalSelection.selected===null,
  'BLOCKED_HISTORY_ANALYSIS_TERMINAL_SELECTION');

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
    const onset=onsetAttribution(reference.audio,model,sharedGainDb);
    const partialDecay=[1,.5,1.4].includes(result.alpha)?{
      model:analyzePartialFamilies(model,modelFeatures.f0Hz,onset.model),
      reference:analyzePartialFamilies(reference.audio,referenceFeatures.f0Hz,onset.reference)}:
      {status:'NOT_RUN_FOR_ALPHA',reason:'higher-cost partial-family tracking is reported for alpha=1, 0.5, and 1.4'};
    cells.push({pitch:call.cell.pitch,velocity:call.cell.velocity,
      wavSha256:call.audio.sha256,metadataSha256:call.metadata.sha256,
      official:summarizeOfficial(official),researchLoss,
      absoluteWindowEnergy:{model:windowEnergy(model),reference:windowEnergy(reference.audio)},
      onsetAttribution:onset,
      measuredFundamentalHz:{model:modelFeatures.f0Hz,reference:referenceFeatures.f0Hz},
      partialDecayAndSplitPeakAnalysis:partialDecay});
  }
  const computedLoss=mean(cells.map(cell=>cell.researchLoss.total));
  assert(Math.abs(computedLoss-result.familyLoss)<=1e-8*Math.max(1,Math.abs(result.familyLoss)),
    'BLOCKED_HISTORY_ANALYSIS_RESEARCH_LOSS_MISMATCH');
  const officialClassification=contactCore.classifyCandidate(result);
  alphaReports.push({alpha:result.alpha,alphaOrder:result.alphaOrder,
    familyLoss:result.familyLoss,recomputedCellMeanLoss:computedLoss,
    sharedGainDb:result.sharedGainDb,
    officialEligibility:officialClassification.pass,
    officialHardFailures:officialClassification.hardFailures,
    officialHardViolation:officialClassification.hardViolation,
    officialCellFailureCount:result.official.metrics.cellFailureCount,
    officialFailureCells:result.official.cells.filter(cell=>cell.hardFailures.length)
      .map(cell=>({pitch:cell.pitch,velocity:cell.velocity,failures:cell.hardFailures})),
    officialFailurePitches:result.official.velocity.filter(row=>row.failures.length>0)
      .map(row=>({pitch:row.pitch,actualSpanDb:row.actualSpanDb,
        referenceSpanDb:row.referenceSpanDb,errorDb:row.errorDb,
        violationDb:row.violationDb,failures:row.failures})),cells});
}
const baseline=alphaReports.find(row=>row.alpha===1);
const research=alphaReports.filter(row=>row.alpha!==1)
  .sort((a,b)=>a.familyLoss-b.familyLoss||a.alphaOrder-b.alphaOrder);
const bestResearch=research[0];
const report={schemaVersion:1,issue:7,purpose:'READ_ONLY_HISTORICAL_ANALYSIS',
  sourceHead:state.executionHead,wasmSha256:state.prepare.build.wasm.sha256,
  c08:{status:'AUTHENTICATED_HISTORICAL_LEDGER',charged:state.charged,
    completed:state.completed,ambiguous:state.ambiguous,verifiedAlphaCount:verification.verifiedAlphaCount,
    terminalStatus:terminalSelection.status,eligibleCount:terminalSelection.eligible.length,
    selected:terminalSelection.selected,selectionSha256:terminalSelectionStored.sha256,
    primaryAndSecondarySelectionBytesEqual:true,currentReadbackAuthenticated:true,
    historicalAnalysis01To26PrefixEquality:'NOT_VERIFIED',
    analysisWrites:0,analysisRenders:0,acousticCalls:0},
  reference:{archiveSha256:offline.ARCHIVE_SHA256,
    sourceManifestSha256:offline.P3_SOURCE_MANIFEST_SHA256,cellCount:references.length,sampleRate:48000},
  analysis:{windowEnergy:'sum(left^2 + right^2) over 0-10, 10-30, 30-80, 80-200, 200-500 ms',
    onsetDetector:'1ms stereo RMS, first crossing at thresholds 30/36/42dB below peak with 1.5x initial noise floor and a 0.8x peak ceiling; independent model/reference acoustic origin; independent +/-1ms origin jitter',
    harmonicSpectrum:'Hann 4096, hop 512, independently transformed L/R power; stereo power sums channel powers; tracked local peak families, split peaks >=9dB below family maximum, per-window absolute noise floor/SNR/coverage; early 30-150ms and late 150-450ms post-onset fits require >=6dB SNR and >=60% coverage and report residuals/95% slope intervals; alpha=1,0.5,1.4',
    alphaOneFamilyLoss:baseline.familyLoss,bestResearchAlpha:bestResearch.alpha,
    bestResearchFamilyLoss:bestResearch.familyLoss,
    bestResearchDeltaFromAlphaOne:bestResearch.familyLoss-baseline.familyLoss,
    bestResearchRelativeChange:(bestResearch.familyLoss-baseline.familyLoss)/baseline.familyLoss,
    bestResearchEligible:bestResearch.officialEligibility},alphaReports};
process.stdout.write(JSON.stringify(report));
