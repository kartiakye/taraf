import torch,time,sys,numpy as np,model,data,os,copy,multiprocessing as mp,math,json
from model import stft
def worker(q,seed):
    import torch; torch.set_num_threads(1); s=data.Synth(seed=seed)
    while True: q.put(s.batch(6,int(3*44100)))
def sisdr(e,c):
    a=(e*c).sum(1,keepdim=True)/(c**2).sum(1,keepdim=True).clamp_min(1e-9); t=a*c; return 10*torch.log10((t**2).sum(1)/((e-t)**2).sum(1).clamp_min(1e-9))
W={n:torch.hann_window(n) for n in(512,4096)}
def loss_fn(e,c):
    E=stft(e)/16;C=stft(c)/16; me=(E**2).sum(-1).add(1e-7).sqrt(); mc=(C**2).sum(-1).add(1e-7).sqrt()
    l=((E*(me**-.6).unsqueeze(-1)-C*(mc**-.6).unsqueeze(-1)).abs().mean()+1.5*(me**.4-mc**.4).abs().mean())
    for n,w in W.items():
        a=torch.stft(e,n,n//4,window=w,return_complex=True); b=torch.stft(c,n,n//4,window=w,return_complex=True)
        l=l+.5*((a.real**2+a.imag**2+1e-6)**.2-(b.real**2+b.imag**2+1e-6)**.2).abs().mean()
    pc=(c**2).mean(1); sdr=10*torch.log10((pc+1e-4)/(((e-c)**2).mean(1)+3e-4*pc+1e-5)); return l+(e-c).abs().mean()-.05*sdr.mean()
if __name__=='__main__':
    hours=float(sys.argv[1]); torch.set_num_threads(2); torch.manual_seed(0)
    net=model.Net(48,48,2); ema=copy.deepcopy(net); opt=torch.optim.AdamW(net.parameters(),1e-3,betas=(.9,.98),weight_decay=1e-3); step=0; el=0
    if os.path.exists('ck.pt'): k=torch.load('ck.pt'); net.load_state_dict(k['n']);ema.load_state_dict(k['e']);opt.load_state_dict(k['o']);step=k['s'];el=k['t']; print('resume',step,flush=True)
    q=mp.Queue(3); p=mp.Process(target=worker,args=(q,step+11),daemon=True); p.start()
    Z=np.load('eval.npz'); Y=torch.tensor(Z['y']);C=torch.tensor(Z['c']); base=sisdr(Y,C).mean().item(); t0=time.time()-el; L=[]
    while time.time()-t0<hours*3600:
        y,c=q.get(); y=torch.tensor(y);c=torch.tensor(c); pr=(time.time()-t0)/(hours*3600); lr=1.8e-3*min(1,(step+1)/300)*(.02+.98*.5*(1+math.cos(math.pi*pr)))
        for g in opt.param_groups: g['lr']=lr
        g=(y.pow(2).mean(1,keepdim=True).sqrt()+1e-5)*2**(torch.rand(len(y),1)*2-1); y=y/g;c=c/g; opt.zero_grad(); tot=0
        for i in range(0,len(y),3):
            yy=y[i:i+3];cc=c[i:i+3]; X=stft(yy)/16; e=model.istft(model.apply(X,net(X))*16,yy.shape[1]); l=loss_fn(e,cc)*len(yy)/len(y); l.backward(); tot+=l.item()
        gn=torch.nn.utils.clip_grad_norm_(net.parameters(),1.)
        if torch.isfinite(gn): opt.step()
        step+=1; L.append(tot); d=min(.998,(step+1)/(step+20))
        with torch.no_grad():
            for a,b in zip(ema.parameters(),net.parameters()): a.lerp_(b,1-d)
        if step%250==0:
            with torch.no_grad(): E=torch.cat([model.enhance(ema,Y[i:i+2]) for i in range(0,len(Y),2)]); s=sisdr(E,C).mean().item(); el_=loss_fn(E,C).item()
            print(f'{step} {(time.time()-t0)/60:.0f}min loss {np.mean(L[-250:]):.4f} eval SI-SDR {s:.2f} (noisy {base:.2f}) evloss {el_:.4f} lr {lr:.1e}',flush=True)
        if step%100==0:
            torch.save({'n':net.state_dict(),'e':ema.state_dict(),'o':opt.state_dict(),'s':step,'t':time.time()-t0},'ck.tmp'); os.replace('ck.tmp','ck.pt')
