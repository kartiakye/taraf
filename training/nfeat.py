import numpy as np,torch,math
SR=22050;HOP=256;BPS=3;M0=28;NB=96*BPS          # 3 bins per semitone from E1(28)
def fb(n):
    f=np.arange(n//2+1)*SR/n; W=np.zeros((NB,n//2+1),np.float32)
    for b in range(NB):
        c=440*2**((M0+b/BPS-69)/12); bw=max(c*(2**(1/36)-2**(-1/36)),SR/n*1.0); w=np.maximum(0,1-np.abs(f-c)/bw); s=w.sum(); W[b]=w/max(s,1e-6) if s>0 else 0
    return torch.tensor(W)
F8=fb(8192);F2=fb(2048);w8=torch.hann_window(8192);w2=torch.hann_window(2048)
def feat(x):           # x: B,n @22050 -> B,2,T,NB  (log, level-normalised)
    x=x/(x.pow(2).mean(1,keepdim=True).sqrt()*4+1e-5); o=[]
    for n,W,w in((8192,F8,w8),(2048,F2,w2)):
        S=torch.stft(x,n,HOP,window=w,center=True,pad_mode='constant',return_complex=True).abs()*(2/n*4); o.append(torch.log(1e-4+torch.einsum('bft,kf->btk',S,W))*.2+1.)
    return torch.stack(o,1)
HARM=[-12,0,12,19,24,28,31,34,36]
P0,P1=38,88; NP=P1-P0+1
class NoteNet(torch.nn.Module):
    def __init__(s,C=32,L=6):
        super().__init__(); nn=torch.nn; s.h=HARM; k=2*len(HARM)
        s.a=nn.Conv2d(k,C,(3,3),padding=(1,0),stride=(1,3)); s.b0=nn.BatchNorm2d(C); s.bl=nn.ModuleList()
        for i in range(L): d=[1,2,4,8,1,2,4,8][i]; s.bl.append(nn.Sequential(nn.Conv2d(C,C,(5,1),padding=(2*d,0),dilation=(d,1),groups=C),nn.Conv2d(C,2*C,(1,13),padding=(0,6)) if i%2==0 else nn.Conv2d(C,2*C,(1,1)),nn.GLU(1),nn.BatchNorm2d(C)))
        s.g=nn.GRU(C,32,batch_first=True,bidirectional=True); s.o=nn.Conv2d(C+64,3,1)
    def forward(s,X):                    # B,2,T,NB
        base=(P0-M0)*BPS-1; W=NP*BPS; pad=12*BPS+6; Z=torch.nn.functional.pad(X,(pad,pad+30*BPS),value=-.84); ch=[]
        for h in s.h: i=base+h*BPS+pad; ch.append(Z[:,:,:,i:i+W])
        z=torch.relu(s.b0(s.a(torch.cat(ch,1))))     # B,C,T,NP
        for b in s.bl: z=z+b(z)
        B,C,T,P=z.shape; g=s.g(z.permute(0,3,2,1).reshape(B*P,T,C))[0].reshape(B,P,T,64).permute(0,3,2,1)
        return s.o(torch.cat([z,g],1))   # B,3,T,NP : onset, frame, velocity logits
