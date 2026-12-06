'use strict';

const test=require('node:test');
const assert=require('node:assert/strict');
const diagnostics=require('./issue7-physical-model-diagnostics-core.cjs');

test('first partial track chooses the strongest qualified peak, not the target-nearest peak',()=>{
  const tracked=diagnostics.trackQualifiedPeak([
    {frequencyHz:100,power:.2},{frequencyHz:108,power:1}],null,.01,6);
  assert.equal(tracked.selected.frequencyHz,108);
  assert.equal(tracked.reacquired,true);
});

test('sub-noise peaks cause a gap and tracking reacquires from the strongest qualified peak',()=>{
  const gap=diagnostics.trackQualifiedPeak([{frequencyHz:108,power:.02}],108,.01,6);
  assert.equal(gap.selected,null);
  assert.equal(gap.nextPreviousHz,null);
  const reacquired=diagnostics.trackQualifiedPeak([
    {frequencyHz:108,power:.5},{frequencyHz:100,power:.8}],gap.nextPreviousHz,.01,6);
  assert.equal(reacquired.selected.frequencyHz,100);
  assert.equal(reacquired.reacquired,true);
});

test('post-onset diagnostic excludes frames whose support crosses the margin and tracks onset shifts',()=>{
  const frames=[0,1024,2048,3072,4096,5120,6144].map(startSample=>
    ({startSample,endSample:startSample+4096}));
  const atOnsetA=diagnostics.fullyContainedPostOnsetFrames(frames,1024,48000,30,150);
  const atOnsetB=diagnostics.fullyContainedPostOnsetFrames(frames,2048,48000,30,150);
  assert.deepEqual(atOnsetA.map(row=>row.startSample),[3072,4096]);
  assert.deepEqual(atOnsetB.map(row=>row.startSample),[4096,5120]);
  assert.ok(atOnsetA.every(row=>row.startSample>=1024+1440&&row.endSample<=1024+7200));
  assert.ok(atOnsetB.every(row=>row.startSample>=2048+1440&&row.endSample<=2048+7200));
});

test('paired onset windows compare equal available duration and expose truncation coverage',()=>{
  const reference={sampleRate:48000,left:new Float64Array(52800).fill(1),right:new Float64Array(52800).fill(1)};
  const model={sampleRate:48000,left:new Float64Array(46800).fill(.5),right:new Float64Array(46800).fill(.5)};
  const [row]=diagnostics.pairedWindowEnergy(reference,model,[[100,500]],30000,36000);
  assert.equal(row.requestedFrameCount,19200);
  assert.equal(row.referenceAvailableFrames,18000);
  assert.equal(row.modelAvailableFrames,6000);
  assert.equal(row.comparedFrameCount,6000);
  assert.equal(row.reference.frameCount,row.model.frameCount);
  assert.equal(row.coverage,6000/19200);
  assert.equal(row.complete,false);
  assert.ok(Math.abs(row.reference.rmsDbfs-row.model.rmsDbfs-6.020599913)<1e-6);
});
