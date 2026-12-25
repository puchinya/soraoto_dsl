// A song that took the place of another sounds as if it had been loaded, whichever plugins went on. Plays nothing.
// engine/host/update.test.mjs checks edits while playing.
const assert=require("assert"),fs=require("fs"),os=require("os"),path=require("path"),R=path.resolve(__dirname,"..");

(async()=>{
  const {RATE,engine,read,render}=await import("../scripts/songs.mjs");
  const file=(id)=>path.join(R,"public/songs",`${id}.soraoto`),from=20*RATE,frames=Math.ceil(6*RATE/128)*128;
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),"soraoto-live-edit-"));
  try{
    const edited=(id,change)=>{const p=path.join(temporary,`${id}.soraoto`),text=fs.readFileSync(file(id),"utf8"),next=change(text);assert(next!==text,"the edit changed nothing");fs.writeFileSync(p,next);return p;};
    const first=await read(file("jazz-blue-lantern")),song=await engine.load(first.plan,first.sources),report={};
    for(const [name,p,exact] of [
      ["the same song",file("jazz-blue-lantern"),true],
      ["another tempo",edited("jazz-blue-lantern",(t)=>t.replace(/tempo: *\d+/,"tempo: 97")),true],
      ["other levels",edited("jazz-blue-lantern",(t)=>t.replace(/gain: *-?[\d.]+ *db/gi,"gain: -14db")),false],
      ["other effects",edited("jazz-blue-lantern",(t)=>t.replace("comp_threshold: -22db","comp_threshold: -14db").replace("decay: 0.9s","decay: 1.4s")),false],
      ["another song",file("techno-neon-relay"),true],
      ["a third song",file("jpop-after-rain-5pm"),true],
      ["back again",file("jazz-blue-lantern"),true],
    ]){
      const next=await read(p);
      assert(next.plan,`${name}: ${JSON.stringify(next.ir.diagnostics)}`);
      const fresh=await engine.load(next.plan,next.sources);
      await song.update(next.plan,next.sources);
      const [a,b]=[await render(song,from,frames),await render(fresh,from,frames)];
      let most=0,peak=0;
      a.forEach((x,c)=>x.forEach((v,i)=>{most=Math.max(most,Math.abs(v-b[c][i]));peak=Math.max(peak,Math.abs(v));}));
      await fresh.dispose();
      assert(peak>.01,`${name}: nothing sounds`);
      // A changed parameter takes another way to its value, but arrives there.
      assert(most<=(exact?0:1e-3),`${name}: differs by ${most}`);
      report[name]=most;
    }
    assert.strictEqual(song.status().faults,0);
    assert.deepStrictEqual(await song.dispose(),[]);
    console.log("PASS edited songs sound like loaded ones",report);
  }finally{fs.rmSync(temporary,{recursive:true});}
})().catch(e=>{console.error(e);process.exit(1);});
