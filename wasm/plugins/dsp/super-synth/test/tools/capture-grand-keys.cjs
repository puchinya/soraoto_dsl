// Onset-aligned 5 s stereo float files of 30 keys at 7 velocities, from the recordings or a plugin build.
// usage: SALAMANDER_SAMPLES=<flac dir> node capture-grand-keys.cjs rec|<wasm build dir> <out dir> <part>/<parts>[/all keys]
const {execFileSync}=require('child_process'),fs=require('fs');const [,,W,O,mod]=process.argv,R=require('path').resolve(__dirname,'../../../../../..'),A=process.env.SALAMANDER_SAMPLES;
const N=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'],SR=48000,L=5*SR,V=[[2,31],[4,40],[7,54],[10,77],[12,93],[14,109],[16,124]];fs.mkdirSync(O,{recursive:true});
let H;if(W!=='rec'){process.env.SORAOTO_WASM_BUILD_DIR=W;H=require(R+'/wasm/test/helpers/plugin-harness.cjs').PluginHarness;}
const [i0,step,all]=mod.split('/').map(Number);let c=0;
for(let m=21;m<=108;m+=all?1:3)for(const [l,v] of all?[[10,77]]:V){if(c++%step!==i0)continue;let x;const n=L+9600;
 if(W==='rec'){const b=execFileSync('flac',['-dcs','--force-raw-format','--endian=little','--sign=signed',`${A}/${N[m%12]}${(m/12|0)-1}v${l}.flac`],{maxBuffer:1<<28});const k=Math.min(b.length/6|0,n);x=[0,1].map(c=>{const y=new Float32Array(n);for(let i=0;i<k;i++)y[i]=b.readIntLE(6*i+3*c,3)/2**23;return y});}
 else{const h=new H(R,'plugins/dsp/super-synth/plugin.wasm',{sampleRate:SR,maxFrames:128,processMode:'offline'});x=[new Float32Array(n),new Float32Array(n)];h.applyPreset('concert_grand');for(let p=0;p+128<=n;p+=128){const o=h.process(128,{events:p?[]:[{kind:1,noteId:1,pitch:m,velocity:v/127,offset:0}]})[0];x[0].set(o[0],p);x[1].set(o[1],p);}h.close();}
 let s=0,top=0;const e=new Float64Array(n);for(let i=0;i<n;i++){s+=x[0][i]**2+x[1][i]**2;if(i>=96)s-=x[0][i-96]**2+x[1][i-96]**2;e[i]=s;if(i<24000)top=Math.max(top,s);}let o=0;while(e[o]<top*.02)o++;
 const f=new Float32Array(2*L);for(let i=0;i<L;i++){f[2*i]=x[0][i+o]||0;f[2*i+1]=x[1][i+o]||0}fs.writeFileSync(`${O}/${m}-${v}.f32`,Buffer.from(f.buffer));}
