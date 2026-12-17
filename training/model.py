import torch,torch.nn as nn,torch.nn.functional as F,math
NF=2048;HOP=512
def bands():
    w=[4]*12+[8]*6+[16]*6+[32]*6+[64]*4; s=sum(w); 
    w.append(1025-s); assert w[-1]>0,(s); return w
class Net(nn.Module):
    def __init__(s,D=48,H=48,B=2):
        super().__init__(); s.w=bands(); s.K=len(s.w); s.D=D
        s.inp=nn.ModuleList([nn.Sequential(nn.Linear(3*w,D)) for w in s.w]); s.n0=nn.LayerNorm(D)
        s.t=nn.ModuleList([nn.LSTM(D,64,batch_first=True,bidirectional=True) for _ in range(B)]); s.tl=nn.ModuleList([nn.Linear(128,D) for _ in range(B)]); s.tn=nn.ModuleList([nn.LayerNorm(D) for _ in range(B)])
        s.f=nn.ModuleList([nn.GRU(D,H,batch_first=True,bidirectional=True) for _ in range(B)]); s.fl=nn.ModuleList([nn.Linear(2*H,D) for _ in range(B)]); s.fn=nn.ModuleList([nn.LayerNorm(D) for _ in range(B)])
        s.emb=nn.Parameter(torch.zeros(s.K,D))
        s.out=nn.ModuleList([nn.Sequential(nn.LayerNorm(D),nn.Linear(D,2*D),nn.Tanh(),nn.Linear(2*D,4*w)) for w in s.w])
    def forward(s,X):            # X: B,T,1025,2  (already level-normalised)
        B,T,_,_=X.shape; m=(X**2).sum(-1).clamp_min(1e-10); lm=torch.log(m)*0.15+0.6
        C=X*(m**-0.35).unsqueeze(-1)   # compressed complex
        Z=torch.cat([C[...,0:1],C[...,1:2],lm.unsqueeze(-1)],-1); z=[];i=0
        for k,w in enumerate(s.w): z.append(s.inp[k](Z[:,:,i:i+w].reshape(B,T,3*w))); i+=w
        z=s.n0(torch.stack(z,2)+s.emb); K=s.K;D=s.D
        for j in range(len(s.t)):
            h=s.tn[j](z).permute(0,2,1,3).reshape(B*K,T,D); h=s.tl[j](s.t[j](h)[0]).reshape(B,K,T,D).permute(0,2,1,3); z=z+h
            h=s.fn[j](z).reshape(B*T,K,D); h=s.fl[j](s.f[j](h)[0]).reshape(B,T,K,D); z=z+h
        o=[]
        for k,w in enumerate(s.w):
            q=s.out[k](z[:,:,k]).reshape(B,T,w,4); o.append(q[...,:2]*torch.sigmoid(q[...,2:]))
        return torch.cat(o,2)     # complex mask
win=torch.hann_window(NF)
def stft(x): 
    X=torch.stft(x,NF,HOP,window=win,return_complex=True,center=True); return torch.view_as_real(X).transpose(1,2).contiguous()   # B,T,F,2
def istft(X,n): return torch.istft(torch.view_as_complex(X.transpose(1,2).contiguous()),NF,HOP,window=win,length=n)
def apply(X,M): return torch.stack([X[...,0]*M[...,0]-X[...,1]*M[...,1],X[...,0]*M[...,1]+X[...,1]*M[...,0]],-1)
def enhance(net,y):   # y: B,n
    g=y.pow(2).mean(1,keepdim=True).sqrt()+1e-5; X=stft(y/g)/16.; return istft(apply(X,net(X))*16.,y.shape[1])*g
