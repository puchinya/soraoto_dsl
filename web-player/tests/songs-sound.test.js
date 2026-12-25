// Every published song through the engine: three passages of each, as whole songs take minutes. Plays nothing.
const assert=require("assert"),path=require("path"),R=path.resolve(__dirname,".."),{songs}=require("../public/songs/index.json");

(async()=>{
  const {RATE,engine,read,render}=await import("../scripts/songs.mjs"),{blocks,loudness}=await import("../../engine/host/loudness.mjs");
  const FRAMES=Math.ceil(3*RATE/128)*128,report={},left=[...songs];
  const check=async({id,file,category})=>{
    const {ir,plan,sources,channels}=await read(path.join(R,"public/songs",file));
    assert(plan,`${id}: ${JSON.stringify(ir.diagnostics)}`);
    const song=await engine.load(plan,sources),power=[],tops=channels.map(()=>0);let peak=0;
    for(const part of [.1,.5,.9]){
      const x=await render(song,Math.round(song.length*part/128)*128,FRAMES,(n)=>{if(n%32===0)tops.forEach((top,i)=>{tops[i]=Math.max(top,...song.meter(i,32));});}),list=blocks(x);
      for(const c of x)for(const v of c){assert(Number.isFinite(v),`${id}: a sample is not a number`);peak=Math.max(peak,Math.abs(v));}
      assert(loudness(list)>-45,`${id}: nothing sounds at ${100*part} %`);
      power.push(...list);
    }
    // The mixer marks a channel above full scale with CLIP.
    tops.forEach((top,i)=>assert(top<=1,`${id}: channel ${channels[i]} peaks at ${top.toFixed(2)}`));
    assert.strictEqual(song.status().faults,0,`${id}: ${song.status().faulty} failed`);await song.dispose();
    const level=loudness(power);
    assert(peak<=.9,`${id}: peak ${peak}`);
    // The piano pieces keep the range of a recital. The others are mixed to similar levels.
    assert(category==="Chopin"?level>-36&&level<-14:level>-18&&level<-10,`${id}: ${level.toFixed(1)} LUFS`);
    report[id]=+level.toFixed(1);
  };
  await Promise.all([0,1].map(async()=>{while(left.length)await check(left.shift());}));
  console.log("PASS published songs sound",report);
})().catch(e=>{console.error(e);process.exit(1);});
