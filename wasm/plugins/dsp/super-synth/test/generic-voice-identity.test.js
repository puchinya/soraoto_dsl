/* Every preset except the concert grand must keep rendering exactly the same samples.
   The digests also hold for the plain per-sample code in the revision 5 build
   (SORAOTO_SUPERSYNTH_GRAND_REVISION5); run this file against that build after changing voice_fast.h.
   Change them only when a sound change is intended. */
"use strict";
const path=require("path"),crypto=require("crypto");
const {PluginHarness}=require("../../../../test/helpers/plugin-harness.cjs");
const ROOT=path.resolve(__dirname,"../../../../..");
const presets=Object.keys(require("../presets.json")).filter(id=>id!=="concert_grand");
const EXPECTED={presets:"7db74f8e88e5a572",settings:"9b5bb31725282e5f"};

function generator(seed){let s=seed>>>0;return()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;s=(s^(s>>>13))>>>0;return s/4294967296;};}
function render(hash,preset,sampleRate,blocks,random){
  const h=new PluginHarness(ROOT,"plugins/dsp/super-synth/plugin.wasm",{sampleRate,maxFrames:128});
  let peak=0;
  try{
    h.applyPreset(preset);
    const ids=h.descriptor.parameters.filter(p=>!p.enum_values?.includes("wavetable")).map(p=>Number(p.id));
    for(let b=0;b<blocks;b++){
      const params=[],events=[];
      if(random&&b%16===0)for(let i=b?12:40;i>0;i--)params.push({id:ids[Math.floor(random()*ids.length)],normalized:random()<.3?Math.round(random()):random(),offset:0});
      if(b%10===0&&b<50)events.push({kind:1,noteId:b+1,pitch:random?30+Math.floor(random()*66):48+b/2,velocity:.7,offset:b});
      if(b%10===5&&b>30)events.push({kind:2,noteId:b-34,pitch:60,offset:0});
      const out=h.process(128,{params,events})[0];
      for(let c=0;c<2;c++){const block=Float32Array.from(out[c],x=>x===0?0:x);for(const x of block)peak=Math.max(peak,Math.abs(x));hash.update(Buffer.from(block.buffer));}
    }
  }finally{h.close();}
  return peak;
}
const a=crypto.createHash("sha256"),b=crypto.createHash("sha256");
let audible=0;
for(const id of presets)audible+=render(a,id,48000,80)>1e-4;
for(let i=0;i<48;i++){const random=generator(7919*(i+1));audible+=render(b,presets[Math.floor(random()*presets.length)],[44100,48000,96000][i%3],64,random)>1e-4;}
const actual={presets:a.digest("hex").slice(0,16),settings:b.digest("hex").slice(0,16)};
if(audible<90)throw new Error(`only ${audible} of ${presets.length+48} cases are audible`);
for(const key of Object.keys(EXPECTED))if(actual[key]!==EXPECTED[key])throw new Error(`${key} output changed: ${JSON.stringify(actual)}`);
console.log("PASS generic voices are bit-identical",actual,{audible});
