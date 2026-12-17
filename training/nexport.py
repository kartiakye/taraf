import torch,nfeat,warnings,numpy as np,onnxruntime as o,os; from nfeat import *; warnings.filterwarnings('ignore')
class W(torch.nn.Module):
    def __init__(s,n): super().__init__(); s.n=n
    def forward(s,x): return torch.sigmoid(s.n(x))
n=NoteNet(); k=torch.load('nck.pt'); n.load_state_dict(k['e']); w=W(n).eval(); x=torch.randn(1,2,689,288)*.1+.2
P='/home/claude/taraf/models/guitar-notes.onnx'; torch.onnx.export(w,(x,),P,input_names=['x'],output_names=['p'],opset_version=17,dynamo=False); s=o.InferenceSession(P)
print('step',k['s'],'err',abs(s.run(None,{'x':x.numpy()})[0]-w(x).detach().numpy()).max(),os.path.getsize(P)//1024,'KB')
r=np.random.default_rng(0); a=(r.standard_normal(22050*2)*.1+np.sin(np.arange(44100)*.05)*.3).astype(np.float32); a.tofile('/tmp/a.f32'); feat(torch.tensor(a[None]))[0].numpy().tofile('/tmp/f.f32')
