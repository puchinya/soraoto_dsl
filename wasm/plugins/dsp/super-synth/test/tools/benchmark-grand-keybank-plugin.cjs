'use strict';
/* Whole-plugin CPU of engine 9: p50/p90/max share of the real-time deadline, 128-frame blocks. */
const path=require('path');const {PluginHarness}=require('../../../../../test/helpers/plugin-harness.cjs');
const R=path.resolve(__dirname,'../../../../../../'),FILE='plugins/dsp/super-synth/plugin.wasm';
const rates=(process.argv[2]||'48000').split(',').map(Number),B0=.06597007256584347;
for(const sr of rates)for(const [name,pedal,inh,contacts,oversample] of [['32 notes held, dampers down',0,B0,0,'x2'],['32 notes held, repeated single strikes',0,B0,1,'x2'],['pedal down, 88 undamped',1,B0,0,'x2'],['pedal down, 10 strikes each block',1,B0,10,'x2'],['pedal down, 10 strikes each block, x4',1,B0,10,'x4'],['B=0, pedal down, 10 strikes each block',1,0,10,'x2']]){
  const h=new PluginHarness(R,FILE,{sampleRate:sr,maxFrames:128});h.applyPreset('concert_grand');h.setPlain('oversample',oversample);h.setPlain('sustain_pedal',pedal);h.setPlain('piano_inharmonicity',inh);let id=1;const every=Math.max(1,sr/48000|0); /* the same strikes per second at every host rate */
  const step=ev=>{const t=process.hrtime.bigint();h.process(128,{events:ev});return Number(process.hrtime.bigint()-t)/1e9;};
  for(let i=0;i<32;i++)step([{kind:1,noteId:id++,pitch:21+i*87/31|0,velocity:.8,offset:0}]);for(let i=0;i<200;i++)step([]);
  const t=[];for(let i=0;i<600;i++){const ev=[];for(let j=0;j<contacts;j++)if(contacts>1?i%every===0:i%40===0)ev.push({kind:1,noteId:id++,pitch:21+(j*9+i*5)%88,velocity:.8,offset:0});t.push(step(ev)*sr/128*100);}
  t.sort((a,b)=>a-b);const d=h.e.soraoto_supersynth_grand_diagnostic;console.log(`${sr} Hz | ${name} | p50 ${t[300].toFixed(0)}% | p90 ${t[540].toFixed(0)}% | p99 ${t[594].toFixed(0)}% | max ${t[599].toFixed(0)}% | modes ${d?d(4,0):'-'} | contacts ${d?d(3,0):'-'}`);h.close();
}
