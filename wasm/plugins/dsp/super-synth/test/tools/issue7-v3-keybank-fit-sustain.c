/* Fit of revision 6 strike position, hammer, string loss, board and output to band levels over 0-0.5, 0.5-1.5 and
 * 2-3.5 s and to partial levels, for all recorded keys at four velocities (issue7-v3-keybank-sustain-targets.cjs).
 * Damped Gauss-Newton with priors around the start profile; keys between recorded ones are held even by smoothness terms.
 * build: clang "-DCS=.25" "-DCAP=.8" "-DCAP2=1.6" "-DLTOP=1.6" "-DWPAN=1.5" -O3 -march=native -ffast-math -fno-finite-math-only -fblocks (macOS)
 * usage: fit-sustain <profile> <targets> <out> <prior scale> <0 report | 1 fit> <0 all, 1 even, 2 odd recorded keys>
 *        <1: strike positions before this fit> <seconds> [<start profile> with its .x file | -] [level scale] */
#define KEYBANK_FIT_PROFILE
#include "issue7-v3-keybank-model.h"
#include <complex.h>
#include <dispatch/dispatch.h>
#include <time.h>
typedef double complex cplx;
#define NN 88
#define NV 4
#define PMAX 48
#define NH0 5
#define NHP (4*HKNOTS+SKNOTS+3)
#define NP (3+NHP+7*NBOARD)
static const int vels[NV]={31,54,77,109};
typedef struct{int midi,rec,np;double f[PMAX],kw[PMAX];int oc[PMAX];struct{double b[3][6],k[3][6],L[3],Lt[3];double pl[PMAX],pr[PMAX],p2[PMAX];int n;}v[NV];}Note;
static Note nt[NN];static double Fb[NN][NV][PMAX],x0[NP],sd[NP],scale_=1,G;static int tr_=0;static double Z[3][3][2];
static int train(int i){return !nt[i].rec||!tr_||((i/3)&1)==(tr_==2);}
static int velsof(int i){return nt[i].rec?NV:1;}
static double bqm(double f,double b0,double b1,double b2,double a1,double a2){double w=2*PI*f/48000;cplx z=cexp(-I*w);cplx h=(b0+b1*z+b2*z*z)/(1+a1*z+a2*z*z);return creal(h*conj(h));}
static double K2(double f){return bqm(f,1.53512485958697,-2.69169618940638,1.19839281085285,-1.69065929318241,.73248077421585)*bqm(f,1,-2,1,-1.99004745483398,.99007225036621);}
static double CJ(int j){return j<11?.8:j<=17?CAP:j<=20?CAP2:2.5;}
/* x: loss0 loss1 lossTop | hK hP hm hl sx vel(3) | board */
static void unpack(const double*x,Profile*P){*P=g_prof;P->loss[0]=exp(x[0]);P->loss[1]=exp(x[1]);P->ls[1]=fmin(exp(x[2]),LTOP);const double*y=x+3;for(int k=0;k<HKNOTS;k++){P->hP[k]=clampd(y[6+k],1.05,4.5);P->hK[k]=exp(y[k]-P->hP[k]*log(2e-4));P->hm[k]=exp(y[12+k]);P->hl[k]=clampd(exp(y[18+k]),.02,1.5);}for(int k=0;k<SKNOTS;k++)P->sx[k]=clampd(y[24+k],.045,.17);for(int k=0;k<3;k++)P->hv[k]=exp(y[24+SKNOTS+k]);
 for(int j=0;j<NBOARD;j++){const double*z=x+3+NHP+7*j;P->bf[j]=exp(z[0]);P->bq[j]=clampd(exp(z[1]),2.5,30);for(int q=0;q<3;q++)P->bc[j][q]=CJ(j)*tanh(z[2+q]/CJ(j));P->out[j][0]=z[5];P->out[j][1]=z[6];}}
static void pack(const Profile*P,double*x){x[0]=log(P->loss[0]);x[1]=log(P->loss[1]);x[2]=log(P->ls[1]);double*y=x+3;for(int k=0;k<HKNOTS;k++){y[k]=log(P->hK[k])+P->hP[k]*log(2e-4);y[6+k]=P->hP[k];y[12+k]=log(P->hm[k]);y[18+k]=log(P->hl[k]);}for(int k=0;k<SKNOTS;k++)y[24+k]=P->sx[k];for(int k=0;k<3;k++)y[24+SKNOTS+k]=log(P->hv[k]);
 for(int j=0;j<NBOARD;j++){double*z=x+3+NHP+7*j;z[0]=log(P->bf[j]);z[1]=log(P->bq[j]);for(int q=0;q<3;q++)z[2+q]=CJ(j)*atanh(clampd(P->bc[j][q]/CJ(j),-.93,.93));z[5]=P->out[j][0];z[6]=P->out[j][1];}}
static int oldx;
static void contact(const Profile*P,int i,int v,double*out){static __thread Piano*p[NN];int m=nt[i].midi;if(!p[i]){p[i]=calloc(1,sizeof(Piano));piano_init(p[i],48000,1,m,m,3);for(int l=0;l<p[i]->ns;l++){p[i]->s[l].active=1;string_coeffs(p[i],&p[i]->s[l],0,0,contact_substeps(m));}}
 static const double so[3]={0,1,-.82};Piano*q=p[i];String*ls[3];double key=(m-21)/87.,uni=clampd((m-29)/43.,0,1),fs=48000.*contact_substeps(m);
 for(int l=0;l<q->ns;l++){String*s=ls[l]=&q->s[l];memset(s->q,0,s->n*8);memset(s->v,0,s->n*8);double xh=oldx?clampd(.15905-.05*key+(.0022+.0065*uni)*so[l],.07,.175):table(strike_key,P->sx,SKNOTS,m,0)*(1+(.0022+.0065*uni)/.14*so[l]);if(xh!=s->xh){s->xh=xh;for(int n=0;n<s->n;n++)s->phi[n]=sin((n+1)*PI*xh)/cos(PI*s->f[n]/fs);}}
 Hammer h={.on=1,.key=m-21,.v=v==3?P->hv[3]:P->hv[v]};h.loss=table(hammer_key,P->hl,HKNOTS,m,0);h.m=table(hammer_key,P->hm,HKNOTS,m,1);h.K=table(hammer_key,P->hK,HKNOTS,m,1);h.p=table(hammer_key,P->hP,HKNOTS,m,0);
 double R;for(int t=0;t<720&&(h.on||t<2);t++)if(!key_step(q,ls,q->ns,&h,0,&R,0)){for(int n=0;n<PMAX;n++)out[n]=NAN;return;}
 for(int n=0;n<nt[i].np;n++){double a=0;for(int l=0;l<q->ns;l++){String*s=ls[l];if(n<s->n)a+=fabs(s->r[n])*s->k[n]*sqrt(s->q[n]*s->q[n]+s->m/s->k[n]*s->v[n]*s->v[n]);}out[n]=a;}}
static void contacts(const double*x,double Fo[NN][NV][PMAX],int all){Profile P;unpack(x,&P);const Profile*pp=&P;dispatch_apply(NN,dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^(size_t i){if(all||train((int)i)){if(nt[i].rec)for(int v=0;v<NV;v++)contact(pp,(int)i,v,Fo[i][v]);else contact(pp,(int)i,2,Fo[i][2]);}});}
static double db(double v){return 10*log10(v+1e-20);}
typedef struct{double mono,b[3][6],L[3],l[PMAX],r[PMAX],p2[PMAX];}Pred;
static void predict(const Profile*P,int i,const double Fi[NV][PMAX],Pred*o){int m=nt[i].midi,N=key_lanes(m);double w[3],TL=key_tension(m)/key_length(m);key_zone(m,w);static const double key_l[2]={96,102};
 double MO[NV]={0},ST[NV]={0},B[NV][3][6]={{{0}}},KL[NV][3]={{0}},lsx=table(key_l,(const double[2]){1,P->ls[1]},2,m,1);
 for(int n=0;n<nt[i].np;n++){double f=nt[i].f[n],om=2*PI*f;cplx H[NBOARD],Y[3][3]={{0}},A[3][3],V[3],fe[3];
  for(int j=0;j<NBOARD;j++){double wj=2*PI*P->bf[j]*1.0528;H[j]=I*om/(wj*wj-om*om+I*om*wj/P->bq[j]);for(int a=0;a<3;a++)for(int b=0;b<3;b++)Y[a][b]+=P->bc[j][a]*P->bc[j][b]*H[j];}
  for(int a=0;a<3;a++){V[a]=0;for(int b=0;b<3;b++){A[a][b]=a==b;V[a]+=Y[a][b]*w[b];for(int c=0;c<3;c++)A[a][b]+=Y[a][c]*(Z[c][b][0]/(I*om)+I*om*Z[c][b][1]);}}
  for(int a=0;a<3;a++)for(int r=0;r<3;r++)if(r!=a){cplx g=A[r][a]/A[a][a];for(int c=a;c<3;c++)A[r][c]-=g*A[a][c];V[r]-=g*V[a];}
  for(int a=0;a<3;a++)V[a]/=A[a][a];for(int a=0;a<3;a++){fe[a]=w[a];for(int b=0;b<3;b++)fe[a]-=(Z[a][b][0]/(I*om)+I*om*Z[a][b][1])*V[b];}
  cplx y=w[0]*V[0]+w[1]*V[1]+w[2]*V[2],gl=0,gr=0;for(int j=0;j<NBOARD;j++){cplx q=H[j]*(P->bc[j][0]*fe[0]+P->bc[j][1]*fe[1]+P->bc[j][2]*fe[2]);gl+=P->out[j][0]*q;gr+=P->out[j][1]*q;}
  double GL=creal(gl*conj(gl)),GR=creal(gr*conj(gr)),GM=creal((gl+gr)*conj(gl+gr))/2,sc=scatter(m,n+1),pt=scatter_port(m,n+1),sg=P->loss[0]*(1+SCATTER_LOSS*sc)+P->loss[1]*lsx*om*om;cplx k=y*TL*pt*pt,M[3][3],M4[3][3],a[3];
  cplx D[3][3],Tm[3][3];double h=.025/16;for(int r=0;r<N;r++)for(int c=0;c<N;c++){double dl=om*unison_cents[r]/100*.05776;D[r][c]=h*(r==c?I*dl-sg-k:-k);M[r][c]=r==c;Tm[r][c]=r==c;}
  for(int q=1;q<=6;q++){cplx U[3][3];for(int r=0;r<N;r++)for(int c=0;c<N;c++){U[r][c]=0;for(int u=0;u<N;u++)U[r][c]+=Tm[r][u]*D[u][c]/q;}for(int r=0;r<N;r++)for(int c=0;c<N;c++){Tm[r][c]=U[r][c];M[r][c]+=U[r][c];}}
  for(int q=0;q<6;q++){cplx U[3][3];for(int r=0;r<N;r++)for(int c=0;c<N;c++){U[r][c]=0;for(int u=0;u<N;u++)U[r][c]+=M[r][u]*M[u][c];}memcpy(M,U,sizeof U);if(q==3)memcpy(M4,U,sizeof U);} /* M4: 25 ms, M: 100 ms */
  for(int r=0;r<N;r++)a[r]=key_share(N,r);double e[3]={0};
  for(int t=0;t<=20;t++){cplx s=0;for(int r=0;r<N;r++)s+=a[r];e[0]+=(t==0||t==20?.5:1)*creal(s*conj(s))/20;if(t==20)break;cplx b[3];for(int r=0;r<N;r++){b[r]=0;for(int c=0;c<N;c++)b[r]+=M4[r][c]*a[c];}memcpy(a,b,sizeof a);}
  for(int t=5;t<=35;t++){cplx s=0;for(int r=0;r<N;r++)s+=a[r];double z=creal(s*conj(s));if(t<=15)e[1]+=(t==5||t==15?.5:1)*z/10;if(t>=20)e[2]+=(t==20||t==35?.5:1)*z/15;cplx b[3];for(int r=0;r<N;r++){b[r]=0;for(int c=0;c<N;c++)b[r]+=M[r][c]*a[c];}memcpy(a,b,sizeof a);}
  for(int v=0;v<NV;v++)if(nt[i].rec||v==2){double F2=Fi[v][n]*Fi[v][n]*G,g=F2*(GL+GR);o[v].l[n]=db(F2*GL*e[0]);o[v].r[n]=db(F2*GR*e[0]);o[v].p2[n]=db(g*e[2]);MO[v]+=F2*GM*e[0];ST[v]+=g*e[0];if(nt[i].oc[n]<6)for(int q=0;q<3;q++)B[v][q][nt[i].oc[n]]+=g*e[q];for(int q=0;q<3;q++)KL[v][q]+=g*e[q]*nt[i].kw[n];}}
 for(int v=0;v<NV;v++)o[v].mono=db(MO[v])-db(ST[v]);
 for(int v=0;v<NV;v++)for(int q=0;q<3;q++){for(int k=0;k<HKNOTS;k++)o[v].b[q][k]=db(B[v][q][k]);o[v].L[q]=db(KL[v][q]);}}
#define FLOOR -84
static double pan_[NN]; /* recorded left minus right level, smoothed over the keys */
static const double wL[3]={1.2,1.8,2.6},wB[3]={4.5,5.5,7};
#define RMAX 24000
static int residuals(const double*x,double Fx[NN][NV][PMAX],double*r){Profile P;unpack(x,&P);int k=0;for(int i=0;i<NN;i++)if(train(i)){Pred o[NV];predict(&P,i,Fx[i],o);
  for(int v=0;v<NV;v++)if(nt[i].rec||v==2){for(int q=0;q<3;q++)r[k++]=nt[i].v[v].Lt[q]>-900?(o[v].L[q]-nt[i].v[v].Lt[q])/wL[q]*.8:nt[i].rec?fmax(0,o[v].L[q]-nt[i].v[v].L[q])/wL[q]*.8:0;
   if(v==2)r[k++]=fmax(0,-2.5-o[v].mono)/.7;
   if(v==2){double a=0,b=0;for(int n=0;n<nt[i].np;n++){a+=pow(10,o[2].l[n]/10);b+=pow(10,o[2].r[n]/10);}r[k++]=(db(a/b)-pan_[i])/WPAN;} /* left/right balance */
   if(nt[i].rec){for(int q=0;q<3;q++)for(int b=0;b<6;b++){double t=nt[i].v[v].b[q][b],mx=nt[i].v[v].L[q];r[k++]=t>FLOOR&&t>mx-38?(fmax(o[v].b[q][b],FLOOR-25)-t)/wB[q]:0;}
    if(v==2)for(int n=0;n<nt[i].np&&n<nt[i].v[2].n;n++){r[k++]=nt[i].v[2].pl[n]>-80?(fmax(o[2].l[n],-105)-nt[i].v[2].pl[n])/14:0;r[k++]=nt[i].v[2].pr[n]>-80?(fmax(o[2].r[n],-105)-nt[i].v[2].pr[n])/14:0;r[k++]=nt[i].v[2].p2[n]>-84?(fmax(o[2].p2[n],-115)-nt[i].v[2].p2[n])/14:0;}}}}
 for(int q=0;q<NP;q++)r[k++]=(x[q]-x0[q])/(sd[q]*scale_);return k;}
static double cost(double*r,int n,int prior){double c=0;for(int i=0;i<n;i++){double a=fabs(r[i]);c+=i<n-prior&&a>1.5?3*a-2.25:a*a;}return c;}
static void report(const double*x,double Fx[NN][NV][PMAX],const char*tag,int full){Profile P;unpack(x,&P);double e[2][3]={{0}},b[2][3]={{0}},pe[2]={0};int c[2]={0},cb[2][3]={{0}},cp[2]={0};double adj=0,mx=0,prev=0;
 for(int i=0;i<NN;i++){Pred o[NV];predict(&P,i,Fx[i],o);int h=nt[i].rec&&tr_&&!train(i);if(i){double d=fabs((o[2].L[0]-nt[i].v[2].Lt[0])-prev);adj+=d/87;if(d>mx)mx=d;}prev=o[2].L[0]-nt[i].v[2].Lt[0];if(full&&o[2].mono<-3)printf("mono %d %.1f\n",nt[i].midi,o[2].mono);if(!nt[i].rec)continue;
  for(int v=0;v<NV;v++){c[h]++;for(int q=0;q<3;q++){double t=nt[i].v[v].Lt[q];if(t>-900)e[h][q]+=fabs(o[v].L[q]-t);for(int k=0;k<HKNOTS;k++){double z=nt[i].v[v].b[q][k];if(z>FLOOR&&z>nt[i].v[v].L[q]-38){b[h][q]+=fabs(fmax(o[v].b[q][k],FLOOR-25)-z);cb[h][q]++;}}}}
  for(int n=0;n<nt[i].np&&n<nt[i].v[2].n;n++)if(nt[i].v[2].pl[n]>-80){pe[h]+=fabs(o[2].l[n]-nt[i].v[2].pl[n]);cp[h]++;}
  if(full){printf("%3d",nt[i].midi);for(int q=0;q<3;q++){printf(" |");for(int v=0;v<NV;v++)printf("%6.1f",o[v].L[q]-nt[i].v[v].L[q]);}printf("\n");}}
 for(int h=0;h<(tr_?2:1);h++)printf("%s %s loudness %.2f %.2f %.2f bands %.2f %.2f %.2f partials %.2f | key-to-key mean %.2f max %.2f\n",tag,h?"HELD ":"train",e[h][0]/c[h],e[h][1]/c[h],e[h][2]/c[h],b[h][0]/cb[h][0],b[h][1]/cb[h][1],b[h][2]/cb[h][2],pe[h]/cp[h],adj,mx);fflush(stdout);}
static void save(const Profile*P,const char*f){FILE*o=fopen(f,"w");fprintf(o,"b %.8g %.8g %.8g %.8g\nloss %.8g %.8g\nhammer_K",P->b[0],P->b[1],P->b[2],P->b[3],P->loss[0],P->loss[1]);for(int k=0;k<HKNOTS;k++)fprintf(o," %.7g",P->hK[k]);fprintf(o,"\nhammer_p");for(int k=0;k<HKNOTS;k++)fprintf(o," %.6g",P->hP[k]);fputs("\n",o);for(int j=0;j<NBOARD;j++)fprintf(o,"mode %d %.7g %.7g %.7g %.7g %.7g %.7g %.7g\n",j,P->bf[j],P->bq[j],P->bc[j][0],P->bc[j][1],P->bc[j][2],P->out[j][0],P->out[j][1]);fclose(o);
 char g[300];snprintf(g,300,"%s.x",f);o=fopen(g,"w");for(int k=0;k<HKNOTS;k++)fprintf(o,"%.6g ",P->hm[k]);for(int k=0;k<HKNOTS;k++)fprintf(o,"%.6g ",P->hl[k]);for(int k=0;k<SKNOTS;k++)fprintf(o,"%.6g ",P->sx[k]);fprintf(o,"%.6g ",P->ls[1]);for(int k=0;k<4;k++)fprintf(o,"%.6g ",P->hv[k]);fclose(o);}
static void loadx(const char*f){char g[300];snprintf(g,300,"%s.x",f);FILE*o=fopen(g,"r");double*a[]={g_prof.hm,g_prof.hl,g_prof.sx,g_prof.ls+1,g_prof.hv};int n[]={HKNOTS,HKNOTS,SKNOTS,1,4};for(int i=0;i<5;i++)for(int k=0;k<n[i];k++)if(fscanf(o,"%lf",a[i]+k)!=1)exit(9);fclose(o);}
int main(int c,char**v){setvbuf(stdout,0,_IOLBF,0);if(!profile_load(v[1]))return 2;
 scale_=atof(v[4]);int fit=atoi(v[5]);tr_=atoi(v[6]);oldx=atoi(v[7]);double lim=atof(v[8]);memcpy(g_prof.hm,hammer_mass,sizeof hammer_mass);memcpy(g_prof.hl,hammer_loss,sizeof hammer_loss);memcpy(g_prof.sx,(double[]){.120,.117,.097,.085,.075},sizeof g_prof.sx);g_prof.ls[0]=1;g_prof.ls[1]=.5;
 {static const double mv[]={1,30.5,48.5,76.5,108.5,127},lv[]={.35,.97,1.9,2.56,4.5,5.6};for(int k=0;k<4;k++)g_prof.hv[k]=table(mv,lv,6,vels[k],1);}
 {Piano*p=calloc(1,sizeof*p);piano_init(p,48000,1,21,108,3);for(int i=0;i<p->ns;i++){String*s=&p->s[i];for(int a=0;a<3;a++)for(int b=0;b<3;b++){Z[a][b][0]+=s->w[a]*s->w[b]*s->KL;Z[a][b][1]+=s->w[a]*s->w[b]*s->Mres;}}}
 for(int i=0;i<NN;i++){Note*N=&nt[i];N->midi=21+i;N->rec=i%3==0;double B=key_b(N->midi),f0=midi_hz(N->midi+stretch(N->midi));for(int n=1;n<=PMAX;n++){double f=n*f0*sqrt((1+B*n*n)/(1+B));if(f>=15000)break;N->f[n-1]=f;N->kw[n-1]=K2(f);N->oc[n-1]=n==1?0:n==2?1:n<=5?2:n<=11?3:n<=22?4:n<=45?5:6;N->np=n;}
  if(N->rec)for(int q=0;q<NV;q++){char f[300];snprintf(f,300,"%s/%d-%d.txt",v[2],N->midi,vels[q]);FILE*h=fopen(f,"r");double z;if(!h||fscanf(h,"%*d %*d %lf",&z)!=1)return 3;for(int w=0;w<3;w++)for(int b=0;b<6;b++)if(fscanf(h,"%lf",&N->v[q].b[w][b])!=1)return 3;for(int w=0;w<3;w++){double s=0;for(int b=0;b<6;b++){if(fscanf(h,"%lf",&N->v[q].k[w][b])!=1)return 3;s+=pow(10,N->v[q].k[w][b]/10);}N->v[q].L[w]=db(s);}int n;if(fscanf(h,"%d",&n)!=1)return 3;N->v[q].n=n;for(int p=0;p<n;p++)if(fscanf(h,"%lf %lf %lf",&N->v[q].pl[p],&N->v[q].pr[p],&N->v[q].p2[p])!=3)return 3;fclose(h);}}
 /* loudness targets: mean of the recording and its smooth course over the keys; unrecorded keys use the smooth course */
 for(int q=0;q<NV;q++)for(int w=0;w<3;w++)for(int i=0;i<NN;i++)if(nt[i].rec||q==2){double A[3][3]={{0}},b[3]={0};for(int k=0;k<NN;k+=3){if(tr_&&!train(k))continue;double t=(k-i)/6.,g=exp(-.5*t*t);if(nt[k].v[q].L[w]<FLOOR+4)continue;double z[2]={1,t};for(int a=0;a<2;a++){for(int d=0;d<2;d++)A[a][d]+=g*z[a]*z[d];b[a]+=g*z[a]*nt[k].v[q].L[w];}}double D=A[0][0]*A[1][1]-A[0][1]*A[1][0],s=(b[0]*A[1][1]-b[1]*A[0][1])/D;if(!(A[0][0]>.7)||fabs(D)<1e-3){nt[i].v[q].Lt[w]=-999;continue;}nt[i].v[q].Lt[w]=nt[i].rec&&!(w&&nt[i].v[q].L[w]<FLOOR+4)?.5*s+.5*nt[i].v[q].L[w]:s;if((w&&s<FLOOR+4)||(w==2&&i+21>=94)||(w==1&&i+21>=103))nt[i].v[q].Lt[w]=-999;}
 {double d[NN];for(int i=0;i<NN;i+=3){double a=0,b=0;for(int n=0;n<nt[i].v[2].n;n++){a+=pow(10,nt[i].v[2].pl[n]/10);b+=pow(10,nt[i].v[2].pr[n]/10);}d[i]=db(a/b);}
  for(int i=0;i<NN;i++){double s=0,g=0;for(int k=0;k<NN;k+=3){double t=(k-i)/4.,w=exp(-.5*t*t);s+=w*d[k];g+=w;}pan_[i]=s/g;}}
 for(int i=0;i<NN;i++)if(nt[i].rec)for(int q=0;q<NV;q++)for(int w=1;w<3;w++)if(nt[i].midi>=(w==2?94:103))for(int b=0;b<6;b++)nt[i].v[q].b[w][b]=-200;
 for(int i=73;i<NN;i++)if(nt[i].rec)for(int q=0;q<NV;q++)for(int p=0;p<nt[i].v[q].n;p++)nt[i].v[q].p2[p]=-200;
 pack(&g_prof,x0);double x[NP];G=1;contacts(x0,Fb,1);{Profile P;unpack(x0,&P);double d=0;int n=0;for(int i=0;i<NN;i+=3){Pred o[NV];predict(&P,i,Fb[i],o);for(int q=0;q<NV;q++){d+=nt[i].v[q].L[0]-o[q].L[0];n++;}}G=c>10?atof(v[10]):pow(10,d/n/10);printf("gain %.6g\n",G);}
 if(c>9&&strcmp(v[9],"-")){Profile s0=g_prof;profile_load(v[9]);loadx(v[9]);pack(&g_prof,x);g_prof=s0;for(int i=0;i<4;i++)g_prof.b[i]=s0.b[i];}else memcpy(x,x0,sizeof x);
 for(int k=0;k<3;k++)sd[k]=.6;for(int k=0;k<HKNOTS;k++){sd[3+k]=1;sd[9+k]=.35;sd[15+k]=.06;sd[21+k]=.5;}for(int k=0;k<SKNOTS;k++)sd[27+k]=k<2?.002:.008;for(int k=0;k<3;k++)sd[27+SKNOTS+k]=.15;
 for(int j=0;j<NBOARD;j++){double*z=x0+3+NHP+7*j,*s=sd+3+NHP+7*j,mc=0,mo=0;for(int q=0;q<3;q++)mc+=z[2+q]*z[2+q]/3;for(int k=fmax(0,j-1);k<=j+1&&k<NBOARD;k++){double*u=x0+3+NHP+7*k;mo=fmax(mo,hypot(u[5],u[6]));}s[0]=.06;s[1]=.4;for(int q=0;q<3;q++)s[2+q]=CS*sqrt(mc);s[5]=s[6]=.7*mo+3;}
 contacts(x,Fb,1);report(x,Fb,"start",!fit);if(!fit)return 0;
 static double r[RMAX],rt[RMAX],Ft[NN][NV][PMAX];double(*J)[NP]=malloc(sizeof(double)*RMAX*NP);double(*Fj)[NN][NV][PMAX]=malloc(sizeof(double)*NHP*NN*NV*PMAX);int M=residuals(x,Fb,r);double C=cost(r,M,NP),lam=1e-2;time_t T0=time(0);
 for(int it=0;it<80&&time(0)-T0<lim;it++){if(it%3==0)for(int k=0;k<NHP;k++){double z[NP];memcpy(z,x,sizeof z);z[3+k]+=.02*sd[3+k];contacts(z,Fj[k],0);}
  double(*JJ)[NP]=J,*xx=x;double(*FF)[NN][NV][PMAX]=Fj;const double*r0=r;
  dispatch_apply(NP,dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^(size_t k){double z[NP],*q=malloc(sizeof(double)*RMAX),h=.02*sd[k];memcpy(z,xx,sizeof z);z[k]+=h;int n=residuals(z,k>=3&&k<3+NHP?FF[k-3]:Fb,q);for(int i=0;i<n;i++)JJ[i][k]=(q[i]-r0[i])/h*sd[k];free(q);});
  static double A[NP][NP],b[NP],Lc[NP][NP];memset(A,0,sizeof A);memset(b,0,sizeof b);
  dispatch_apply(NP,dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^(size_t a){for(int i=0;i<M;i++){double w=i<M-NP&&fabs(r[i])>1.5?1.5/fabs(r[i]):1,t=w*JJ[i][a];if(t==0)continue;b[a]-=t*r[i];for(size_t cc=0;cc<=a;cc++)A[a][cc]+=t*JJ[i][cc];}});
  int ok=0;for(int tr=0;tr<8&&!ok;tr++){double z[NP],d[NP];for(int a=0;a<NP;a++)for(int cc=0;cc<=a;cc++){double s=A[a][cc]+(a==cc?lam*(A[a][a]+.1):0);for(int k=0;k<cc;k++)s-=Lc[a][k]*Lc[cc][k];Lc[a][cc]=a==cc?sqrt(fmax(s,1e-12)):s/Lc[cc][cc];}
   for(int a=0;a<NP;a++){double s=b[a];for(int k=0;k<a;k++)s-=Lc[a][k]*d[k];d[a]=s/Lc[a][a];}for(int a=NP-1;a>=0;a--){double s=d[a];for(int k=a+1;k<NP;k++)s-=Lc[k][a]*d[k];d[a]=s/Lc[a][a];}
   for(int a=0;a<NP;a++)z[a]=x[a]+d[a]*sd[a];contacts(z,Ft,0);int n=residuals(z,Ft,rt);double cc=cost(rt,n,NP);if(cc<C){ok=1;memcpy(x,z,sizeof x);memcpy(Fb,Ft,sizeof Fb);memcpy(r,rt,sizeof r);if(C-cc<5e-4*C)ok=2;C=cc;lam=fmax(lam/4,1e-6);}else lam*=5;}
  if(it%5==4)printf("it %d cost %.1f lam %.1e %lds\n",it,C,lam,time(0)-T0);if(!ok)lam=1e-2;static int bad;bad=ok==1?0:bad+1;if(bad>4)break;}
 contacts(x,Fb,1);Profile P;unpack(x,&P);save(&P,v[3]);report(x,Fb,"fit",!tr_);
 printf("loss %.4g %.4g top %.3g | m ",P.loss[0],P.loss[1],P.ls[1]);for(int k=0;k<HKNOTS;k++)printf("%.4g ",P.hm[k]);printf("| p ");for(int k=0;k<HKNOTS;k++)printf("%.3g ",P.hP[k]);printf("| l ");for(int k=0;k<HKNOTS;k++)printf("%.3g ",P.hl[k]);printf("| x ");for(int k=0;k<SKNOTS;k++)printf("%.4g ",P.sx[k]);printf("| v ");for(int k=0;k<4;k++)printf("%.3g ",P.hv[k]);printf("\n");}
