// Fit targets from capture-grand-keys output: K-weighted and plain band energies in three windows, then partial levels.
// usage: node issue7-v3-keybank-sustain-targets.cjs <capture dir> <out dir> <part>/<parts>
const fs=require('fs');const SR=48000,N=262144;const [,,d,O,mod,tuned,all]=process.argv,[i0,st]=mod.split('/').map(Number);fs.mkdirSync(O,{recursive:true});
const cs=new Float64Array(N/2),sn=new Float64Array(N/2);for(let i=0;i<N/2;i++){cs[i]=Math.cos(2*Math.PI*i/N);sn[i]=-Math.sin(2*Math.PI*i/N)}
function fft(re,im,n){for(let i=1,j=0;i<n;i++){let b=n>>1;for(;j&b;b>>=1)j^=b;j^=b;if(i<j){let t=re[i];re[i]=re[j];re[j]=t;t=im[i];im[i]=im[j];im[j]=t}}for(let l=2;l<=n;l<<=1){const h=l>>1,s=N/l;for(let i=0;i<n;i+=l)for(let k=0,q=0;k<h;k++,q+=s){const c=cs[q],e=sn[q],x=re[i+k+h],y=im[i+k+h],a=x*c-y*e,b=x*e+y*c;re[i+k+h]=re[i+k]-a;im[i+k+h]=im[i+k]-b;re[i+k]+=a;im[i+k]+=b}}}
const kB=m=>Math.exp(.091294426*m-13.673026)+Math.exp(-.099259702*m-6.4708604);
function bq(f,b,a){const w=2*Math.PI*f/SR,c1=Math.cos(w),s1=Math.sin(w),c2=Math.cos(2*w),s2=Math.sin(2*w),nr=b[0]+b[1]*c1+b[2]*c2,ni=b[1]*s1+b[2]*s2,dr=1+a[0]*c1+a[1]*c2,di=a[0]*s1+a[1]*s2;return(nr*nr+ni*ni)/(dr*dr+di*di)}
const K2=f=>bq(f,[1.53512485958697,-2.69169618940638,1.19839281085285],[-1.69065929318241,.73248077421585])*bq(f,[1,-2,1],[-1.99004745483398,.99007225036621]);
const W=[[0,.5],[.5,1.5],[2,3.5]],E=[0,1.5,2.5,5.5,11.5,22.5,45.5],db=x=>10*Math.log10(x+1e-20);
let c=0;const keys=[];for(let m=21;m<=108;m+=all?1:3)keys.push(m);
for(const m of keys)for(const v of all?[77]:[31,54,77,109]){if(c++%st!==i0)continue;const b=fs.readFileSync(`${d}/${m}-${v}.f32`),x=new Float32Array(b.buffer,b.byteOffset,b.length/4),L=x.length/2;
 const f0=440*2**((m-69)/12);let F=f0,B=kB(m);const n1=32768,pr=[];
 const spec=(a,n)=>{const r=new Float64Array(N),q=new Float64Array(N);for(let i=0;i<n;i++){const h=.5-.5*Math.cos(2*Math.PI*i/n);r[i]=x[2*(a+i)]*h||0;q[i]=x[2*(a+i)+1]*h||0}fft(r,q,N);const P=new Float64Array(2*(N/2));for(let i=1;i<N/2;i++){const lr=(r[i]+r[N-i])/2,li=(q[i]-q[N-i])/2,rr=(q[i]+q[N-i])/2,ri=(r[N-i]-r[i])/2;P[2*i]=lr*lr+li*li;P[2*i+1]=rr*rr+ri*ri}return[P,n]};
 const S0=spec(0,24000),S2=spec(96000,72000);const pk=(S,f,w)=>{let t=0,at=f;const a=Math.round(f*2**(-w/1200)*N/SR),e=Math.round(f*2**(w/1200)*N/SR);let l=0,r=0;for(let i=Math.min(a,Math.floor(f*N/SR));i<=Math.max(e,a+1);i++){const s=S[0][2*i]+S[0][2*i+1];if(s>t){t=s;at=i*SR/N;l=S[0][2*i];r=S[0][2*i+1]}}const g=8/(S[1]*S[1]);return[at,l*g/1.0,r*g/1.0]};
 // tune f1 from strongest low partials
 if(tuned!=='1'){let s=0,n=0;for(const p of m<40?[3,4,5,6]:m<72?[1,2,3]:[1]){const g=p*F*Math.sqrt((1+B*p*p)/(1+B)),q=pk(S0,g,50);const w=q[1]+q[2];s+=w*Math.log2(q[0]/g);n+=w}F*=2**(s/n)}
 const fr=p=>p*F*Math.sqrt((1+B*p*p)/(1+B));let out=`${m} ${v} ${F.toFixed(4)}\n`;
 // brick-wall bands
 const band=(kw)=>{const R=[[],[],[]];const r0=new Float64Array(N),q0=new Float64Array(N);for(let i=0;i<Math.min(L,N);i++){r0[i]=x[2*i];q0[i]=x[2*i+1]}fft(r0,q0,N);for(let e=0;e<6;e++){const lo=fr(e?E[e]:.75),hi=fr(E[e+1]);if(lo>15000||(e===0&&0)){for(let w=0;w<3;w++)R[w].push(-200);continue}const r=new Float64Array(N),q=new Float64Array(N);for(let i=Math.ceil(lo*N/SR);i<Math.min(hi,15000)*N/SR;i++){const g=(kw?Math.sqrt(K2(i*SR/N)):1);r[i]=r0[i]*g;q[i]=-q0[i]*g;r[N-i]=r0[N-i]*g;q[N-i]=-q0[N-i]*g}fft(r,q,N);W.forEach((w,j)=>{let t=0;for(let i=w[0]*SR;i<w[1]*SR;i++)t+=r[i]*r[i]+q[i]*q[i];R[j].push(db(t/(N*N)/((w[1]-w[0])*SR)))})}return R};
 for(const kw of[0,1])for(const r of band(kw))out+=r.map(z=>z.toFixed(2)).join(' ')+'\n';
 let rows=[];for(let p=1;p<=48;p++){const f=fr(p);if(f>14000)break;const a=pk(S0,f,m<60?30:20),z=pk(S2,f,m<60?30:20);rows.push([db(a[1]),db(a[2]),db(z[1]+z[2])].map(z=>z.toFixed(2)).join(' '))}
 out+=rows.length+'\n'+rows.join('\n')+'\n';fs.writeFileSync(`${O}/${m}-${v}.txt`,out)}
