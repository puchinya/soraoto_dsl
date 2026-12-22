/* Generic voice path with repeated work removed. Every result is bit-identical to the plain
   per-sample code kept for the revision 5 build: the order of floating-point operations is the same. */
#ifndef SORAOTO_SUPERSYNTH_VOICE_FAST_H
#define SORAOTO_SUPERSYNTH_VOICE_FAST_H

/* Detune ratios change only with their parameters. */
static struct { int uni; float detune,semi,cents,ratio_b,spread[MAX_UNISON],a[MAX_UNISON],b[MAX_UNISON]; } g_unison;
static void unison_update(int uni,float detune){
  if(g_unison.uni==uni&&g_unison.detune==detune&&g_unison.semi==g_params[8]&&g_unison.cents==g_params[9])return;
  g_unison.uni=uni;g_unison.detune=detune;g_unison.semi=g_params[8];g_unison.cents=g_params[9];
  g_unison.ratio_b=fast_exp2(g_params[8]/12.0f);
  for(int u=0;u<uni;u++){
    float upos=uni==1?0.0f:((float)u/(float)(uni-1))*2.0f-1.0f;
    g_unison.spread[u]=upos;g_unison.a[u]=cents_factor(upos*detune);g_unison.b[u]=cents_factor(g_params[9]-upos*detune*0.37f);
  }
}

/* Table frames and pulse remap depend on the morph position, not on the unison voice. */
typedef struct { int f0,f1; float ft,pulse; } WtFrame;
static inline WtFrame wt_frame(float pos){
  WtFrame w;float p=clampf(pos,0.0f,1.0f)*(float)(WT_FRAMES-1);
  w.pulse=1.0f-clampf(absf(p-3.5f)/1.5f,0.0f,1.0f);
  w.f0=(int)p;w.f1=w.f0<WT_FRAMES-1?w.f0+1:w.f0;w.ft=p-(float)w.f0;return w;
}
static inline float wt_read(const WtFrame* w,float phase,float freq,float warp,float pw){
  phase=wrap01(phase);
  if(w->pulse>0.0001f){
    float remapped=phase<pw?(phase/pw)*0.5f:0.5f+((phase-pw)/(1.0f-pw))*0.5f;
    phase=lerpf(phase,remapped,w->pulse);
  }
  if(warp>0.0001f)phase=wrap01(phase+fast_sine(phase)*warp*0.115f);
  int mip=mip_for_freq(freq);float idx=phase*(float)WT_SIZE;
  int i0=(int)idx;if(i0>=WT_SIZE)i0=0;
  int i1=i0+1;if(i1>=WT_SIZE)i1=0;
  float it=idx-(float)i0;const float *t0=g_wt[w->f0][mip],*t1=g_wt[w->f1][mip];
  return lerpf(lerpf(t0[i0],t0[i1],it),lerpf(t1[i0],t1[i1],it),w->ft);
}

static inline void unison_render(Voice* q,int uni,float base_hz,float rate,float pos_a,float pos_b,float age_wave,float mod_pan,int audible,float* l,float* r){
  const float pd=g_params[P_PHASE_DISTORTION],sync=clampf(g_params[P_HARD_SYNC],0.0f,1.0f),sync_ratio=g_params[P_SYNC_RATIO];
  const float fm=g_params[13],ga=g_params[4],gb=g_params[5],ring=g_params[14],spread=g_params[12];
  const float warp_a=g_params[46],warp_b=g_params[47],pw=clampf(g_params[48],0.05f,0.95f);
  const float pan0=g_params[38]+q->expr_pan,pan1=q->voice_pan_bias*g_params[P_VOICE_PAN_SPREAD]*0.38f;
  const float pan2=age_wave*g_params[P_VOICE_PAN_SPREAD]*0.08f,pan3=mod_pan*.72f,hz_b=base_hz*g_unison.ratio_b;
  const int fms=clampi((int)(g_params[P_FM_SOURCE]+0.5f),0,2);
  const WtFrame wa=wt_frame(pos_a),wb=wt_frame(pos_b);
  const float drift=fms==2?fast_sine(q->drift_phase*7.13f+q->voice_timbre_bias*.37f):0.0f;
  float vl=0.0f,vr=0.0f;
  for(int u=0;u<uni;u++){
    float fa=base_hz*g_unison.a[u],fb=hz_b*g_unison.b[u];
    if(audible){
      float pa=phase_distort(q->phase_a[u],pd),pb=phase_distort(q->phase_b[u],-pd*.55f),a,b;
      if(sync>0.0f)pb=phase_lerp(pb,phase_distort(wrap01(q->phase_a[u]*sync_ratio),-pd*.65f),sync);
      if(fms==1){a=wt_read(&wa,pa,fa,warp_a,pw);b=wt_read(&wb,pb+a*fm*.18f,fb,warp_b,pw);}
      else if(fms==2){a=wt_read(&wa,pa+drift*fm*.12f,fa,warp_a,pw);b=wt_read(&wb,pb,fb,warp_b,pw);}
      else{b=wt_read(&wb,pb,fb,warp_b,pw);a=wt_read(&wa,pa+b*fm*0.18f,fa,warp_a,pw);}
      float mix=lerpf(a*ga+b*gb,a*b,ring);
      float pan=clampf(pan0+g_unison.spread[u]*spread+pan1+pan2+pan3,-1.0f,1.0f);
      vl+=mix*(0.70710678f*(1.0f-pan*0.62f));vr+=mix*(0.70710678f*(1.0f+pan*0.62f));
    }
    q->phase_a[u]=wrap01(q->phase_a[u]+fa/rate);q->phase_b[u]=wrap01(q->phase_b[u]+fb/rate);
  }
  *l=vl;*r=vr;
}

/* Both channels of the stereo filter share one set of coefficients. */
static inline void tpt_filter_pair(float* l,float* r,float cutoff,float resonance,float drive,int mode,float rate,Voice* q){
  float drv=1.0f+clampf(drive,0.0f,1.0f)*6.0f;
  float n=clampf(cutoff,20.0f,rate*0.445f)/rate,sn=fast_sine(n*0.5f),cs=fast_sine(n*0.5f+0.25f);
  if(absf(cs)<0.035f)cs=cs<0.0f?-0.035f:0.035f;
  float g=clampf(sn/cs,0.0001f,8.0f),k=2.0f-clampf(resonance,0.0f,0.96f)*1.90f,a1=1.0f/(1.0f+g*(g+k));
  float *io[2]={l,r},*s1[2]={&q->svf_ic1_l,&q->svf_ic1_r},*s2[2]={&q->svf_ic2_l,&q->svf_ic2_r};
  for(int c=0;c<2;c++){
    float v3=softclip(*io[c]*drv)-*s2[c],v1=(*s1[c]+g*v3)*a1,v2=*s2[c]+g*v1;
    v1=softclip(v1*1.04f);v2=softclip(v2*1.02f);
    *s1[c]=2.0f*v1-*s1[c];*s2[c]=2.0f*v2-*s2[c];
    *io[c]=mode==1?v1*1.45f:mode==2?v3-k*v1-v2:v2;
  }
}

/* Half-band decimator for both channels. Only outputs that survive decimation are computed,
   and a filter holding nothing but zeros is skipped. */
typedef float HbPair __attribute__((vector_size(16)));
typedef struct { HbPair z[2*HB_TAPS]; int pos,quiet; } HbStage;
static HbStage g_hb_stage[2];
static void hb_clear(void){
  for(int s=0;s<2;s++){for(int i=0;i<2*HB_TAPS;i++)g_hb_stage[s].z[i]=(HbPair){0};g_hb_stage[s].pos=0;g_hb_stage[s].quiet=HB_TAPS;}
}
static inline void hb_push(HbStage* s,float l,float r){
  int p=s->pos;HbPair x={l,r,0.0f,0.0f};s->z[p]=s->z[p+HB_TAPS]=x;
  s->pos=p+1==HB_TAPS?0:p+1;s->quiet=(l==0.0f&&r==0.0f)?(s->quiet<HB_TAPS?s->quiet+1:HB_TAPS):0;
}
static inline void hb_read(const HbStage* s,float* l,float* r){
  if(s->quiet==HB_TAPS){*l=*r=0.0f;return;}
  const HbPair* z=&s->z[(s->pos==0?HB_TAPS:s->pos)-1+HB_TAPS];HbPair y={0};
  for(int k=0;k<HB_TAPS;k++)y+=g_hb[k]*z[-k];
  *l=y[0];*r=y[1];
}
#endif
