import torch,time,sys,numpy as np,pickle,os,copy,math,multiprocessing as mp,data
from scipy.signal import resample_poly
import nfeat
from nfeat import *
def make(seed,q,val=False,count=None):
    torch.set_num_threads(1); B,N=pickle.load(open('bank.pkl','rb')); 
    hold=('tj_nylon','ovation'); B2={k:v for k,v in B.items() if (k in hold)==val}; src=open('render.py').read().replace(',cache=True','').split("if __name__")[0]
    src=src.replace("n=n+capo; k=keys","n=n+capo; LOG.append((t,n+tune,vel,dur)); k=keys").replace("p=np.array([3,1.5,3,.8,.8,1,2,.8])","p=PP").replace("L=10*SR","L=10*SR").replace("r.uniform(-.4,.4)+r.integers","r.uniform(-.25,.25)+r.integers")
    w=dict(shiny_acoustic=3,shiny_electric=1.5,emily=3,black=.8,green=.8,tj_nylon=1,tj_acoustic=2,ovation=1); ns={}; exec(src,ns); ns['PP']=np.array([w[k] for k in B2])
    s=data.Synth('te' if val else 'tr',seed); r=np.random.default_rng(seed); i=0
    while count is None or i<count:
        i+=1; ns['LOG']=[]; x=ns['clip'](B2,N,r)/32768.; LOG=ns['LOG']
        if r.random()<.75:
            y,_=s.pair(len(x),x)
            if r.random()<.6: y=.35*y/ (data.rms(y)+1e-6)*.1+.65*_/(data.rms(_)+1e-6)*.1 if r.random()<.6 else _     # partially cleaned
        else: y=x
        y=resample_poly(y,1,2).astype(np.float32); T=len(y)//HOP+1; on=np.zeros((T,NP),np.float32); fr=np.zeros((T,NP),np.float32); ve=np.zeros((T,NP),np.float32)
        for t,n,v,d in LOG:
            m=int(round(n)); 
            if not P0<=m<=P1 or t<0 or t>9.95: continue
            f=t*SR/HOP; a=int(round(f)); e=min(T,int(round((t+max(.06,min(d+.03,3.5-(m-40)*.045)))*SR/HOP)))
            for j in range(max(0,a-1),min(T,a+2)): on[j,m-P0]=max(on[j,m-P0],math.exp(-(j-f)**2/1.2))
            fr[a:e,m-P0]=1; ve[a:e,m-P0]=v
        q.put((y.astype(np.float16) if not val else y,on.astype(np.float16),fr.astype(np.float16),ve.astype(np.float16),[(t,int(round(n))) for t,n,v,d in LOG if 0<=t<9.9 and P0<=round(n)<=P1]))
def peaks(on,th=.4):
    o=[]; T,P=on.shape
    for p in range(P):
        c=on[:,p]; k=np.where((c[1:-1]>=th)&(c[1:-1]>c[:-2])&(c[1:-1]>=c[2:]))[0]+1; last=-9
        for i in k:
            if i-last>=4: o.append((i*HOP/SR,p+P0)); last=i
    return o
def f1(ref,est):
    used=set();tp=0
    R=[]; 
    for t,m in sorted(ref):
        if not any(m==b and abs(t-a)<.04 for a,b in R): R.append((t,m))
    for t,m in R:
        b=None
        for i,(a,n) in enumerate(est):
            if i not in used and n==m and abs(a-t)<.05 and (b is None or abs(a-t)<abs(est[b][0]-t)): b=i
        if b is not None: used.add(b); tp+=1
    return tp,len(R),len(est)
def sc(z): a,b,c=np.sum(z,0); return 2*a/max(1,b+c),a/max(1,c),a/max(1,b)
if __name__=='__main__':
    H=float(sys.argv[1]); torch.set_num_threads(2); torch.manual_seed(1)
    if not os.path.exists('nval.pkl'):
        class Q(list): put=list.append
        v=Q(); make(99,v,True,24); pickle.dump(list(v),open('nval.pkl','wb'))
    V=pickle.load(open('nval.pkl','rb')); net=NoteNet(); ema=copy.deepcopy(net); opt=torch.optim.AdamW(net.parameters(),1e-3,weight_decay=1e-3); step=0;el=0
    print(sum(p.numel() for p in net.parameters()),flush=True)
    if os.path.exists('nck.pt'): k=torch.load('nck.pt');net.load_state_dict(k['n']);ema.load_state_dict(k['e']);opt.load_state_dict(k['o']);step=k['s'];el=k['t']
    q=mp.Queue(15); W=[mp.Process(target=make,args=(step*3+i+1,q),daemon=True) for i in range(1)]; [w.start() for w in W]; t0=time.time()-el; LL=[]; bce=torch.nn.functional.binary_cross_entropy_with_logits; pool=[]
    while time.time()-t0<H*3600:
        while len(pool)<200 or (not q.empty() and len(pool)<900): pool.append(q.get()[:4])
        while not q.empty(): pool[np.random.randint(len(pool))]=q.get()[:4]
        I=np.random.randint(0,len(pool),8); n=HOP*320; xs=[];L=[]
        for i in I:
            y,o,f,v=pool[i]; a=np.random.randint(0,(len(y)-n)//HOP); xs.append(y[a*HOP:a*HOP+n]); L.append(np.stack([o[a:a+321],f[a:a+321],v[a:a+321]]))
        X=torch.tensor(np.stack(xs).astype(np.float32)); Y=torch.tensor(np.stack(L).astype(np.float32)); fe=feat(X)
        # tilt / gain augmentation on the log features
        fe=fe+torch.randn(8,1,1,1)*.12+torch.randn(8,1,1,1)*.2*torch.linspace(-1,1,NB)
        pr=(time.time()-t0)/(H*3600); lr=2e-3*min(1,(step+1)/200)*(.02+.98*.5*(1+math.cos(math.pi*pr))); [g.update(lr=lr) for g in opt.param_groups]
        Z=net(fe); wt=torch.ones(321); wt[:8]=0; wt[-8:]=0; wt=wt[None,:,None]
        l=(bce(Z[:,0],Y[:,0],reduction='none',pos_weight=torch.tensor(4.))*wt).mean()*6+(bce(Z[:,1],Y[:,1],reduction='none',pos_weight=torch.tensor(1.5))*wt).mean()*1.5+((torch.sigmoid(Z[:,2])-Y[:,2])**2*Y[:,1]*wt).mean()*4
        opt.zero_grad(); l.backward(); torch.nn.utils.clip_grad_norm_(net.parameters(),1.); opt.step(); step+=1; LL.append(l.item()); d=min(.998,(step+1)/(step+20))
        with torch.no_grad():
            for a,b in zip(ema.parameters(),net.parameters()): a.lerp_(b,1-d)
            for a,b in zip(ema.buffers(),net.buffers()): a.copy_(b)
        if step%300==0:
            ema.eval(); R={}
            with torch.no_grad():
                for y,o,f,v,ref in V:
                    O=torch.sigmoid(ema(feat(torch.tensor(y)[None])))[0,0].numpy()
                    for th in(.3,.4,.5,.6): R.setdefault(th,[]).append(f1(ref,peaks(O,th)))
            print(f'{step} {(time.time()-t0)/60:.0f}min loss {np.mean(LL[-300:]):.4f} pool {len(pool)}',' '.join(f'{t}:{sc(z)[0]:.3f}({sc(z)[1]:.2f}/{sc(z)[2]:.2f})' for t,z in R.items()),flush=True)
            torch.save({'n':net.state_dict(),'e':ema.state_dict(),'o':opt.state_dict(),'s':step,'t':time.time()-t0},'nck.tmp'); os.replace('nck.tmp','nck.pt')
