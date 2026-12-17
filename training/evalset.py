# fixed held-out benchmark: guitars, players and noises the network never sees in training
import numpy as np,soundfile as sf,data,pickle,glob,subprocess
from bank import load,SR,D
def src():
    o={}
    o['real_DI_A']=load(D+'Automated-GuitarAmpModelling/Data/test/ht1-input.wav')
    o['real_DI_B']=load(D+'pedalnet/data/in.wav')[SR*200:SR*280]
    o['alp_nylon1']=load(D+'alpaca-guitarset/data/open_subset/starlight/audio/starlight_2.3_nylon_guitar.wav')
    o['alp_nylon2']=load(D+'alpaca-guitarset/data/open_subset/blur_of_life/audio/blur_of_life_2.5_nylon_guitar.wav')
    o['alp_jazz']=load(D+'alpaca-guitarset/data/open_subset/starlight/audio/starlight_1.3_jazz_guitar.wav')
    o['real_triads']=load(D+'essentia-audio/recorded/guitar_triads.flac')
    return o
if __name__=='__main__':
    s=data.Synth('te',4242); S=src(); n=SR*8; Y=[];C=[];T=[]; r=np.random.default_rng(1)
    for k,x in S.items():
        print(k,len(x)/SR)
        x=np.pad(x,(0,max(0,n-len(x))))
        c=0;tries=0
        while c<5 and tries<50:
            tries+=1; i=r.integers(0,len(x)-n+1); z=x[i:i+n]
            if data.rms(z)<.05*np.abs(x).max()*.3: continue
            y,t=s.pair(n,z.astype(float)); Y.append(y);C.append(t);T.append(k); c+=1
    np.savez('eval.npz',y=np.stack(Y),c=np.stack(C),t=T); print(len(Y))
