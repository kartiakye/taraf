# builds samples/<instrument>.mp3 + .json : every note in one file, tuned, level-matched, with click-free loops
import numpy as np,soundfile as sf,subprocess,json,glob,os,re,sys
D='/home/claude/data/';OUT='/home/claude/taraf/samples/';SR=44100
def load(f):
    b=subprocess.run(['ffmpeg','-v','error','-i',f,'-f','f32le','-ac','2','-ar',str(SR),'-'],capture_output=True).stdout; return np.frombuffer(b,np.float32).reshape(-1,2).astype(np.float64)
PLK=False
NN={'c':0,'d':2,'e':4,'f':5,'g':7,'a':9,'b':11}
def nm(s): 
    m=re.match(r'([A-Ga-g])(b|#|s)?(-?\d)',s); return NN[m[1].lower()]+{None:0,'b':-1,'#':1,'s':1}[m[2]]+12*(int(m[3])+1)
def trim(x,pre=.004,th=.02):
    e=np.abs(x).max(1); e=np.convolve(e,np.ones(64)/64,'same'); i=np.argmax(e>e.max()*th); i=max(0,i-int(pre*SR)); return x[i:]
def f0(x,guess):
    """refine pitch near a guess (midi), trying octave errors in the file name"""
    m=x.mean(1); a=int(min(.35*SR,len(m)*.25)); seg=m[a:a+65536]; seg=seg*np.hanning(len(seg)); n=1<<18; X=np.abs(np.fft.rfft(seg,n)); hz=SR/n
    best=None
    for o in(-12,0,12,24):
        f=440*2**((guess+o-69)/12)
        if f<25 or f>5000: continue
        s=0;c=[]
        for h in range(1,9):
            k=f*h/hz; w=max(2,int(k*.035)); lo=int(k)-w
            if k+w>=len(X): break
            j=lo+np.argmax(X[lo:int(k)+w]); s+=np.log(X[j]+1e-6)-np.log(np.median(X[max(1,int(k-.45*f/hz)):int(k+.45*f/hz)])+1e-6)
            c.append((X[j]/h,1200*np.log2(j*hz/(f*h))))
        # penalise when half-integer partials are just as strong (octave too high)
        odd=np.mean([np.log(X[int((h+.5)*f/hz)-int(.03*f/hz)-1:int((h+.5)*f/hz)+int(.03*f/hz)+2].max()+1e-6) for h in range(0,4)]); on=np.mean([np.log(X[int(h*f/hz)-int(.03*f/hz)-1:int(h*f/hz)+int(.03*f/hz)+2].max()+1e-6) for h in range(1,5)])
        sc=s/len(c)+(.5*min(3,on-odd)); 
        if best is None or sc>best[0]+.02: 
            ws=sorted(c[:1] if PLK else c,reverse=True)[:4]; best=(sc,guess+o,sum(a*b for a,b in ws)/sum(a for a,_ in ws))
    return best[1],best[2],best[0]
def loop(x,lo,hi,minlen,maxlen,xf=.12):
    """find the loop whose two ends look most alike, then bake an equal-power crossfade into the tail"""
    m=x.mean(1); X=int(xf*SR); best=(-9,0,0); w=2048; b0=int(hi*SR)
    if b0>len(m)-X-w: b0=len(m)-X-w
    A=np.arange(int(lo*SR),max(int(lo*SR)+1,b0-int(minlen*SR)),997)
    for b in range(b0,max(b0-int(.35*SR),int(lo*SR)+int(minlen*SR)),-1471):
        tb=m[b-w:b+w]; nb=np.linalg.norm(tb)+1e-9
        a0=max(int(lo*SR),b-int(maxlen*SR),w); a1=b-int(minlen*SR)
        if a1<=a0: continue
        seg=m[a0-w:a1+w]; n=1<<int(np.ceil(np.log2(len(seg)+2*w))); c=np.fft.irfft(np.fft.rfft(seg,n)*np.conj(np.fft.rfft(tb,n)),n)[:a1-a0]
        cs=np.concatenate([[0],np.cumsum(seg**2)]); e=np.sqrt(cs[2*w:2*w+len(c)]-cs[:len(c)])+1e-9; r=c[:len(e)]/(e*nb); r=r-.25*np.abs(np.log(e/nb)); i=int(np.argmax(r))
        if r[i]>best[0]: best=(float(r[i]),a0+i,b)
    s,a,b=best
    if a==0: return x,None,s
    X=min(X,a-64); t=np.linspace(0,1,X)[:,None]; y=x[:b+int(.05*SR)].copy(); y[b-X:b]=x[b-X:b]*np.cos(t*np.pi/2)**(1 if s<.6 else 2)+x[a-X:a]*np.sin(t*np.pi/2)**(1 if s<.6 else 2); y[b:]=x[a:a+len(y)-b]; return y,(a,b),s
def build(name,items,maxlen,loopcfg=None,br='128k',rmsw=(.1,1.5),norm=True,octfix=True):
    global PLK; PLK=name=="pizz"
    """items: (file, named midi, layer)"""
    Z=[];buf=[np.zeros((int(.05*SR),2))]; buf[0][int(.025*SR)]=.9; pos=len(buf[0]); P=[]
    for f,g,l in items: x=trim(load(f)); P.append((x,)+f0(x,g))
    if octfix: o=int(np.median([p[1]-it[1] for p,it in zip(P,items)]))
    for (x,r,c,sc),(f,g,l) in zip(P,items):
        if octfix and r-g!=o: x_,r=x,g+o; 
        if abs(c)>60: c=0
        x=x[:int((maxlen(r) if callable(maxlen) else maxlen)*SR)]; lp=None;q=0
        if loopcfg: x,lp,q=loop(x,**loopcfg)
        if not lp: fo=min(len(x)//3,int(.35*SR)); x=x.copy(); x[-fo:]*=np.cos(np.linspace(0,np.pi/2,fo))[:,None]**2
        a,b=int(rmsw[0]*SR),int(rmsw[1]*SR); R=np.sqrt((x[a:b]**2).mean()) if norm else 1; g_=.1/R if norm else 1; pk=np.abs(x).max()*g_
        if pk>.89: g_*=.89/pk
        x=x*g_; Z.append(dict(root=round(r+c/100,3),layer=l,at=pos,len=len(x),loop=[lp[0],lp[1]] if lp else None,g=round(float(.1/(R*g_)) if norm else 1,3)))
        buf+= [x,np.zeros((int(.06*SR),2))]; pos+=len(x)+int(.06*SR)
        print(f'{name} {os.path.basename(f):34s} root {r:3d} {c:+6.1f}c loop {None if not lp else (round(lp[0]/SR,2),round(lp[1]/SR,2))} q {q:.2f}')
    y=np.concatenate(buf); y=np.clip(y,-1,1); sf.write('/tmp/s.wav',y,SR,subtype='PCM_24'); subprocess.run(['ffmpeg','-v','error','-y','-i','/tmp/s.wav','-c:a','libmp3lame','-b:a',br,OUT+name+'.mp3'],check=True)
    json.dump(dict(name=name,marker=int(.025*SR),length=len(y),zones=sorted(Z,key=lambda z:(z['root'],z['layer']))),open(OUT+name+'.json','w'),separators=(',',':')); print(name,round(len(y)/SR),'s',os.path.getsize(OUT+name+'.mp3')//1024,'KB',flush=True)
if __name__=='__main__':
    W=sys.argv[1:] or ['piano','violins','violas','celli','flute','harp','erhu','cello','guitar','pizz']
    V=D+'VSCO-2-CE/'
    if 'piano' in W:
        I=[]
        for f in sorted(glob.glob(D+'SalamanderGrandPiano/**/*v*.flac',recursive=True)+glob.glob(D+'SalamanderGrandPiano/**/*v*.wav',recursive=True)):
            m=re.match(r'([A-G]#?\d)v(\d+)\.',os.path.basename(f))
            if m and 28<=nm(m[1])<=97 and m[2] in('4','10'): I.append((f,nm(m[1]),0 if m[2]=='4' else 1))
        build('piano',I,lambda r:7.5 if r<48 else 6 if r<64 else 4.5 if r<78 else 3,br='112k')
    L=dict(lo=1.2,hi=5.2,minlen=1.6,maxlen=3.9)
    if 'violins' in W: build('violins',[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),0) for f in sorted(glob.glob(V+'Strings/Violin Section/susVib/*_v1.wav'))],7,L)
    if 'violas' in W: build('violas',[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),0) for f in sorted(glob.glob(V+'Strings/Viola Section/susvib/*_v1_1.wav'))],7,L)
    if 'celli' in W: build('celli',[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),0) for f in sorted(glob.glob(V+'Strings/Cello Section/susvib/*_v1_1.wav'))],7,L)
    if 'flute' in W: build('flute',[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),0) for f in sorted(glob.glob(V+'Woodwinds/Flute/susvib/*_1.wav'))],7,L)
    if 'harp' in W: build('harp',[(f,nm(re.search(r'_([A-G]#?\d)_m',f)[1]),0) for f in sorted(glob.glob(V+'Strings/Harp/*_mf.wav'))],5,rmsw=(.02,.8))
    if 'erhu' in W: build('erhu',[(f,nm(re.search(r'erhu_([a-g]b?\d)_',f)[1]),0) for f in sorted(glob.glob(D+'aliexpress-erhu/Samples/sus/*rr1.wav'))],7,dict(lo=.5,hi=2.3,minlen=.7,maxlen=1.9,xf=.15))
    if 'cello' in W:
        I=[]
        for f in sorted(glob.glob(D+'karoryfer-bigcat.cello/Samples/sus/*_mf_*.wav')):
            n=nm(os.path.basename(f)); 
            if not any(a[1]==n for a in I): I.append((f,n,0))
        build('cello',I,7,dict(lo=.8,hi=4.5,minlen=1.0,maxlen=3.4))
    if 'guitar' in W:
        I=[]
        for f in sorted(glob.glob(D+'karoryfer.shinyguitar/Samples/acoustic/*_vl[134]_rr1_1.wav')): m=re.match(r'([a-g]b?\d)_vl(\d)',os.path.basename(f)); I.append((f,nm(m[1]),{'1':0,'3':1,'4':2}[m[2]]))
        build('guitar',I,4.5,rmsw=(.02,.8))
    if 'pizz' in W:
        I=[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),0) for f in sorted(glob.glob(V+'Strings/Violin Section/Pizz/*_v2_rr1.wav'))]+[(f,nm(re.search(r'_([A-G]#?\d)_v',f)[1]),1) for f in sorted(glob.glob(V+'Strings/Cello Section/pizzT/*_v2_RR1.wav'))]
        build('pizz',I,2,rmsw=(0,.3))
