import torch,model,sys,onnx,warnings; warnings.filterwarnings('ignore')
net=model.Net(48,48,2); k=torch.load('ck.pt'); net.load_state_dict(k['e']); net.eval(); x=torch.randn(1,345,1025,2)*.1
torch.onnx.export(net,(x,),'/home/claude/taraf/models/denoise.onnx',input_names=['x'],output_names=['mask'],opset_version=17,dynamo=False)
import onnxruntime as o,os,numpy as np; s=o.InferenceSession('/home/claude/taraf/models/denoise.onnx'); print('step',k['s'],'err',np.abs(s.run(None,{'x':x.numpy()})[0]-net(x).detach().numpy()).max(),os.path.getsize('/home/claude/taraf/models/denoise.onnx')//1024,'KB')
