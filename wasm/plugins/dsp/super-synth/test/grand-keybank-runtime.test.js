'use strict';
/* Engine 9 (key-owned modal piano) through the built plugin: controls, lifecycle, rates and output. */
const path=require('path');
const {PluginHarness}=require('../../../../test/helpers/plugin-harness.cjs');
const {fundamentalPitch,inharmonicity}=require('./tools/grand-tuning.cjs');
const {tone}=require('./tools/grand-tone.cjs');
const R=path.resolve(__dirname,'../../../../../'),FILE='plugins/dsp/super-synth/plugin.wasm';
const BLOCK=128;let failures=0;
function check(name,ok,detail=''){console.log(`${ok?'PASS':'FAIL'} ${name}${detail?` ${detail}`:''}`);if(!ok)failures++;}
const on=(noteId,pitch,velocity=.7,offset=0)=>({kind:1,noteId,pitch,velocity,offset});
const off=(noteId,pitch,offset=0)=>({kind:2,noteId,pitch,velocity:0,offset});
class Piano{
  constructor(sampleRate=48000,over={},processMode=null){this.h=new PluginHarness(R,FILE,{sampleRate,maxFrames:BLOCK,processMode});this.sr=sampleRate;this.h.applyPreset('concert_grand');for(const[k,v]of Object.entries(over))this.h.setPlain(k,v);}
  d(field,key=0){return this.h.e.soraoto_supersynth_grand_diagnostic(field,key);}
  key(m){return this.d(5,m-21);}
  set(k,v){this.h.setPlain(k,v);}
  run(seconds,events=[]){const n=Math.max(1,Math.round(seconds*this.sr/BLOCK)),out=[new Float32Array(n*BLOCK),new Float32Array(n*BLOCK)];
    for(let b=0;b<n;b++){const o=this.h.process(BLOCK,{events:b?[]:events})[0];out[0].set(o[0],b*BLOCK);out[1].set(o[1],b*BLOCK);}return out;}
  reset(){const e=this.h.e;e.soraoto_plugin_stop_processing();e.soraoto_plugin_reset();e.soraoto_plugin_start_processing();}
  close(){this.h.close();}
}
const peak=x=>x.reduce((m,c)=>c.reduce((a,v)=>Math.max(a,Number.isFinite(v)?Math.abs(v):Infinity),m),0);
const rms=(x,a=0,b=x.length)=>{let s=0;for(let i=a;i<b;i++)s+=x[i]*x[i];return Math.sqrt(s/(b-a));};

{ // every key speaks, stays finite and below full scale
  const levels=[];let bad=0;
  for(let m=21;m<=108;m+=3){const p=new Piano(),o=p.run(.4,[on(1,m,1)]),k=peak(o);if(!(k>1e-3&&k<1)||p.d(1))bad++;levels.push(`${m}:${(20*Math.log10(k)).toFixed(0)}`);p.close();}
  check('all keys speak below full scale',!bad,levels.join(' '));
}
{ // resonance limit while playing, every partial while rendering offline
  const play=(mode,m)=>{const p=new Piano(48000,{sustain_pedal:1},mode);p.run(.1);const free=p.d(4),o=p.run(1,[on(1,m,.8)]),end=p.d(4),ok=!p.d(1);p.close();return{free,o,end,ok};};
  const rows=[];let good=true;
  for(const m of [36,60,96]){const live=play('realtime',m),full=play('offline',m),plain=play(null,m);let d=0;for(let c=0;c<2;c++)for(let i=0;i<live.o[c].length;i++)d+=(live.o[c][i]-full.o[c][i])**2;
    const db=10*Math.log10(d/(full.o[0].length*(rms(full.o[0])**2+rms(full.o[1])**2)));rows.push(`${m}: ${live.end}/${full.end} modes, ${db.toFixed(0)} dB`);
    good=good&&live.ok&&full.ok&&live.free<=4000&&live.end<=4300&&full.free>12000&&full.end>=full.free&&db<-20&&plain.o[0].every((x,i)=>x===live.o[0][i]);}
  check('pedal resonance is limited in playback and complete offline',good,rows.join(', '));
}
{ // velocity
  let last=0,ok=true;for(const v of [.1,.3,.5,.7,.9,1]){const p=new Piano(),k=rms(p.run(.3,[on(1,60,v)])[0]);ok=ok&&k>last;last=k;p.close();}
  check('louder with velocity',ok);
}
{ // output controls never touch the mechanics
  const hash=over=>{const p=new Piano(48000,over);p.run(.1,[on(1,48),on(2,60),on(3,79)]);const x=p.d(6);p.close();return x;},base=hash({});
  const cases={amp_decay:.5,amp_sustain:.2,amp_release:.1,filter_cutoff:400,voice_gain:.1,master_gain:.1,output_width:.5,piano_stereo_width:.1,piano_soundboard_mix:.2,piano_hammer_noise:1,saturation:.5};
  const bad=Object.entries(cases).filter(([k,v])=>hash({[k]:v})!==base).map(x=>x[0]);
  check('output controls leave mechanics bit-identical',!bad.length,bad.join(','));
}
{ // note expression
  const run=kind=>{const p=new Piano();p.run(.02,[on(1,60)]);p.run(.1,kind?[{kind:3,noteId:1,expressionId:kind,value:.2,offset:0}]:[]);const x=p.d(6);p.close();return x;},base=run(0);
  check('note expression leaves mechanics bit-identical',[1,2,3,4,5].every(k=>run(k)===base));
}
{ // sympathetic resonance
  const p=new Piano(48000,{piano_sympathetic:0,sustain_pedal:1});p.run(.5,[on(1,48,1)]);let moving=0;for(let m=21;m<=108;m++)if(m!==48&&p.key(m)!==0)moving++;
  check('sympathetic 0 keeps every unstruck string at rest',moving===0&&p.key(48)>0,`moving=${moving}`);p.close();
  const q=new Piano();q.run(.5,[on(1,48,1)]);check('nominal sympathetic moves unstruck strings',q.key(60)>0);q.close();
}
{ // same mechanical trace for one core rate
  for(const core of [44100,48000]){const hashes=new Set();let bad='';
    for(const mult of [1,2,4])for(const os of ['off','x2','x4'].slice(0,3)){let p;try{p=new Piano(core*mult,{oversample:os});}catch(e){bad+=`${core*mult}/${os}: ${e.message}`;continue;}
      const blocks=Math.round(.064*core/32);for(let b=0;b<blocks;b++)p.h.process(32*mult,{events:b?[]:[on(1,48),on(2,72)]});if(p.d(0)!==core)bad+=` core=${p.d(0)}`;hashes.add(p.d(6));p.close();}
    check(`one mechanical trace at core ${core}`,hashes.size===1&&!bad,`traces=${hashes.size}${bad}`);}
}
{ // treble hammers: a harder strike must not cancel the fundamental
  const bad=[];let least=99;for(let key=78;key<=108;key+=2){let last=-999;for(const v of [31,45,61,77,93,109,124]){const p=new Piano(),o=p.run(.25,[on(1,key,v/127)]);p.close();const x=20*Math.log10(Math.hypot(rms(o[0]),rms(o[1])));if(x<=last)bad.push(`${key}@${v}`);least=Math.min(least,x-last);last=x;}}
  check('treble level rises with velocity',!bad.length,`smallest step ${least.toFixed(1)} dB ${bad.join(' ')}`);
}
{ // no key may drop out between its neighbours, in stereo or in mono
  const st=[],mo=[];for(let key=55;key<=96;key++){const p=new Piano(),o=p.run(.5,[on(1,key,.6)]);p.close();const m=o[0].map((x,i)=>x+o[1][i]);st.push(10*Math.log10(rms(o[0])**2+rms(o[1])**2));mo.push(20*Math.log10(rms(m)*Math.SQRT1_2));}
  const dip=a=>{let w=[0,0];for(let i=3;i<a.length-3;i++){const d=(a[i-3]+a[i-2]+a[i+2]+a[i+3])/4-a[i];if(d>w[0])w=[d,55+i];}return w;},s=dip(st),m=dip(mo);
  check('keys are even in level',s[0]<2.5&&m[0]<5,`deepest dip ${s[0].toFixed(1)} dB at MIDI ${s[1]}, mono ${m[0].toFixed(1)} dB at MIDI ${m[1]}`);
}
{ // fundamental of every key against the piano's tuning, measured directly: strongest frequency within 40 cents of it, 0.1-1.1 s.
  // Only the struck strings sound (other keys' free strings ring near the top notes), and no step skips a 1 s window's peak.
  let worst=0,at=0;for(let key=21;key<=108;key++){const p=new Piano(48000,{piano_sympathetic:0}),o=p.run(1.1,[on(1,key,.6)]);p.close();const f=440*2**((fundamentalPitch(key)-69)/12),n=48000;
    const power=c=>{const w=2*Math.PI*f*2**(c/1200)/48000,k=2*Math.cos(w);let e=0;for(const x of o){let a=0,b=0;for(let i=0;i<n;i++){const y=x[4800+i]*(.5-.5*Math.cos(2*Math.PI*i/n))+k*a-b;b=a;a=y;}e+=a*a+b*b-k*a*b;}return e;};
    const grid=Math.min(8,1731/f);let step=grid,c=0;for(let i=-40,top=-1;i<=40;i+=grid){const e=power(i);if(e>top){top=e;c=i;}}while(step>.1){step/=2;const l=power(c-step),m=power(c),r=power(c+step);if(l>m&&l>r)c-=step;else if(r>m)c+=step;}
    if(Math.abs(c)>Math.abs(worst)){worst=c;at=key;}}
  check('fundamental of all 88 keys in tune',Math.abs(worst)<3,`worst ${worst.toFixed(1)} cents at MIDI ${at}`);
}
{ // sound left after release, against Salamander Grand Piano V3 (release resonance samples as mapped by its SFZ)
  // dB relative to the held tone just before release: 0.10-0.35, 0.35-0.60, 0.60-1.00 and 1.00-1.60 s after it
  const recorded={21:[-31,-42,-51,-59],24:[-24,-40,-51,-59],27:[-35,-47,-54,-59],30:[-32,-45,-51,-61],33:[-29,-38,-49,-58],36:[-26,-39,-45,-52],39:[-31,-43,-51,-56],42:[-27,-42,-52,-58],45:[-29,-46,-52,-58],48:[-31,-42,-48,-55],51:[-28,-40,-47,-56],54:[-28,-38,-46,-53],57:[-32,-43,-51,-56],60:[-29,-42,-47,-54],63:[-31,-40,-44,-50],66:[-28,-37,-45,-51],69:[-23,-34,-35,-48],72:[-24,-31,-38,-42],75:[-27,-37,-44,-49],78:[-15,-22,-27,-34],81:[-28,-33,-38,-43],84:[-25,-32,-36,-40],87:[-25,-32,-37,-40]};
  const W=[[-.15,0],[.1,.35],[.35,.6],[.6,1],[1,1.6]],rows=[];let sum=0,early=0,n=0;
  for(const [key,want] of Object.entries(recorded)){const p=new Piano(),e=W.map(()=>[0,0]);const add=(o,t0)=>{for(let i=0;i<o[0].length;i++){const t=t0+i/48000;W.forEach((w,j)=>{if(t>=w[0]&&t<w[1]){e[j][0]+=o[0][i]**2+o[1][i]**2;e[j][1]+=2;}});}};
    add(p.run(1,[on(1,+key,91/127)]),-1);add(p.run(1.6,[off(1,+key)]),0);p.close();const d=e.map(x=>10*Math.log10(x[0]/x[1]+1e-30)),got=d.slice(1).map(x=>x-d[0]);
    want.forEach((x,i)=>sum+=Math.abs(got[i]-x));early+=Math.abs(got[0]-want[0]);n++;rows.push(`${key}:${got.map(x=>x.toFixed(0)).join('/')}`);}
  check('release resonance follows the recordings',sum/(4*n)<6&&early/n<4.5,`mean error ${(sum/(4*n)).toFixed(1)} dB, first window ${(early/n).toFixed(1)} dB; ${rows.join(' ')}`);
}
{ // tone against Salamander Grand Piano V3: partials 1-10 at MIDI velocity 40 and 109, dB relative to their sum; waver as in grand-tone.cjs
  const recorded={21:{soft:[-45,-30,-3,-8,-7,-11,-16,-33,-24,-15],hard:[-43,-29,-3,-8,-7,-12,-15,-33,-23,-15],waver:0.11},
    27:{soft:[-48,-8,-5,-8,-6,-15,-14,-32,-25,-21],hard:[-45,-8,-5,-8,-6,-14,-12,-30,-22,-18],waver:0.08},
    33:{soft:[-39,-4,-4,-14,-10,-20,-18,-40,-27,-25],hard:[-40,-3,-5,-15,-11,-19,-16,-38,-25,-23],waver:0.41},
    39:{soft:[-5,-4,-11,-11,-13,-17,-18,-38,-24,-26],hard:[-5,-3,-11,-12,-13,-17,-18,-37,-21,-23],waver:0.83},
    45:{soft:[-2,-6,-11,-16,-15,-14,-19,-37,-22,-26],hard:[-3,-7,-9,-15,-16,-13,-16,-32,-17,-20],waver:1.71},
    48:{soft:[-6,-2,-11,-15,-16,-20,-21,-36,-30,-28],hard:[-7,-2,-10,-15,-15,-20,-19,-32,-24,-23],waver:1.33},
    54:{soft:[-3,-5,-10,-16,-16,-17,-13,-40,-35,-34],hard:[-4,-6,-11,-15,-14,-17,-10,-33,-26,-25],waver:0.24},
    60:{soft:[-3,-3,-23,-21,-26,-22,-29,-41,-46,-47],hard:[-4,-2,-23,-19,-22,-21,-20,-28,-32,-27],waver:1.4},
    66:{soft:[-1,-8,-23,-25,-39,-46,-49,-53,-76,-78],hard:[-1,-7,-21,-22,-31,-34,-38,-37,-56,-55],waver:0.97},
    72:{soft:[0,-16,-25,-34,-37,-39,-43,-55,-62,-85],hard:[0,-14,-19,-30,-29,-29,-32,-49,-46,-70],waver:2.85},
    78:{soft:[0,-23,-38,-51,-71,-58,-76,-75,-77,-90],hard:[0,-22,-35,-46,-53,-49,-66,-64,-56,-80],waver:3.33}};
  const mean=x=>x.reduce((a,b)=>a+b,0)/x.length,level=[],touch=[],waver=[],want=[],rows=[];
  for(const [name,r] of Object.entries(recorded)){const key=+name,[soft,hard]=[40,109].map(v=>{const p=new Piano(48000,{},'offline'),o=p.run(2,[on(1,key,v/127)]);p.close();return tone(o,440*2**((fundamentalPitch(key)-69)/12),inharmonicity(key));});
    const e=[];for(let k=0;k<10;k++){if(r.soft[k]>-35)e.push(Math.abs(soft.levels[k]-r.soft[k]));if(r.hard[k]>-35)e.push(Math.abs(hard.levels[k]-r.hard[k]));
      if(r.soft[k]>-35&&r.hard[k]>-35)touch.push(Math.abs(hard.levels[k]-soft.levels[k]-r.hard[k]+r.soft[k]));}
    level.push(...e);waver.push((soft.waver+hard.waver)/2);want.push(r.waver);rows.push(`${key}:${mean(e).toFixed(1)}`);}
  check('the tone follows the recordings',mean(level)<1.8,`mean error of partials ${mean(level).toFixed(2)} dB; ${rows.join(' ')}`);
  check('the tone changes with touch like the recordings',mean(touch)<1.3,`mean error ${mean(touch).toFixed(2)} dB`);
  check('the tone does not undulate more than the recordings',mean(waver)<=mean(want),`${mean(waver).toFixed(2)} dB, recordings ${mean(want).toFixed(2)} dB`);
}
{ // no upper partial may escape the felt and whistle on after a release
  const rows=[];let most=0;for(const key of [24,33,40,48,57,60]){const p=new Piano();p.run(1,[on(1,key,.7)]);const o=p.run(1.2,[off(1,key)]);p.close();const a=16800,n=38400,f0=440*2**((key-69)/12);
    const x=o.map(c=>Float64Array.from({length:n},(_,i)=>c[a+i]*(.5-.5*Math.cos(2*Math.PI*i/n)))),power=f=>{const k=2*Math.cos(2*Math.PI*f/48000);let e=0;for(const c of x){let u=0,v=0;for(let i=0;i<n;i++){const y=c[i]+k*u-v;v=u;u=y;}e+=u*u+v*v-k*u*v;}return e;};
    const tone=k=>{let m=0;for(let f=k*f0-3;f<=k*f0*1.012+3;f+=1.25)m=Math.max(m,power(f));return m;},t=[];for(let k=1;k<=20;k++)t.push(tone(k));const share=Math.max(...t.slice(4))/t.reduce((u,v)=>u+v,0);most=Math.max(most,share);rows.push(`${key}:${(100*share).toFixed(0)}%`);}
  check('no upper partial whistles on after a release',most<.6,`largest share of one partial above the fourth: ${rows.join(' ')}`);
}
{ // lifting the pedal: strings that only resonated must fade under their dampers, not lose their upper modes at once
  const keys=[57,64,69,81,85],p=new Piano(48000,{sustain_pedal:1},'offline');p.run(.1);p.run(1,keys.map((k,i)=>on(i+1,k,.35)));const before=p.run(.05);
  p.set('sustain_pedal',0);const after=p.run(.05,keys.map((k,i)=>off(i+1,k)));p.close();const x=[...before[0],...after[0]],edge=before[0].length;
  const jump=(a,b)=>{let m=0;for(let i=Math.max(a,4);i<b;i++)m=Math.max(m,Math.abs(x[i]-4*x[i-1]+6*x[i-2]-4*x[i-3]+x[i-4]));return m;},r=jump(edge-8,x.length)/jump(0,edge-8);
  check('lifting the pedal does not click',r<3,`sharpest step ${r.toFixed(2)} times the sound before`);
}
{ // the knock of case and key bed below the note, 100 to at most 700 Hz at 0.02-0.10 s, against the whole note (Salamander Grand Piano V3, velocity 93)
  const recorded={57:-37,63:-40.1,69:-38,75:-38,81:-32.3,87:-29.8,93:-34.3,99:-29.9,105:-23.9},rows=[];let sum=0,n=0;for(const [key,want] of Object.entries(recorded)){const p=new Piano(),o=p.run(.5,[on(1,+key,93/127)]);p.close();let e=0,t=0;
    for(const x of o){for(const v of x)t+=v*v;for(let f=100;f<=Math.min(700,.8*440*2**((key-69)/12));f+=12.5){const w=2*Math.PI*f/48000,k=2*Math.cos(w);let a=0,b=0;for(let i=0;i<3840;i++){const y=x[960+i]*(.5-.5*Math.cos(2*Math.PI*i/3840))+k*a-b;b=a;a=y;}e+=a*a+b*b-k*a*b;}}
    const got=10*Math.log10(e/t/3840);sum+=Math.abs(got-want);n++;rows.push(`${key}:${got.toFixed(1)}/${want}`);}
  check('the knock of a blow follows the recordings',sum/n<4,`mean error ${(sum/n).toFixed(1)} dB; ${rows.join(' ')}`);
}
{ // the key meeting its bed: 100-400 Hz grows after the blow, 16-48 ms against the first 11 ms (Salamander Grand Piano V3, mean of the keys below at velocity 93)
  const rows=[];let sum=0,n=0;for(let key=84;key<=108;key+=3){const p=new Piano(),o=p.run(.1,[on(1,key,93/127)]);p.close();
    const level=(from,len)=>{let e=0;for(const x of o)for(let f=100;f<=400;f+=12.5){const w=2*Math.PI*f/48000,k=2*Math.cos(w);let a=0,b=0;for(let i=0;i<len;i++){const y=x[from+i]*(.5-.5*Math.cos(2*Math.PI*i/len))+k*a-b;b=a;a=y;}e+=a*a+b*b-k*a*b;}return 10*Math.log10(e/len/len);};
    const d=level(768,1536)-level(0,528);sum+=d;n++;rows.push(`${key}:${d.toFixed(1)}`);}
  check('the key bed is heard after the blow',Math.abs(sum/n+1.8)<13,`mean ${(sum/n).toFixed(1)} dB, recorded -1.8; ${rows.join(' ')}`);
}
{ // release, pedal and sostenuto
  const p=new Piano();p.run(.5,[on(1,60)]);const held=p.key(60);p.run(.7,[off(1,60)]);const damped=p.key(60);
  check('release damps the string',damped<held*1e-3,`${held.toExponential(2)} -> ${damped.toExponential(2)}`);p.close();
  const q=new Piano(48000,{sustain_pedal:1});q.run(.5,[on(1,60)]);const a=q.key(60);q.run(.7,[off(1,60)]);const b=q.key(60);q.set('sustain_pedal',0);q.run(.7);const c=q.key(60);
  check('sustain pedal holds, then damps',b>a*.05&&c<a*1e-3,`${a.toExponential(2)} ${b.toExponential(2)} ${c.toExponential(2)}`);q.close();
  const s=new Piano();s.run(.2,[on(1,60)]);s.set('sostenuto_pedal',1);s.run(.1,[on(2,64)]);s.run(.7,[off(1,60),off(2,64)]);
  check('sostenuto holds only latched keys',(s.d(7,39)&1)===1&&(s.d(7,43)&1)===0);s.close();
}
{ // restrike and more notes than voices
  const p=new Piano(48000,{sustain_pedal:1});let k=0;for(let i=0;i<200;i++){const o=p.run(.0027,[on(i+1,21+(i*7)%88,1)]);k=Math.max(k,peak(o));}const o=p.run(1);k=Math.max(k,peak(o));
  let sounding=0;for(let m=21;m<=108;m++)if(p.key(m)>0)sounding++;
  check('200 full-force strikes over all keys stay finite and inside the output guard',p.d(1)===0&&Number.isFinite(k)&&k<1.21,`peak=${k.toFixed(3)} sounding=${sounding} modes=${p.d(4)}`);
  check('strings are not stolen with voices',sounding===88);check('free modes stay within the limit',p.d(4)<=11000+4*222,`modes=${p.d(4)}`);p.close();
}
{ // no click when a damped key drops its upper modes: the fourth difference hides the tone, a jump would stand out of its frame
  const p=new Piano();p.run(.3,[on(1,84,1)]);let y=Float64Array.from(p.run(1.1,[off(1,84)])[0]);for(let k=0;k<4;k++)y=y.map((v,i)=>i?v-y[i-1]:0);
  const frame=[];for(let i=Math.round(.1*48000);i+480<=y.length;i+=480){let m=0;for(let j=i;j<i+480;j++)m=Math.max(m,Math.abs(y[j]));frame.push(m);}let worst=0;for(let i=2;i<frame.length;i++)worst=Math.max(worst,frame[i]/Math.max(frame[i-1],frame[i-2]));
  check('mode reduction after release is inaudible',worst<2&&(p.d(7,63)&2)===0,`largest jump ${worst.toFixed(2)} times the frames before`);p.close();
}
{ // live parameter changes
  const p=new Piano();p.run(.2,[on(1,40,1),on(2,64,1),on(3,88,1)]);let k=0;for(let i=0;i<120;i++){p.set('piano_soundboard_size',(i*37%100)/100);p.set('piano_inharmonicity',(i*17%50)/100);p.set('piano_string_damping',(i*29%100)/100);p.set('piano_string_unison',(i*13%100)/100);k=Math.max(k,peak(p.run(.0027)));}
  check('live parameter changes stay finite',p.d(1)===0&&k<1,`peak=${k.toFixed(3)}`);
  p.run(.2);check('background rebuilds finish',p.d(8)===0,`pending=${p.d(8)}`);p.close();
}
{ // a sounding key keeps its note-on unison and inharmonicity
  const run=change=>{const p=new Piano(48000,{piano_sympathetic:0});p.run(.1,[on(1,60)]);if(change){p.set('piano_inharmonicity',.4);p.set('piano_string_unison',.1);}const o=p.run(.5)[0];p.close();return o;},a=run(0),b=run(1);let d=0;for(let i=0;i<a.length;i++)d+=(a[i]-b[i])**2;
  const ratio=20*Math.log10(Math.sqrt(d/a.length)/rms(a));check('a sounding key is not retuned',ratio<-20,`difference ${ratio.toFixed(0)} dB`);
}
{ // silence returns to zero work, reset is clean and repeatable
  const p=new Piano();p.run(.1,[on(1,60)]);p.run(.05,[off(1,60)]);const first=(p.reset(),p.run(.1,[on(1,60)]));p.reset();const second=p.run(.1,[on(1,60)]);
  let same=true;for(let i=0;i<first[0].length;i++)if(first[0][i]!==second[0][i])same=false;
  check('reset is repeatable',same);p.run(.1,[off(1,60)]);p.run(14);check('silent instrument goes to sleep',p.d(2)===0,`awake=${p.d(2)}`);check('sleeping output is zero',peak(p.run(.05))===0);p.close();
}
{ // a strike is soft felt, not a click: above about 9 kHz the preset adds little to the noiseless instrument
  const burst=o=>{let y=Float64Array.from(o);for(let k=0;k<4;k++)y=y.map((v,i)=>i?(v-y[i-1])/2:0);let m=0;for(let i=0;i+48<=y.length;i+=48)m=Math.max(m,rms(y,i,i+48));return m;};let worst=-99,at=0;
  for(const key of [45,60,75,87])for(const v of [.3,.6,.9]){const a=new Piano(48000,{piano_hammer_noise:0}),b=new Piano(),d=20*Math.log10(burst(b.run(.05,[on(1,key,v)])[0])/burst(a.run(.05,[on(1,key,v)])[0]));a.close();b.close();if(d>worst){worst=d;at=key;}}
  check('strike noise does not click',worst<6,`high-frequency burst at most ${worst.toFixed(1)} dB above the noiseless strike (MIDI ${at})`);
}
{ // the treble keeps the loudness range and the decay of the recorded grand (recordings: 14.4 dB on average, -30 dB)
  const level=(key,v)=>{const p=new Piano(),o=p.run(.5,[on(1,key,v/127)]);p.close();return 10*Math.log10(rms(o[0])**2+rms(o[1])**2);},rise=[];
  for(let key=90;key<=108;key+=3)rise.push(level(key,109)-level(key,40));const mean=rise.reduce((a,b)=>a+b)/rise.length;
  check('treble dynamics stay near the recordings',mean>12&&mean<19&&Math.max(...rise)<21,`velocity 40 to 109 adds ${rise.map(x=>x.toFixed(1)).join(' ')} dB, mean ${mean.toFixed(1)}`);
  const fall=[105,108].map(key=>{const p=new Piano(),o=p.run(.85,[on(1,key,77/127)]),e=(a,b)=>rms(o[0],a*48000,b*48000)**2+rms(o[1],a*48000,b*48000)**2;p.close();return 10*Math.log10(e(.5,.8)/e(.05,.15));}),f=(fall[0]+fall[1])/2;
  check('the top keys ring as long as the recordings',f>-40&&f<-20,`0.5-0.8 s against 0.05-0.15 s: ${fall.map(x=>x.toFixed(1)).join(' ')} dB`);
}
{ // level, sustain and hammer position against Salamander Grand Piano V3, velocity 77
  // RMS level in dB over 0-0.5 s and, up to C5, over 2-4 s after the onset
  const recorded={21:[-19,-29.1],24:[-19.1,-30.5],27:[-17.5,-27.2],30:[-18.3,-27.8],33:[-19,-33.9],36:[-19.1,-39.8],39:[-18.3,-34.7],42:[-17.1,-36.1],45:[-20.4,-33.1],48:[-19.6,-40.3],51:[-19.1,-43.3],54:[-21.2,-45.7],57:[-22.1,-40.2],60:[-18,-41.2],63:[-21.8,-43.2],66:[-21,-45],69:[-20.8,-52.5],72:[-21.1,-50.6],75:[-22.5],78:[-20.9],81:[-25.4],84:[-24.9],87:[-23.1],90:[-28],93:[-27.8],96:[-30],99:[-32.3],102:[-32.9],105:[-35.5],108:[-35.4]};
  const got={},comb=[];for(const key of Object.keys(recorded).map(Number)){const p=new Piano(48000,{},'offline'),o=p.run(key<=72?4.02:.52,[on(1,key,77/127)]);p.close();const lev=(a,b)=>10*Math.log10(rms(o[0],a*48000,b*48000)**2+rms(o[1],a*48000,b*48000)**2)-3.01;got[key]=key<=72?[lev(0,.5),lev(2,4)]:[lev(0,.5)];
    if(key<=48){const f1=440*2**((key-69)/12),B=Math.exp(.091294426*key-13.673026)+Math.exp(-.099259702*key-6.4708604),amp=n=>{const w=2*Math.PI*n*f1*Math.sqrt((1+B*n*n)/(1+B))/48000;let e=0;for(const x of o){let a=0,b=0;for(let i=0;i<24000;i++){const y=x[1200+i]*(.5-.5*Math.cos(2*Math.PI*i/24000));a+=y*Math.cos(w*i);b+=y*Math.sin(w*i);}e+=a*a+b*b;}return 10*Math.log10(e);};comb.push((amp(5)+amp(6)+amp(10)+amp(11))/4-(amp(8)+amp(9))/2);}}
  const keys=Object.keys(recorded).map(Number),gain=keys.reduce((s,k)=>s+got[k][0]-recorded[k][0],0)/keys.length,d=keys.map(k=>got[k][0]-recorded[k][0]-gain),mean=d.reduce((s,x)=>s+Math.abs(x),0)/d.length,worst=Math.max(...d.map(Math.abs));
  check('key-to-key loudness follows the recordings',mean<1.6&&worst<4.5,`mean error ${mean.toFixed(1)} dB, largest ${worst.toFixed(1)} dB; ${keys.map((k,i)=>`${k}:${d[i].toFixed(1)}`).join(' ')}`);
  const s=keys.filter(k=>k<=72).map(k=>got[k][1]-got[k][0]-recorded[k][1]+recorded[k][0]),bias=s.reduce((a,b)=>a+b)/s.length,spread=s.reduce((a,b)=>a+Math.abs(b),0)/s.length;
  check('notes sustain like the recordings',Math.abs(bias)<2&&spread<3.5,`level at 2-4 s: mean ${bias.toFixed(1)} dB, mean error ${spread.toFixed(1)} dB; ${s.map(x=>x.toFixed(1)).join(' ')}`);
  const dip=comb.reduce((a,b)=>a+b)/comb.length;check('bass hammers strike at about 1/8 of the string',dip>7,`mean ${dip.toFixed(1)} dB (recordings 10.9; single keys scatter by design); partials 8 and 9 below 5, 6, 10 and 11 by ${comb.map(x=>x.toFixed(0)).join(' ')} dB`);
}
{ // strike noise stays a small part of the attack
  const a=new Piano(48000,{piano_hammer_noise:0}),b=new Piano(48000,{piano_hammer_noise:1}),x=a.run(.05,[on(1,60)])[0],y=b.run(.05,[on(1,60)])[0];let s=0;for(let i=0;i<x.length;i++)s+=(x[i]-y[i])**2;const ratio=20*Math.log10(Math.sqrt(s/x.length)/rms(x));
  check('hammer noise is output-only and modest',ratio<-10&&ratio>-60,`${ratio.toFixed(1)} dB`);a.close();b.close();
}
console.log(`${failures?'FAIL':'PASS'} grand-keybank-runtime failures=${failures}`);process.exit(failures?1:0);
