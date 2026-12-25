"""Level left after key release in Salamander Grand Piano V3, relative to the held tone.

Mixes the release-resonance samples as the SFZ maps them, after a one-second hold; hammer release noise is excluded.
Run inside the extracted archive (needs flac): python3 -I measure-salamander-release.py 91 out.json
Columns: MIDI key, held level in dBFS, then dB re held at 0.10-0.35, 0.35-0.60, 0.60-1.00 and 1.00-1.60 s.
"""
import re,subprocess,sys,math,array,json,glob
F=glob.glob('SalamanderGrandPiano-V3*.sfz')[0]
V=int(sys.argv[1]) if len(sys.argv)>1 else 91
g={};regs=[]
for l in open(F):
    l=l.split('//')[0].strip()
    kv=dict(re.findall(r'(\w+)=(\S+)',l))
    if l.startswith('<group>'):g=kv
    elif l.startswith('<region>'):regs.append({**g,**kv})
def dec(f):
    b=subprocess.run(['flac','-dcs','--force-raw-format','--endian=little','--sign=signed',f],capture_output=True).stdout
    a=array.array('i');n=len(b)//3;pad=bytearray(4*n);pad[1::4]=b[0:3*n:3];pad[2::4]=b[1:3*n:3];pad[3::4]=b[2:3*n:3];a.frombytes(bytes(pad));return a
def lev(a,s,e):
    x=a[2*int(s*48000):2*int(e*48000)];return sum(v*v for v in x)/max(1,len(x))/2**62 if x else 1e-20
def gain(r,held=0):
    t=float(r.get('amp_veltrack',100))/100;return float(r.get('volume',0))+20*math.log10(1-t+t*(V/127)**2)-float(r.get('rt_decay',0))*held
W=[(.1,.35),(.35,.6),(.6,1.0),(1.0,1.6)]
out={}
for m in range(21,89,3):
    m_=[r for r in regs if int(r.get('lokey',-9))<=m<=int(r.get('hikey',-9)) and int(r.get('lovel',0))<=V<=int(r.get('hivel',127)) and 'trigger' not in r or ('trigger' in r and 'harm' in r['sample'] and int(r.get('lokey',-9))<=m<=int(r.get('hikey',-9)) and int(r.get('lovel',0))<=V<=int(r.get('hivel',127)))]
    held=0;w=[0]*4;names=[]
    for r in m_:
        a=dec(r['sample']);names.append(r['sample'].split('/')[-1][:-5])
        if 'trigger' in r:
            k=10**(gain(r,1)/10)
            for i,(s,e) in enumerate(W):w[i]+=k*lev(a,s,e)
        else:held+=10**(gain(r)/10)*lev(a,.85,1.0)
    out[m]=[10*math.log10(held)]+[10*math.log10(x/held) for x in w]
    print(m,' '.join('%.0f'%x for x in out[m]),names)
json.dump(out,open(sys.argv[2],'w'))
