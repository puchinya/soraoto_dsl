const fs=require("fs"),path=require("path"),vm=require("vm");
const R=path.resolve(__dirname,".."),app=fs.readFileSync(path.join(R,"src/js/app.js"),"utf8"),graph=fs.readFileSync(path.join(R,"src/js/audio-graph.js"),"utf8");
function check(x,m){if(!x)throw new Error(m);}
(async()=>{
  const hint=Number(app.match(/latencyHint:\s*([\d.]+)/)?.[1]);
  check(hint>=.1&&hint<=.25,`dense songs need a deep playback buffer, latencyHint is ${hint}`);
  check(/leadIn=.*\+\(Number\(ac\.baseLatency\)\|\|0\)/.test(app),"start lead-in does not cover the buffer rendered ahead");
  const stop=app.slice(app.indexOf("async function stopPlayback"),app.indexOf("async function loadAudioBuffer"));
  check(stop.indexOf("fadeOut")>0&&stop.indexOf("fadeOut")<stop.indexOf("n.stop()")&&stop.indexOf("fadeOut")<stop.indexOf("disposeActiveGraph"),"stop cuts the sound before fading it");

  // Run the real fade against a clock that advances one buffer at a time.
  const body=graph.slice(graph.indexOf("async fadeOut("),graph.indexOf("async dispose(){"));
  const calls=[],gain={value:.8,cancelScheduledValues:t=>calls.push(["cancel",t]),setValueAtTime:(v,t)=>calls.push(["set",v,t]),linearRampToValueAtTime:(v,t)=>calls.push(["ramp",v,t])};
  const ctx={state:"running",currentTime:10,baseLatency:.17},timer=setInterval(()=>{ctx.currentTime+=.17;},20);
  const o=vm.runInNewContext(`let disposed=false;({${body}})`,{ctx,entries:new Map([["Master",{masterStartGain:{gain}}]]),performance,setTimeout,Promise,Number});
  await o.fadeOut();clearInterval(timer);
  const set=calls.find(c=>c[0]==="set"),ramp=calls.find(c=>c[0]==="ramp");
  check(set[1]===.8&&set[2]>=10.17,"fade starts inside audio that is already rendered");
  check(ramp[1]===0&&ramp[2]-set[2]>=.01,"fade is too short to avoid a click");
  check(ctx.currentTime>=ramp[2],"fade returned before it was rendered");
  ctx.state="suspended";const n=calls.length;await o.fadeOut();check(calls.length===n,"a suspended context must not wait for a fade");
  console.log("PASS playback buffer and stop fade",{hint});
})().catch(e=>{console.error(e);process.exit(1);});
