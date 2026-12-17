import glob,os,re,csv,numpy as np,pickle
from bank import load,SR,D
def build():
    lic={}
    for l in open(D+'ESC-50/LICENSE',errors='ignore'):
        m=re.match(r'- \[(.+?)\.ogg\].*\[(.+?)\]\s*$',l)
        if m: lic[m[1]]=m[2]
    S={'tr':[], 'te':[]}; H={'tr':[],'te':[]}
    hit={'door_wood_knock','footsteps','mouse_click','keyboard_typing','can_opening','door_wood_creaks','clapping','drinking_sipping','coughing','glass_breaking','clock_tick','sneezing'}
    skip={'church_bells','crying_baby','siren','clock_alarm','crickets','rooster','hen','crow','chirping_birds','cat','sheep','cow','frog','pig','insects','fireworks'}
    used=0
    for r in csv.DictReader(open(D+'ESC-50/meta/esc50.csv')):
        k=r['filename'][:-4]; base=k.rsplit('-',1)[0]
        L=[lic[base]] if base in lic else []
        if not L or L[0] not in('CC0','CC-BY'): continue
        if r['category'] in skip: continue
        x=load(D+'ESC-50/audio/'+r['filename']); x=np.trim_zeros(x)
        if len(x)<3000: continue
        used+=1; P=H if r['category'] in hit else S; P['te' if r['fold']=='5' else 'tr'].append(x)
    for d,t in(('noise_train','tr'),('noise_test','te')):
        for f in sorted(glob.glob(D+f'MS-SNSD/{d}/*.wav')): 
            x=load(f)[:SR*25]
            if len(x)>3000: (H if re.search('Shutting|Typing|Squeaky',f) else S)[t].append(x)
    fs=sorted(glob.glob(D+'body_percussion/**/*.wav',recursive=True))[::4]+sorted(glob.glob(D+'karoryfer.shinyguitar/Samples/acoustic/perc*'))
    for i,f in enumerate(fs):
        try: x=load(f)[:SR*2]
        except Exception: continue
        if len(x)>2000: H['te' if i%8==0 else 'tr'].append(x)
    print('esc used',used,{k:len(v) for k,v in S.items()},{k:len(v) for k,v in H.items()})
    n=lambda x:(x*32000/max(1e-5,np.abs(x).max())).astype(np.int16)
    return {k:[n(x) for x in v] for k,v in S.items()},{k:[n(x) for x in v] for k,v in H.items()}
if __name__=='__main__': pickle.dump(build(),open('noise.pkl','wb'),-1)
