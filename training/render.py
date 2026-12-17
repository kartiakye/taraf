import pickle,numpy as np,sys,numba as nb
from scipy.signal import lfilter
SR=44100; L=10*SR
@nb.njit(fastmath=True,cache=True)
def place(out,x,start,rate,gain,stop,rel,vibr,vibd,slide,slen):
    n=len(x); pos=0.0; i=start; t=0; L=len(out); g=1.0
    while i<L and pos<n-3:
        k=int(pos); f=pos-k
        if k>0:
            a,b,c,d=x[k-1]*1.,x[k]*1.,x[k+1]*1.,x[k+2]*1.
            y=b+0.5*f*(c-a+f*(2*a-5*b+4*c-d+f*(3*(b-c)+d-a)))
        else: y=x[k]*(1-f)+x[k+1]*f
        if t>stop: g*=rel
        if g<1e-4: break
        if i>=0: out[i]+=y*gain*g
        r=rate
        if vibd>0 and t>6000: r*=1+vibd*np.sin(2*np.pi*vibr*t/44100.)
        if slide!=0 and t<slen: r*=2**(slide*(1-t/slen)/12)
        pos+=r; i+=1; t+=1
OPEN={'E':[40,47,52,56,59,64],'Em':[40,47,52,55,59,64],'A':[45,52,57,61,64],'Am':[45,52,57,60,64],'D':[50,57,62,66],'Dm':[50,57,62,65],'G':[43,47,50,55,59,67],'C':[48,52,55,60,64],'Cadd9':[48,52,55,62,64],'Em7':[40,47,50,55,62,64],'Asus2':[45,52,57,59,64],'Dsus2':[50,57,62,64],'G6':[43,47,50,55,62,64],'Am7':[45,52,55,60,64],'Cmaj7':[48,52,55,59,64],'D7':[50,57,60,66]}
BE=[0,7,12,16,19,24];BEm=[0,7,12,15,19,24];BA=[0,7,12,16,19];BAm=[0,7,12,15,19];P5=[0,7,12]
def prog(r):
    if r.random()<.6:
        ks=list(OPEN); return [OPEN[ks[r.integers(len(ks))]] for _ in range(4)]
    o=[]
    for _ in range(4):
        s=[BE,BEm,BA,BAm,P5][r.integers(5)]; root=r.integers(40,50) if s in(BE,BEm,P5) else r.integers(45,55); o.append([root+k for k in s])
    return o
def clip(B,N,r):
    out=np.zeros(L,np.float64); names=list(B); p=np.array([3,1.5,3,.8,.8,1,2,.8]); b=B[names[r.choice(len(names),p=p/p.sum())]]
    keys=np.array(sorted(b)); tune=r.uniform(-.4,.4)+r.integers(-2,3)*(r.random()<.5); bright=r.uniform(-.0,.0)
    capo=int(r.integers(0,6)) if r.random()<.3 else 0
    def note(t,n,vel,dur,melody=False):
        n=n+capo; k=keys[np.argmin(np.abs(keys-n)+r.random(len(keys))*1.5)]; v=sorted(b[k]); 
        vv=v[min(len(v)-1,int(vel*len(v)))]; xs=b[k][vv]; x=xs[r.integers(len(xs))]
        rate=2**((n-k+tune+r.normal(0,.04))/12); rel=np.exp(-1/(SR*r.uniform(.015,.08)))
        vib=melody and r.random()<.35; sl=r.choice([-2,-1,1]) if melody and r.random()<.12 else 0
        place(out,x,int(t*SR),rate,(0.15+0.85*vel)**1.5/32768*r.uniform(.8,1.2),int(dur*SR),rel,r.uniform(4,6.5),r.uniform(.002,.008) if vib else 0.,float(sl),r.uniform(.04,.12)*SR)
    bpm=r.uniform(60,150); beat=60/bpm; t=r.uniform(-1,.8) if r.random()<.85 else r.uniform(1,4); style=r.choice(['strum','pick','melody','riff','sparse','mix'],p=[.27,.25,.17,.12,.09,.1]); P=prog(r); dyn=r.uniform(.25,.9); bar=0
    end=10 if r.random()<.8 else r.uniform(5,9)
    while t<end:
        ch=P[bar%4]; st=style if style!='mix' else r.choice(['strum','pick','melody'])
        if st=='strum':
            pat=[[0,1,1.5,2.5,3,3.5],[0,1,2,3],[0,.5,1,1.5,2,2.5,3,3.5],[0,2,2.5,3.5]][r.integers(4)]
            for i,q in enumerate(pat):
                down=q%1==0; c=ch if down else ch[-r.integers(2,len(ch)+1):][::-1]; sp=r.uniform(.004,.03); nx=(pat[i+1] if i+1<len(pat) else 4)
                d=(nx-q)*beat if r.random()<.8 else .06
                v=np.clip(dyn*(1. if down else .7)+r.normal(0,.08),.05,1)
                for j,n in enumerate(c): note(t+q*beat+j*sp+r.normal(0,.004),n,np.clip(v+r.normal(0,.07),.03,1),d)
        elif st=='pick':
            sub=.5 if r.random()<.6 else .25; seq=r.integers(0,len(ch),int(4/sub)); seq[0]=0; ring=r.random()<.75
            if bar%2==0: base=seq
            for i,s in enumerate(seq): note(t+i*sub*beat+r.normal(0,.006),ch[s],np.clip(dyn+(.12 if s==0 else 0)+r.normal(0,.08),.04,1),(4-i*sub)*beat if ring else beat)
        elif st in('melody','riff'):
            sc=[0,3,5,7,10] if r.random()<.5 else [0,2,4,5,7,9,11]; root=ch[0]+(12 if st=='melody' else 0); pos=r.integers(0,8); q=0
            while q<4:
                d=r.choice([.25,.5,1,2],p=[.2,.45,.25,.1]); pos=int(np.clip(pos+r.integers(-3,4),0,12)); n=root+12*(pos//len(sc))+sc[pos%len(sc)]
                if n<=86 and r.random()>.1: 
                    note(t+q*beat+r.normal(0,.005),n,np.clip(dyn+r.normal(0,.1),.05,1),d*beat*r.uniform(.8,1.1),True)
                    if st=='riff' and r.random()<.4: note(t+q*beat,n+7,np.clip(dyn,.05,1),d*beat*.9)
                q+=d
            if r.random()<.5: note(t,ch[0],dyn*.8,3*beat)
        else:
            for n in ch if r.random()<.5 else ch[:2]: note(t+r.uniform(0,.02),n,np.clip(dyn+r.normal(0,.1),.05,1),4*beat)
        if r.random()<.25 and len(N): place(out,N[r.integers(len(N))],int((t+r.uniform(0,4)*beat)*SR),r.uniform(.8,1.2),r.uniform(.01,.12)*dyn/32768,SR*3,.999,0.,0.,0.,1.)
        t+=4*beat; bar+=1
    x=out
    # body / mic-position colour that belongs to the instrument
    for _ in range(r.integers(0,4)):
        f=np.exp(r.uniform(np.log(80),np.log(9000))); g=r.uniform(-5,5); q=r.uniform(.5,2.5); A=10**(g/40); w=2*np.pi*f/SR; al=np.sin(w)/(2*q); c=np.cos(w)
        x=lfilter(np.array([1+al*A,-2*c,1-al*A])/(1+al/A),np.array([1+al/A,-2*c,1-al/A])/(1+al/A),x)
    m=np.abs(x).max(); return (x/max(m,1e-3)*0.9*32767).astype(np.int16)
if __name__=='__main__':
    B,N=pickle.load(open('bank.pkl','rb')); n=int(sys.argv[1]); w=int(sys.argv[2]); W=int(sys.argv[3])
    mm=np.lib.format.open_memmap(f'clean{w}.npy','w+',np.int16,(n//W,L))
    for i in range(n//W): mm[i]=clip(B,N,np.random.default_rng(1000*w+i*7919+5))
