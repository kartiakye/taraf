"""Copies the site to a folder for hosts that cannot serve .onnx files (models become script modules)."""
import shutil,sys,os,base64
src=os.path.dirname(os.path.dirname(os.path.abspath(__file__))); out=sys.argv[1]; os.makedirs(out,exist_ok=True)
for d in('css','js','samples','vendor','fonts','demo'): shutil.copytree(f'{src}/{d}',f'{out}/{d}',dirs_exist_ok=True)
for f in('index.html','how.html','favicon.svg'): shutil.copy(f'{src}/{f}',out)
os.makedirs(f'{out}/models',exist_ok=True)
import glob
for m in ('denoise.onnx','notes.onnx','guitar-notes.onnx'):
    f=f'{src}/models/{m}'; b=open(f,'rb').read() if os.path.exists(f) else b''.join(open(p,'rb').read() for p in sorted(glob.glob(f+'.*.txt'),key=lambda p:int(p.split('.')[-2])))
    open(f'{out}/models/{m}.js','w').write('export default "'+base64.b64encode(b).decode()+'"')
