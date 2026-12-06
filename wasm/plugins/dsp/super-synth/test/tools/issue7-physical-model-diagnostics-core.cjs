'use strict';

function sampleCount(ms,sampleRate){return Math.floor(ms*sampleRate/1000);}
function assert(condition,code){if(!condition)throw new Error(code);}
function measureEnergy(audio,start,end){
  const frameCount=end-start;
  if(frameCount<=0)return {frameCount:0,sumSquares:0,meanSquare:null,rmsDbfs:null};
  let sumSquares=0;
  for(let i=start;i<end;i++)sumSquares+=audio.left[i]**2+audio.right[i]**2;
  const meanSquare=sumSquares/(2*frameCount);
  return {frameCount,sumSquares,meanSquare,
    rmsDbfs:20*Math.log10(Math.max(Math.sqrt(meanSquare),1e-12))};
}
function windowEnergy(audio,windows,origin=0){
  assert(audio.sampleRate===48000,'BLOCKED_HISTORY_ANALYSIS_SAMPLE_RATE');
  assert(audio.left.length===audio.right.length,'BLOCKED_HISTORY_ANALYSIS_STEREO_LENGTH');
  return windows.map(([startMs,endMs])=>{
    const requestedFrameCount=sampleCount(endMs-startMs,audio.sampleRate);
    const start=Math.min(audio.left.length,Math.max(0,origin+sampleCount(startMs,audio.sampleRate)));
    const end=Math.min(audio.left.length,start+requestedFrameCount);
    const measured=measureEnergy(audio,start,end);
    return {startMs,endMs,...measured,requestedFrameCount,
      coverage:measured.frameCount/requestedFrameCount,
      complete:measured.frameCount===requestedFrameCount};
  });
}
function pairedWindowEnergy(reference,model,windows,referenceOrigin=0,modelOrigin=0){
  assert(reference.sampleRate===model.sampleRate,'BLOCKED_HISTORY_ANALYSIS_SAMPLE_RATE_MISMATCH');
  const sampleRate=reference.sampleRate;
  assert(sampleRate===48000,'BLOCKED_HISTORY_ANALYSIS_SAMPLE_RATE');
  assert(reference.left.length===reference.right.length&&model.left.length===model.right.length,
    'BLOCKED_HISTORY_ANALYSIS_STEREO_LENGTH');
  return windows.map(([startMs,endMs])=>{
    const requestedFrameCount=sampleCount(endMs-startMs,sampleRate);
    const referenceStart=Math.min(reference.left.length,
      Math.max(0,referenceOrigin+sampleCount(startMs,sampleRate)));
    const modelStart=Math.min(model.left.length,
      Math.max(0,modelOrigin+sampleCount(startMs,sampleRate)));
    const referenceAvailableFrames=Math.min(requestedFrameCount,reference.left.length-referenceStart);
    const modelAvailableFrames=Math.min(requestedFrameCount,model.left.length-modelStart);
    const comparedFrameCount=Math.min(referenceAvailableFrames,modelAvailableFrames);
    const referenceEnergy=measureEnergy(reference,referenceStart,referenceStart+comparedFrameCount);
    const modelEnergy=measureEnergy(model,modelStart,modelStart+comparedFrameCount);
    return {startMs,endMs,requestedFrameCount,referenceAvailableFrames,modelAvailableFrames,
      comparedFrameCount,coverage:comparedFrameCount/requestedFrameCount,
      complete:comparedFrameCount===requestedFrameCount,
      reference:referenceEnergy,model:modelEnergy};
  });
}
function trackQualifiedPeak(peaks,previousHz,noisePower,minSnrDb=6){
  const minimumPeakPower=Math.max(noisePower,1e-30)*10**(minSnrDb/10);
  const qualifiedPeaks=peaks.filter(peak=>Number.isFinite(peak.frequencyHz)&&
    Number.isFinite(peak.power)&&peak.power>=minimumPeakPower)
    .sort((a,b)=>b.power-a.power);
  if(!qualifiedPeaks.length)return {selected:null,nextPreviousHz:null,qualifiedPeaks,reacquired:false};
  const selected=previousHz===null?qualifiedPeaks[0]:qualifiedPeaks.reduce((best,peak)=>
    Math.abs(peak.frequencyHz-previousHz)<Math.abs(best.frequencyHz-previousHz)?peak:best,
  qualifiedPeaks[0]);
  return {selected,nextPreviousHz:selected.frequencyHz,qualifiedPeaks,reacquired:previousHz===null};
}
function fullyContainedPostOnsetFrames(frames,onsetIndex,sampleRate,startMs,endMs){
  const start=onsetIndex+sampleCount(startMs,sampleRate);
  const end=onsetIndex+sampleCount(endMs,sampleRate);
  return frames.filter(frame=>frame.startSample>=start&&frame.endSample<=end);
}
function fitBandPowerDecayConditionalOls(power,times){
  assert(power.length===times.length&&power.length>=3,'BLOCKED_HISTORY_ANALYSIS_DECAY_WINDOW');
  const valuesDb=power.map(value=>10*Math.log10(Math.max(value,1e-30)));
  const tMean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;
  const meanTime=tMean(times),meanValue=tMean(valuesDb);
  let numerator=0,denominator=0;
  for(let i=0;i<times.length;i++){
    numerator+=(times[i]-meanTime)*(valuesDb[i]-meanValue);
    denominator+=(times[i]-meanTime)**2;
  }
  assert(denominator>0,'BLOCKED_HISTORY_ANALYSIS_DECAY_WINDOW');
  const slope=numerator/denominator,intercept=meanValue-slope*meanTime;
  const residuals=valuesDb.map((value,index)=>value-(intercept+slope*times[index]));
  const residualSumSquares=residuals.reduce((sum,value)=>sum+value*value,0);
  const residualRms=Math.sqrt(residualSumSquares/power.length);
  const conditionalStandardError=Math.sqrt(residualSumSquares/
    Math.max(1,power.length-2)/denominator);
  return {bandPowerSlopeDbPerSecond:slope,interceptDb:intercept,residualRmsDb:residualRms,
    conditionalSlopeStandardErrorDbPerSecond:conditionalStandardError,
    conditionalNominal95PercentSlopeIntervalDbPerSecond:[slope-1.96*conditionalStandardError,
      slope+1.96*conditionalStandardError],
    intervalAssumption:'conditional ordinary least squares; overlapping STFT frames are not independent samples',
    sampleCount:power.length};
}

module.exports={windowEnergy,pairedWindowEnergy,trackQualifiedPeak,
  fullyContainedPostOnsetFrames,fitBandPowerDecayConditionalOls};
