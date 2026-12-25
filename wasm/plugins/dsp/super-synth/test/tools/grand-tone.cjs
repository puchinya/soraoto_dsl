'use strict';
/* Tone of one piano note, for comparing engine 9 with recordings. Channels start 0 at the onset; 48 kHz. */
const SR=48000,PARTIALS=10;

/* Complex amplitude of `frequency` in x[start,start+n), Hann window. */
function power(channels,frequency,start,n){
  const k=2*Math.cos(2*Math.PI*frequency/SR);let e=0;
  for(const x of channels){let a=0,b=0;for(let i=0;i<n;i++){const y=x[start+i]*(.5-.5*Math.cos(2*Math.PI*i/n))+k*a-b;b=a;a=y;}e+=a*a+b*b-k*a*b;}
  return e/(n*n);
}
/* Strongest frequency within 30 cents of partial k of a stiff string. */
function partialFrequency(channels,f0,B,k,start,n){
  const c=k*f0*Math.sqrt((1+B*k*k)/(1+B));let best=0,at=c;
  for(let d=-30;d<=30;d+=5){const f=c*2**(d/1200),e=power(channels,f,start,n);if(e>best){best=e;at=f;}}
  return at;
}
/* levels: partials 1-10 at 0.1-0.6 s in dB, relative to their sum.
 * waver: how far partials 1-6 stray from a smooth fade between 0.3 and 1.9 s, in dB. */
function tone(channels,f0,B){
  const levels=[],p=[],f=[];let sum=0;
  for(let k=1;k<=PARTIALS;k++){f[k]=partialFrequency(channels,f0,B,k,4800,24000);const e=power(channels,f[k],4800,24000);p.push(e);sum+=e;}
  for(const e of p)levels.push(10*Math.log10(e/sum+1e-9));
  let waver=0,weight=0;
  for(let k=1;k<=6;k++){
    const y=[];for(let t=.3;t<1.75;t+=.1)y.push(10*Math.log10(power(channels,f[k],Math.round(t*SR),7200)+1e-20));
    const n=y.length,X=y.map((_,i)=>i/(n-1)*2-1),fit=y.map(()=>0);   // subtract a parabola: Legendre terms 0-2
    for(const q of [()=>1,x=>x,x=>x*x-X.reduce((s,v)=>s+v*v,0)/n]){let a=0,b=0;X.forEach((x,i)=>{a+=y[i]*q(x);b+=q(x)**2;});X.forEach((x,i)=>{fit[i]+=a/b*q(x);});}
    const w=Math.max(0,levels[k-1]+35);waver+=w*Math.sqrt(y.reduce((s,v,i)=>s+(v-fit[i])**2,0)/n);weight+=w;
  }
  return{levels,waver:waver/weight};
}
module.exports={tone,PARTIALS};
