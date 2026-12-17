import pickle,numpy as np,soundfile as sf,subprocess,data,glob
from render import place,SR
from scipy.signal import lfilter,fftconvolve
from bank import load
B,N=pickle.load(open('bank.pkl','rb')); b=B['shiny_acoustic']; keys=np.array(sorted(b)); r=np.random.default_rng(12)
bpm=88; e=30/bpm; L=int(46*SR); x=np.zeros(L)
CH={'Am':[45,52,57,60],'F':[41,48,57,60],'C':[48,55,60,64],'G':[43,50,55,59],'Dm':[50,57,62,65],'E':[40,47,56,59],'Em':[40,52,55,59]}
# (chord, melody as (eighth, midi, length in eighths))
S=[('Am',[(0,64,2),(2,69,1),(3,71,1),(4,72,3),(7,71,1)]),('F',[(0,69,3),(3,67,1),(4,65,2),(6,64,2)]),('C',[(0,67,4),(4,64,2),(6,67,2)]),('G',[(0,62,5),(5,64,1),(6,62,1),(7,59,1)]),
('Am',[(0,60,2),(2,64,1),(3,69,1),(4,72,3),(7,74,1)]),('F',[(0,76,3),(3,74,1),(4,72,2),(6,69,2)]),('G',[(0,71,3),(3,72,1),(4,71,2),(6,67,2)]),('Em',[(0,67,4),(4,64,3),(7,62,1)]),
('Dm',[(0,65,3),(3,67,1),(4,69,3),(7,67,1)]),('Am',[(0,64,4),(4,60,2),(6,64,2)]),('F',[(0,69,3),(3,72,1),(4,76,3),(7,74,1)]),('E',[(0,71,4),(4,68,2),(6,64,2)]),
('Am',[(0,69,3),(3,71,1),(4,72,2),(6,69,2)]),('F',[(0,65,2),(2,64,1),(3,65,1),(4,69,4)]),('E',[(0,68,2),(2,71,2),(4,68,4)]),('Am',[(0,69,8)])]
G=[]
def note(t,n,v,d):
    k=keys[np.argmin(np.abs(keys-n))]; V=sorted(b[k]); xs=b[k][V[min(len(V)-1,int(v*len(V)))]]; G.append((t,n,v,d))
    place(x,xs[r.integers(len(xs))],int(t*SR),2**((n-k-.06)/12),(0.15+.85*v)**1.4/32768,int(d*SR),np.exp(-1/(SR*.05)),5.,0.,0.,1.)
t0=1.6
for i,(c,m) in enumerate(S):
    T=t0+i*8*e*(1+.0); c_=CH[c]; ring=8*e
    pat=[0,2,3,2,1,2,3,2] if i<15 else [0,1,2,3]
    for j,p in enumerate(pat):
        if i==15: note(T+j*.045,c_[p],.6,6)
        else: note(T+j*e+r.normal(0,.007),c_[p],np.clip((.62 if j==0 else .5 if j==4 else .36)+r.normal(0,.05),.1,.9),ring-j*e)
    for s,n,d in m: note(T+s*e+r.normal(0,.006),n,np.clip(.74+r.normal(0,.06),.3,.95),d*e*.98+(3 if i==15 else 0))
x/=np.abs(x).max(); sf.write('demo_clean.wav',x*.9,SR)
s=data.Synth('te',5); rr=s.r
h=np.zeros(int(.5*SR)); tt=np.arange(len(h))/SR; h=rr.standard_normal(len(h))*np.exp(-6.9*tt/.42); h[:200]=0; h=lfilter(*data.biq('lp',5000),h); h/=np.sqrt((h**2).sum()); y=x+fftconvolve(x,h)[:L]*.42
a=data.active_rms(x); X=np.fft.rfft(rr.standard_normal(L)); f=np.fft.rfftfreq(L,1/SR)+30; n=np.fft.irfft(X*f**-.75,L); n*=a*10**(-13/20)/data.rms(n)*(1+.15*np.sin(np.arange(L)/SR*1.7)); y+=n
H=sorted(glob.glob('../data/body_percussion/**/*.wav',recursive=True)); r2=np.random.default_rng(3)
for t in [.7,5.3,9.1,9.35,14.8,19.6,23.9,28.2,33.5,38.1]:
    z=load(H[r2.integers(len(H))])[:SR]; z=lfilter(*data.biq('lp',r2.uniform(400,2500)),z); tt=np.arange(int(.3*SR))/SR; q=np.zeros(max(len(z),len(tt))); q[:len(z)]+=z/np.abs(z).max(); q[:len(tt)]+=1.1*np.sin(2*np.pi*r2.uniform(45,95)*tt)*np.exp(-tt/.05); i=int(t*SR); q*=r2.uniform(.35,.8)/np.abs(q).max(); y[i:i+len(q)]+=q[:L-i]
for fl in [data.biq('lp',3400,q=.65),data.biq('hp',70),data.biq('ls',260,6),data.biq('pk',410,5,1.4),data.biq('pk',1500,-4,1)]: y=lfilter(*fl,y)
y+=a*.06*sum(np.sin(2*np.pi*50*k*np.arange(L)/SR+k)/k**.7 for k in range(1,14))+rr.standard_normal(L)*a*.02
m=np.percentile(np.abs(y),99.93); y=np.clip(y,-m,m)/m*.97; sf.write('demo_raw.wav',y,SR)
subprocess.run('ffmpeg -v error -y -i demo_raw.wav -c:a libmp3lame -b:a 160k /home/claude/taraf/demo/rough-take.mp3',shell=True)
import json; json.dump([dict(t=a,m=int(n),v=float(v),d=float(d)) for a,n,v,d in G],open('demo.json','w'))
