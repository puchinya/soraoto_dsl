'use strict';
/* Plugin concert_grand against Salamander Grand Piano V3 note samples (needs flac).
 * usage: SORAOTO_WASM_BUILD_DIR=... node compare-grand-recordings.cjs <samples dir>
 * Octave bands are relative to the sound above 0.7 f0 over the first 0.68 s; no overall gain is compared. */
const path=require('path'),{execFileSync}=require('child_process');const {PluginHarness}=require('../../../../../test/helpers/plugin-harness.cjs');
const R=path.resolve(__dirname,'../../../../../../'),SR=48000,A=process.argv[2],NAME=['C','C#','D','D#','E','F','F#','G','G#','A','A#','B'],LAYER={40:4,77:10,109:14},keys=Array.from({length:30},(_,i)=>21+3*i),db=x=>10*Math.log10(x+1e-15);
function recording(m,v){const b=execFileSync('flac',['-dcs','--force-raw-format','--endian=little','--sign=signed',`${A}/${NAME[m%12]}${(m/12|0)-1}v${LAYER[v]}.flac`],{maxBuffer:1<<28});
  const n=Math.min(b.length/6|0,4*SR),x=[new Float64Array(n),new Float64Array(n)];for(let i=0;i<n;i++)for(let c=0;c<2;c++)x[c][i]=b.readIntLE(6*i+3*c,3)/2**23;return x;}
function plugin(m,v){const h=new PluginHarness(R,'plugins/dsp/super-synth/plugin.wasm',{sampleRate:SR,maxFrames:128}),n=3.5*SR,x=[new Float64Array(n),new Float64Array(n)];h.applyPreset('concert_grand');
  for(let p=0;p+128<=n;p+=128){const o=h.process(128,{events:p?[]:[{kind:1,noteId:1,pitch:m,velocity:v/127,offset:0}]})[0];x[0].set(o[0],p);x[1].set(o[1],p);}h.close();return x;}
function fft(re,im){const n=re.length;for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){[re[i],re[j]]=[re[j],re[i]];[im[i],im[j]]=[im[j],im[i]];}}
  for(let l=2;l<=n;l<<=1){const h=l>>1;for(let k=0;k<h;k++){const c=Math.cos(2*Math.PI*k/l),s=-Math.sin(2*Math.PI*k/l);for(let i=k;i<n;i+=l){const a=re[i+h]*c-im[i+h]*s,b=re[i+h]*s+im[i+h]*c;re[i+h]=re[i]-a;im[i+h]=im[i]-b;re[i]+=a;im[i]+=b;}}}}
function describe(x,m){const N=x[0].length,W=96;let s=0,top=0;const e=new Float64Array(N);for(let i=0;i<N;i++){s+=x[0][i]**2+x[1][i]**2;if(i>=W)s-=x[0][i-W]**2+x[1][i-W]**2;e[i]=s;top=Math.max(top,s);}let o=0;while(e[o]<top*.02)o++;
  const n=32768,f0=440*2**((m-69)/12),X=new Float64Array(n/2);for(const c of x){const re=new Float64Array(n),im=new Float64Array(n);for(let i=0;i<n;i++)re[i]=(c[o+i]||0)*(.5+.5*Math.cos(Math.PI*i/n));fft(re,im);for(let i=0;i<n/2;i++)X[i]+=re[i]**2+im[i]**2;}
  const band=(a,b)=>{let t=0;for(let i=Math.ceil(a*n/SR);i<Math.min(n/2,b*n/SR);i++)t+=X[i];return t;},tone=band(.7*f0,2e4);let cen=0,all=0;for(let i=1;i<n/2;i++){cen+=X[i]*i*SR/n;all+=X[i];}
  const L=(a,b)=>{let t=0,k=0;for(let i=o+a*SR|0;i<Math.min(N,o+b*SR);i++,k++)t+=x[0][i]**2+x[1][i]**2;return db(t/k);};let mid=0,side=0;for(let i=o;i<o+n;i++){mid+=(x[0][i]+x[1][i])**2;side+=(x[0][i]-x[1][i])**2;}
  return {band:Array.from({length:7},(_,k)=>f0*2**(k+.5)<2e4?db(band(f0*2**(k-.5),f0*2**(k+.5))/tone):NaN),low:db(band(0,.7*f0)/all),centroid:cen/all,decay:[L(.05,.15)-L(.45,.55),L(.45,.55)-L(1.4,1.6),L(1.4,1.6)-L(2.6,2.8)],level:L(0,.5),side:db(side/mid)};}
const z=a=>a.map(q=>(Number.isFinite(q)?q.toFixed(0):'-').padStart(4)).join(''),mean=a=>a.reduce((s,x)=>s+x,0)/a.length,D={};
for(const m of keys)for(const v of [40,77,109])D[m+'/'+v]=[describe(recording(m,v),m),describe(plugin(m,v),m)];
console.log('MIDI velocity 77 (layer 10). Bands: plugin minus recording, dB, octaves from the fundamental up. Decay: dB lost 0.1-0.5, 0.5-1.5, 1.5-2.7 s.');
for(const m of keys){const [r,p]=D[m+'/77'];console.log(String(m).padStart(3),'bands',z(p.band.map((x,i)=>x-r.band[i])),' decay rec',z(r.decay),' plugin',z(p.decay),' centroid x'+(p.centroid/r.centroid).toFixed(2),' below f0 rec/plugin',z([r.low,p.low]),' side/mid',z([r.side,p.side]));}
for(const v of [40,77,109]){const e=[],c=[],d=[];for(const m of keys){const [r,p]=D[m+'/'+v];p.band.slice(0,5).forEach((x,i)=>{if(r.band[i]>-35)e.push(Math.abs(x-r.band[i]));});c.push(Math.log2(p.centroid/r.centroid));p.decay.forEach((x,i)=>d.push(Math.abs(x-r.decay[i])));}
  console.log(`velocity ${v}: band error ${mean(e).toFixed(1)} dB (bands above -35 dB), centroid ${mean(c).toFixed(2)} octave mean, ${mean(c.map(Math.abs)).toFixed(2)} absolute, decay error ${mean(d).toFixed(1)} dB`);}
for(const [i,n] of [[0,'recording'],[1,'plugin   ']]){const o=mean(keys.map(m=>D[m+'/77'][i].level));console.log(n,'level re mean, velocity 77:',z(keys.map(m=>D[m+'/77'][i].level-o)));console.log(n,'level gain velocity 40 to 109:',z(keys.map(m=>D[m+'/109'][i].level-D[m+'/40'][i].level)));}
