import glob,os,re,subprocess,numpy as np,soundfile as sf,pickle
D='/home/claude/data/'; SR=44100
NN={'c':0,'db':1,'cs':1,'d':2,'eb':3,'ds':3,'e':4,'f':5,'gb':6,'fs':6,'g':7,'ab':8,'gs':8,'a':9,'bb':10,'as':10,'b':11}
def midi(s):
    m=re.match(r'([a-g](?:b|s|#)?)(-?\d)$',s.lower().replace('#','s')); return NN[m[1]]+12*(int(m[2])+1)
def load(f):
    if f.endswith('.mp3') or f.endswith('.flac') or 'black-and' in f:
        r=subprocess.run(['ffmpeg','-v','error','-i',f,'-f','f32le','-ac','1','-ar',str(SR),'-'],capture_output=True).stdout
        x=np.frombuffer(r,np.float32).copy()
    else:
        x,sr=sf.read(f,dtype='float32',always_2d=True); x=x.mean(1)
        if sr!=SR:
            from scipy.signal import resample_poly; from math import gcd
            g=gcd(sr,SR); x=resample_poly(x,SR//g,sr//g).astype(np.float32)
    return x
def tidy(x,maxs=7):
    if len(x)<2000 or np.abs(x).max()<1e-4: return None
    e=np.convolve(x**2,np.ones(256)/256,'same'); pk=e.max()
    on=np.argmax(e>pk*1e-3); on=max(0,on-100); x=x[on:on+int(maxs*SR)]
    n=len(x)//2048
    if n<2: return None
    r=np.sqrt((x[:n*2048].reshape(n,2048)**2).mean(1)); floor=max(np.percentile(r,5),r.max()*10**(-58/20))*2
    k=np.where(r>floor)[0]; end=min(len(x),(k[-1]+1)*2048) if len(k) else len(x)
    x=x[:end].copy(); x-=x.mean(); f=min(len(x)//3,8192); x[-f:]*=np.cos(np.linspace(0,np.pi/2,f))**2; x[:40]*=np.linspace(0,1,40)
    return x
VL={'p':1,'mp':2,'mf':3,'f':4,'ff':5}
def build():
    B={}
    def add(b,n,v,x):
        x=tidy(x)
        if x is not None: B.setdefault(b,{}).setdefault(n,{}).setdefault(v,[]).append((x*32767*0.98/max(1e-6,np.abs(x).max())).astype(np.int16))
    for k in ('acoustic','electric'):
        for f in sorted(glob.glob(D+f'karoryfer.shinyguitar/Samples/{k}/*_vl*')):
            m=re.match(r'([a-g]b?\d)_vl(\d)_rr(\d)',os.path.basename(f))
            if m and int(m[3])<=3: add('shiny_'+k,midi(m[1]),int(m[2]),load(f))
    for f in sorted(glob.glob(D+'karoryfer.emilyguitar/notes/*')):
        m=re.match(r'([a-g]b?\d)_(\w+)_rr(\d)',os.path.basename(f))
        if m: add('emily',midi(m[1]),VL[m[2]],load(f))
    for c in ('black','green'):
        for f in sorted(glob.glob(D+f'karoryfer.black-and-green-guitars/Samples/{c}/ord/*')):
            m=re.match(r'.*_([a-g]b?\d)_(\w+)_rr(\d)',os.path.basename(f))
            if m and int(m[3])<=1 and midi(m[1])%2==0: add(c,midi(m[1]),VL[m[2]],load(f))
    for c in ('nylon','acoustic'):
        for f in sorted(glob.glob(D+f'tonejs-instruments/samples/guitar-{c}/*.mp3')):
            add('tj_'+c,midi(os.path.basename(f)[:-4]),3,load(f))
    s=open(glob.glob(D+'OvationGuitar/*.sfz')[0]).read()
    for r in s.split('<region>')[1:]:
        m=re.search(r'sample=(\S+)',r); p=re.search(r'pitch_keycenter=(\S+)',r)
        if m and p:
            f=D+'OvationGuitar/'+m[1].replace('\\','/')
            if not os.path.exists(f): f=D+'OvationGuitar/samples/'+os.path.basename(f)
            if os.path.exists(f):
                n=p[1]; add('ovation',int(n) if n.isdigit() else midi(n),3,load(f))
    N=[]
    for f in glob.glob(D+'karoryfer.emilyguitar/noises/*')+glob.glob(D+'karoryfer.shinyguitar/Samples/acoustic/mute_*rr1*'): 
        x=tidy(load(f),2)
        if x is not None: N.append((x*30000/np.abs(x).max()).astype(np.int16))
    return B,N
if __name__=='__main__':
    B,N=build(); pickle.dump((B,N),open('bank.pkl','wb'),-1)
    for b in B: print(b,sorted(B[b])[0],sorted(B[b])[-1],len(B[b]),sum(len(x) for n in B[b].values() for v in n.values() for x in v)/SR/60,'min')
    print(len(N),'noises')
