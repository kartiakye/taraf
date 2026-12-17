import torch,numpy as np,model,data,evalset
from train import sisdr
from scipy.signal import fftconvolve,stft,istft
torch.set_num_threads(1); net=model.Net(48,48,2); k=torch.load('ck.pt'); net.load_state_dict(k['e']); s=data.Synth('te',31); S=evalset.src(); n=44100*6; r=np.random.default_rng(8); R={}
def gate(y):      # spectral gating / Wiener with a noise profile from the quietest frames
    f,t,Y=stft(y,44100,nperseg=2048,noverlap=1536); P=np.abs(Y)**2; e=P.sum(0); q=np.argsort(e)[:max(4,len(e)//10)]; N=P[:,q].mean(1,keepdims=True)*1.5; G=np.maximum(1-N/(P+1e-12),.05)
    from scipy.ndimage import uniform_filter; G=uniform_filter(G,(3,3)); return istft(Y*G,44100,nperseg=2048,noverlap=1536)[1][:len(y)]
def lsd(e,c):
    f=lambda x:np.log10(np.abs(stft(x,44100,nperseg=2048)[2][:930])**2+1e-9)*10
    a,b=f(e),f(c); return np.mean(np.sqrt(((a-b)**2).mean(0)))
for nm,x in S.items():
    for _ in range(4):
        while True:
            i=r.integers(0,max(1,len(x)-n)); c=np.pad(x[i:i+n],(0,max(0,n-len(x)))).astype(float); X=np.abs(np.fft.rfft(c))**2; F=np.fft.rfftfreq(n,1/44100)
            if X[F<75].sum()<.04*X.sum(): break
        c*=.1/data.active_rms(c); hm=0
        for d,y in {'steady noise':c+s.bed(n)*.1*10**-.5,'knocks and bumps':c+s.bumps(n)*.5,'both plus light room':c+fftconvolve(c,s.rir()*.5)[:n]+s.bed(n)*.1*10**-.6+s.bumps(n)*.4}.items():
            with torch.no_grad(): e=model.enhance(net,torch.tensor(y[None],dtype=torch.float32))[0].numpy()
            g=gate(y); q=lambda a:sisdr(torch.tensor(a[None]),torch.tensor(c[None])).item()
            print(nm,d,round(q(y),1),'->',round(q(e),1)) if q(e)<q(y)-2 else 0; R.setdefault(d,[]).append((q(y),q(g),q(e),lsd(y,c),lsd(g,c),lsd(e,c)))
for d,v in R.items(): print(d,np.mean(v,0).round(1), 'worst net-vs-raw',round(min(a[2]-a[0] for a in v),1))
