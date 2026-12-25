// What the page loads, and how the server delivers it.
const assert=require("assert"),fs=require("fs"),path=require("path"),http=require("http"),vm=require("vm"),{spawn}=require("child_process"),R=path.resolve(__dirname,"..");
const html=fs.readFileSync(path.join(R,"index.html"),"utf8"),app=fs.readFileSync(path.join(R,"src/js/app.js"),"utf8");
const scripts=[...html.matchAll(/<script src="([^"]+)"/g)].map(m=>m[1]);
for(const name of ["language.js","player.mjs","app.js"])assert(scripts.includes(`assets/js/${name}`),`${name} is not loaded`);
assert(html.includes('SORAOTO_BUILD_ID="dev"'),"the build replaces this ID");
for(const old of ["OfflineAudioContext","createBiquadFilter","SoraotoAudioGraph","SoraotoInstruments"])assert(!app.includes(old),`app.js still uses ${old}`);

const get=(port,url)=>new Promise((resolve,reject)=>http.get({port,path:url,host:"127.0.0.1"},r=>{r.text="";r.setEncoding("latin1");r.on("data",d=>{r.text+=d;});r.on("end",()=>resolve(r));}).on("error",reject));
(async()=>{
  const port=20000+process.pid%20000,server=spawn(process.execPath,[path.join(R,"scripts/server.mjs"),"dev"],{env:{...process.env,PORT:String(port)},stdio:"ignore"});
  try{
    let page;
    for(let i=0;!page&&i<100;i++){page=await get(port,"/").catch(()=>null);if(!page)await new Promise(r=>setTimeout(r,50));}
    assert(page,"the server does not start");
    const served=["/",...scripts.map(s=>`/${s}`),"/assets/js/instruments.mjs","/assets/engine/host/engine.js","/assets/engine/host/worker.js","/assets/engine/host/sink.js","/assets/engine/host/thread.js","/assets/engine/host/cbor.js","/assets/engine/compiler/plan.mjs","/wasm/engine.wasm","/wasm/relay.wasm","/wasm/plugins/dsp/super-synth/plugin.wasm","/wasm/plugins/dsp/drum-machine/plugin.wasm"];
    for(const url of served){
      const r=await get(port,url);
      assert.strictEqual(r.statusCode,200,url);
      assert.strictEqual(r.headers["cross-origin-opener-policy"],"same-origin",url);
      assert.strictEqual(r.headers["cross-origin-embedder-policy"],"require-corp",url);
      if(url.startsWith("/assets/engine/host/")){assert(/^text\/javascript/.test(r.headers["content-type"]),url);assert(!/\.ts["']/.test(r.text),`${url} still names a TypeScript file`);assert.doesNotThrow(()=>new vm.Script(`(async()=>{${r.text.replace(/^export (?:type )?|^import .*$/gm,"").replace(/import\.meta/g,"({})")}\n})`),url);}
    }
    assert.strictEqual((await get(port,"/..%2f..%2fAGENTS.md")).statusCode,404);
    console.log("PASS page and server",{files:served.length});
  }finally{server.kill();}
})().catch(e=>{console.error(e);process.exitCode=1;});
