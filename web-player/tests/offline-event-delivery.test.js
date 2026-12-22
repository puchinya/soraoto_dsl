const fs=require("fs"),path=require("path"),vm=require("vm"),R=path.resolve(__dirname,"..");
const read=f=>fs.readFileSync(path.join(R,f),"utf8");
function check(x,m){if(!x)throw new Error(m);}
// The worklet answers a flush only after queueing everything sent before it.
let Processor;const sent=[];
vm.runInNewContext(read("src/worklets/soraoto-plugin-processor.js"),{AudioWorkletProcessor:class{},registerProcessor:(n,c)=>{Processor=c;},sampleRate:48000,currentFrame:0,console});
const p=Object.create(Processor.prototype);Object.assign(p,{disposed:false,queue:[],queueHead:0,port:{postMessage:m=>sent.push({...m,queued:p.queue.length})}});
for(let i=0;i<5;i++)p._onMessage({type:"note_on",noteId:i,frame:960});
p._onMessage({type:"flush",requestId:7});
check(sent.length===1&&sent[0].type==="flush_done"&&sent[0].requestId===7&&sent[0].queued===5,`flush answer ${JSON.stringify(sent)}`);
// Every plugin is flushed after scheduling and before the render starts.
const app=read("src/js/app.js"),flush=app.indexOf("await graph.flushPlugins"),start=app.indexOf("off.startRendering()");
check(flush>app.lastIndexOf("scheduleAudioClips(off",start)&&flush<start,"the offline render must wait for its events");
check(/flush_done/.test(read("src/js/plugin-host.js"))&&/flushPlugins/.test(read("src/js/audio-graph.js")),"flush is not wired");
console.log("PASS offline render waits for its events");
