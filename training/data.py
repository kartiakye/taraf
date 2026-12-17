import numpy as np,pickle
from scipy.signal import lfilter,fftconvolve,resample_poly
import soundfile as sf
SR=44100
def biq(kind,f,g=0,q=.707):
    w=2*np.pi*min(f,21000)/SR; al=np.sin(w)/(2*q); c=np.cos(w); A=10**(g/40)
    if kind=='pk': b,a=[1+al*A,-2*c,1-al*A],[1+al/A,-2*c,1-al/A]
    elif kind=='lp': b,a=[(1-c)/2,1-c,(1-c)/2],[1+al,-2*c,1-al]
    elif kind=='hp': b,a=[(1+c)/2,-1-c,(1+c)/2],[1+al,-2*c,1-al]
    else:
        s=2*np.sqrt(A)*al; e=1 if kind=='ls' else -1
        b=[A*((A+1)-e*(A-1)*c+s),e*2*A*((A-1)-e*(A+1)*c),A*((A+1)-e*(A-1)*c-s)]; a=[(A+1)+e*(A-1)*c+s,-e*2*((A-1)+e*(A+1)*c),(A+1)+e*(A-1)*c-s]
    return np.array(b)/a[0],np.array(a)/a[0]
rms=lambda x:np.sqrt(np.mean(x*x)+1e-12)
def active_rms(x):
    n=len(x)//2048; e=(x[:n*2048].reshape(n,2048)**2).mean(1); k=e>e.max()*1e-3; return np.sqrt(e[k].mean()+1e-12)
class Synth:
    def __init__(s,split='tr',seed=0):
        s.S,s.H=[d[split] for d in pickle.load(open('noise.pkl','rb'))]; s.r=np.random.default_rng(seed)
        if split=='tr':
            s.C=[np.load(f'clean{w}.npy',mmap_mode='r') for w in(0,1)]
            D='/home/claude/data/'; R=[]
            for f in('GuitarLSTM/data/ts9_test1_in_FP32.wav','Automated-GuitarAmpModelling/Data/train/ht1-input.wav'):
                x,_=sf.read(D+f,dtype='float32'); R.append(x/np.abs(x).max())
            s.R=R
    def clean(s,n):
        r=s.r
        if r.random()<.15:
            x=s.R[r.integers(len(s.R))]; i=r.integers(0,len(x)-n); return x[i:i+n].astype(np.float64)
        c=s.C[r.integers(2)]; k=c[r.integers(len(c))]; i=r.integers(0,len(k)-n+1); return k[i:i+n]/32768.
    def seg(s,P,n):
        r=s.r; x=P[r.integers(len(P))]
        if len(x)>=n: i=r.integers(0,len(x)-n+1); return x[i:i+n]/32768.
        return np.resize(x/32768.,n)
    def bed(s,n):
        r=s.r; k=r.random()
        if k<.5: x=s.seg(s.S,n)
        else:
            X=np.fft.rfft(r.standard_normal(n)); f=np.fft.rfftfreq(n,1/SR)+20; X*=f**(-r.uniform(0,1.2))
            g=np.interp(np.log(f),np.linspace(np.log(20),np.log(22050),8),r.normal(0,4,8)); x=np.fft.irfft(X*10**(g/20),n)
        x=x/rms(x)
        if r.random()<.3:
            y=s.bed0(n); x=x+y*r.uniform(.2,1)
        return x
    def bed0(s,n):
        x=s.seg(s.S,n); return x/rms(x)
    def hum(s,n):
        r=s.r; f=r.choice([50,60])*(1+r.normal(0,.001)); t=np.arange(n)/SR; x=np.zeros(n)
        for h in range(1,r.integers(3,24)):
            x+=np.sin(2*np.pi*f*h*t+r.uniform(0,6.28))*r.uniform(.1,1)/h**r.uniform(.3,1.3)
        return x/rms(x)
    def bumps(s,n):
        r=s.r; x=np.zeros(n)
        for _ in range(r.integers(1,7)):
            i=r.integers(0,n); k=r.random(); L=int(r.uniform(.05,.5)*SR)
            if k<.45:
                t=np.arange(L)/SR; f0=r.uniform(25,220); y=np.sin(2*np.pi*f0*t*(1+r.uniform(0,.6)*np.exp(-t*30))+r.uniform(0,6))*np.exp(-t/r.uniform(.01,.12)); 
                if r.random()<.6: 
                    b,a=biq('lp',r.uniform(200,5000)); y=y+lfilter(b,a,r.standard_normal(L))*np.exp(-t/r.uniform(.002,.03))*r.uniform(.2,1.5)
            elif k<.6: y=np.zeros(64); m=r.integers(1,20); y[:m]=r.uniform(-1,1,m)
            else: y=s.seg(s.H,max(L*2,4000)).copy(); y[-200:]*=np.linspace(1,0,200)
            y=y/(np.abs(y).max()+1e-6)*10**(r.uniform(-18,4)/20); e=min(n,i+len(y)); x[i:e]+=y[:e-i]
        return x
    def rir(s):
        r=s.r; T=np.exp(r.uniform(np.log(.12),np.log(.9))); n=int(T*SR); t=np.arange(n)/SR
        h=r.standard_normal(n)*np.exp(-6.9*t/T); b,a=biq('lp',r.uniform(2000,9000)); h=lfilter(b,a,h); h=lfilter(*biq('hp',r.uniform(60,250)),h); pre=int(r.uniform(.002,.02)*SR); h[:pre]=0
        for _ in range(r.integers(2,9)): h[int(r.uniform(.001,.04)*SR)%n]+=r.uniform(-1,1)*4*rms(h)
        return h/np.sqrt((h**2).sum()+1e-9)*10**(r.uniform(-24,-7)/20)
    def color(s,*xs):
        r=s.r; F=[]
        if r.random()<.5: F.append(biq('lp',np.exp(r.uniform(np.log(1200),np.log(12000))),q=r.uniform(.5,.9)))
        if r.random()<.6: F.append(biq('hp',r.uniform(40,160)))
        if r.random()<.4: F.append(biq('ls',r.uniform(120,400),r.uniform(0,10)))
        for _ in range(r.integers(0,4)): F.append(biq('pk',np.exp(r.uniform(np.log(100),np.log(8000))),r.uniform(-9,9),r.uniform(.6,4)))
        o=[]
        for x in xs:
            for b,a in F: x=lfilter(b,a,x)
            o.append(x)
        return o
    def pair(s,n,clean=None,hard=None):
        r=s.r; c=s.clean(n) if clean is None else clean
        a=active_rms(c) if rms(c)>1e-4 else .1; c=c*.1/a; room=c
        if r.random()<.4: room=c+fftconvolve(c,s.rir())[:n]
        noise=np.zeros(n)
        if r.random()<.93: noise+=s.bed(n)*.1*10**(-r.uniform(-2,32)/20)
        if r.random()<.7: noise+=s.bumps(n)*.5
        y=room+noise
        c,y=s.color(c,y)
        if r.random()<.35: y=y+s.hum(n)*.1*10**(-r.uniform(5,35)/20)
        if r.random()<.6: y=y+r.standard_normal(n)*.1*10**(-r.uniform(18,50)/20)
        if r.random()<.2:
            m=np.abs(y).max()*r.uniform(.35,.95); y=np.clip(y,-m,m)
        g=10**(r.uniform(-6,6)/20); return (y*g).astype(np.float32),(c*g).astype(np.float32)
    def batch(s,b,n):
        p=[s.pair(n) for _ in range(b)]; return np.stack([x[0] for x in p]),np.stack([x[1] for x in p])
