"""Cut, mix and synthesize the room's sound effects. Recordings: CC0, listed in assets/CREDITS.md.

Needs numpy and ffmpeg. Usage: build_sounds.py <folder with the original recordings>
Expected: bsb/<number>.ogg from BigSoundBank and oga/x/<name>.ogg from the OpenGameArt pack.
"""
import os, subprocess, sys
import numpy as np
SRC=sys.argv[1]; HERE=os.path.dirname(os.path.abspath(__file__)); OUT=os.path.normpath(HERE+'/../../public/sounds'); SR=44100
os.makedirs(OUT,exist_ok=True)

def load(name,start=0,end=None,effects='anull'):
    raw=subprocess.run(['ffmpeg','-v','error','-i',f'{SRC}/{name}.ogg','-ac','1','-ar',str(SR),'-af',effects,'-f','f32le','-'],capture_output=True,check=True).stdout
    x=np.frombuffer(raw,np.float32).copy(); return x[int(start*SR):None if end is None else int(end*SR)]
def fade(x,into=.003,out=.05):
    x=x.copy(); a,b=int(into*SR),min(len(x),int(out*SR)); x[:a]*=np.linspace(0,1,a); x[-b:]*=np.linspace(1,0,b)**2; return x
def level(x,peak): return x*peak/np.abs(x).max()
def mix(length,*parts):
    y=np.zeros(int(length*SR),np.float32)
    for at,x in parts: i=int(at*SR); x=x[:len(y)-i]; y[i:i+len(x)]+=x
    return y
def save(name,x,peak=.8,rate='72k'):
    x=level(x,peak); path=f'{OUT}/{name}.mp3'
    subprocess.run(['ffmpeg','-v','error','-y','-f','f32le','-ar',str(SR),'-ac','1','-i','-','-codec:a','libmp3lame','-b:a',rate,'-map_metadata','-1',path],input=x.astype(np.float32).tobytes(),check=True)
    print(f'{name:14s} {len(x)/SR:.2f} s  {os.path.getsize(path)/1000:.1f} KB')

for i,at in enumerate((.43,2.53,3.24,6.82,7.55,8.27),1):
    save(f'step-{i}',fade(load('bsb/0514',at-.045,at+.235,'highpass=f=70,lowpass=f=7000'),.012,.12))

key=fade(load('bsb/0029',.27,.45,'highpass=f=120'),.004,.03)
save('key',key,.6)
save('switch',mix(.3,(0,level(fade(load('bsb/0029',1.56,1.74),.004,.03),.6)),(.004,level(fade(load('oga/x/metal_hit_01',.02,.2,'lowpass=f=2600'),.001,.15),.35))),.6)
# Own beep: two soft partials, on purpose unlike any real computer's chime
t=np.arange(int(.42*SR))/SR; beep=(np.sin(2*np.pi*523.25*t)+.35*np.sin(2*np.pi*1046.5*t)+.12*np.sin(2*np.pi*1569.8*t))*np.minimum(1,t/.006)*np.exp(-t*6.5)
save('boot',mix(3.0,(0,level(beep.astype(np.float32),.5)),(.34,level(fade(load('bsb/1396',4.6,7.2,'highpass=f=110,lowpass=f=6500'),.05,.5),.55))),.6)
save('screen-off',mix(.35,(0,level(load('bsb/1783'),.5)),(.02,level(key,.35))),.5)

creak=fade(load('bsb/0303',.08,.85,'highpass=f=250'),.05,.3)
save('locker-open',mix(1.15,(0,level(fade(load('oga/x/metal_open_01',.03,.6),.002,.3),.8)),(.16,level(creak,.32)),(.05,level(fade(load('oga/x/metal_sheet_01')),.12))))
save('locker-close',mix(1.0,(0,level(fade(load('oga/x/metal_slam_01',.04),.002,.2),.8)),(.012,level(fade(load('oga/x/metal_close_01',.05),.002,.3),.5))),.85)
rattle=lambda k:level(fade(load('oga/x/metal_sheet_01',.01,.22,'lowpass=f=5000'),.002,.14),k)
save('locker-locked',mix(.75,(0,rattle(.6)),(.11,level(fade(load('oga/x/metal_hit_04',.02,.2),.002,.15),.25)),(.20,rattle(.5)),(.36,rattle(.3))),.65)
save('tuning',fade(load('bsb/0312',0,4.4,'highpass=f=220,lowpass=f=6500'),.03,.5),.5)

# ----- made here: filtered noise and decaying partials, with a few of the metal hits -----
rng=np.random.default_rng(7); T=lambda s:np.arange(int(s*SR))/SR
def band(x,low,high):
    f=np.fft.rfft(x); w=np.fft.rfftfreq(len(x),1/SR); return np.fft.irfft(f*(1/(1+(low/np.maximum(w,1))**4))*(1/(1+(w/high)**4)),len(x)).astype(np.float32)
def smooth(x,s): n=int(s*SR); return np.convolve(np.pad(x,(n,n),'edge'),np.ones(n)/n,'same')[n:-n].astype(np.float32)
def ring(partials,s): t=T(s); return fade(sum(a*np.sin(2*np.pi*f*t+f)*np.exp(-t*d) for f,a,d in partials).astype(np.float32),.001,s*.5)
hit=lambda name,s,fx='anull':level(fade(load('oga/x/'+name,.01,.01+s,fx),.001,s*.8),1)

# Spray: a jet of air with a slight flutter. The middle repeats while the can is pressed
t=T(2.4); jet=band(rng.standard_normal(len(t)),2300,11000)+.22*band(rng.standard_normal(len(t)),500,1500)
flutter=1+.35*smooth(rng.standard_normal(len(t)),.012)/.05*.12
save('spray',fade(jet*flutter*np.minimum(1,t/.018)*(1+.5*np.exp(-t*24)),.002,.12),.5)
# The ball inside the can, eight strokes
ball=ring([(3150,.6,60),(4720,.5,75),(6900,.35,95),(1480,.35,48)],.12); parts=[]
for i in range(9):
    at=.02+i*.092+rng.uniform(-.008,.008); parts+=[(at,ball*rng.uniform(.5,1)),(at+.024,ball*rng.uniform(.15,.4))]
save('shake',mix(1.0,*parts),.5)

# Shutter: every slat knocks the guides as it goes by, over the rumble of the roller. Same pace as GATE_SECONDS
n=int(2.6*SR); go=np.linspace(0,1,n); way=go*go*(3-2*go); pace=6*go*(1-go)/1.5
slats=[hit('metal_hit_01',.10,'lowpass=f=5200'),hit('metal_hit_04',.10,'lowpass=f=6000'),hit('metal_sheet_01',.16,'lowpass=f=6500')]
knock=[]
for k in range(1,47):
    at=int(np.searchsorted(way,k/47)); knock.append((at/SR,slats[k%3]*(.22+.42*pace[at])*rng.uniform(.6,1)))
rumble=band(rng.standard_normal(n),45,240); rumble=rumble/np.abs(rumble).max()*(.6+.4*np.sin(way*2*np.pi*23))*pace*.75
scrape=band(rng.standard_normal(n),1500,5200); scrape=scrape/np.abs(scrape).max()*(.5+.5*np.sin(way*2*np.pi*46))*pace*.16
squeal=load('bsb/0303',.08,.85,'highpass=f=400'); squeal=level(fade(squeal,.08,.3),.16)
save('gate',mix(2.75,(0,fade(rumble+scrape,.03,.15)),(0,hit('metal_open_01',.3)*.5),(.35,squeal),*knock),.75)
save('gate-slam',mix(1.2,(0,hit('metal_slam_01',.7)*.9),(0,band(ring([(58,1,9),(91,.7,11),(143,.4,14)],.6),30,400)*.9),(.03,hit('metal_sheet_01',.5)*.4),(.13,hit('metal_sheet_01',.4)*.2)),.85)

# Glass on the steel table, a swallow, and the fans of the servers
save('glass',mix(.6,(0,ring([(2210,.8,17),(3485,.5,24),(5630,.35,34),(7920,.18,48)],.5)*.7),(0,hit('metal_hit_01',.12,'lowpass=f=1800')*.35)),.45)
t=T(.30); f=np.interp(t,[0,.05,.11,.20,.30],[330,150,185,420,520]); throat=np.sin(2*np.pi*np.cumsum(f)/SR)*np.interp(t,[0,.012,.07,.12,.17,.30],[0,.9,.35,.75,.25,0])
wet=band(rng.standard_normal(len(t)),350,1500); wet=wet/np.abs(wet).max()*np.interp(t,[0,.008,.04,.12,.15,.3],[0,.5,.08,.30,.06,0])
save('gulp',fade((throat+.35*np.sin(4*np.pi*np.cumsum(f)/SR)*np.exp(-t*14)+wet).astype(np.float32),.002,.05),.6)
hum=load('bsb/1396',12,20,'highpass=f=90'); hum=hum/np.sqrt((hum**2).mean())*.12
def fans(seconds,keys,loud):
    t=T(seconds); speed=np.interp(t,*zip(*keys)); speed=smooth(speed,.25)[:len(t)]; at=np.cumsum(speed)%(len(hum)-2); air=np.interp(at,np.arange(len(hum)),hum)
    blade=sum(a*np.sin(2*np.pi*np.cumsum(k*205*speed)/SR+k) for k,a in((1,.05),(2,.035),(3,.016)))
    return fade(((air*1.2+blade)*speed**1.4*smooth(np.interp(t,*zip(*loud)),.1)[:len(t)]).astype(np.float32),.05,.4)
save('fans',fans(6.2,((0,.35),(2.6,1.7),(3.6,1.65),(6.2,1.1)),((0,.5),(2.6,1),(3.6,.9),(6.2,.0))),.5,'64k')
save('fans-down',fans(2.4,((0,1.2),(2.4,.25)),((0,.8),(2.4,0))),.4,'64k')

# Three small teasing laughs for the bottle: a buzzing voice shaped by the resonances of each vowel, with breath
VOWELS=dict(e=((560,90,1),(1950,130,.5),(2700,180,.28),(3700,260,.12)),i=((340,70,1),(2350,140,.42),(3050,200,.3),(3900,280,.12)),a=((780,100,1),(1280,120,.6),(2650,190,.22),(3600,260,.1)))
def vowel(x,name,size):
    f=np.fft.rfft(x,2*len(x)); w=np.fft.rfftfreq(2*len(x),1/SR); h=sum(a/(1+((w-c*size)/(b*size))**2) for c,b,a in VOWELS[name]); return np.fft.irfft(f*h,2*len(x))[:len(x)]
def laugh(syllables,size,seconds):
    """Syllables: start, length, pitch at the start and end in Hz, loudness, vowel."""
    y=np.zeros(int(seconds*SR))
    for at,long,high,low,loud,name in syllables:
        n=int((long+.10)*SR); t=np.arange(n)/SR; k=np.clip((t-.035)/long,0,1); f=(high+(low-high)*k**.8)*(1+.012*np.sin(2*np.pi*27*t+at*9))*(1+.006*smooth(rng.standard_normal(n),.006)/.06)
        ph=2*np.pi*np.cumsum(f)/SR; buzz=sum(np.sin(h*ph)/h**1.45 for h in range(1,26) if h*high<9000)
        voiced=np.interp(t,[0,.030,.055,.035+long*.6,.035+long,long+.10],[0,0,1,.75,.12,0]); air=band(rng.standard_normal(n),700,6500); air=air/np.abs(air).max()*np.interp(t,[0,.020,.055,.035+long,long+.10],[0,1,.16,.30,0])
        s=vowel(buzz*voiced*.42+air*.55,name,size); i=int(at*SR); y[i:i+n]+=(s/np.abs(s).max()*loud)[:len(y)-i]
    return fade(band(y,170,6000),.004,.1)
def run(first,count,gap,long,high,low,names,swing=0):
    """A row of 'heh': the second one is the highest, then they fall and get closer together."""
    out,at=[],first
    for i in range(count):
        q=i/(count-1); p=high+(low-high)*q+(high*.07 if i==1 else 0)
        out.append((at,long*(1-.18*q),p*1.06*rng.uniform(.98,1.02),p*.86,(.7 if i==0 else 1-.55*q)*rng.uniform(.9,1),names[i%len(names)])); at+=gap*(1-.16*q)*(1+swing*(-1)**i)
    return out
save('laugh-1',laugh(run(.02,6,.185,.105,365,255,'e'),1.14,1.5),.5)
save('laugh-2',laugh(run(.02,4,.215,.125,205,150,'ea')+run(1.02,3,.20,.11,190,140,'e'),1.0,1.9),.5)
save('laugh-3',laugh(run(.02,3,.17,.09,470,430,'i')+run(.66,5,.155,.085,450,310,'i'),1.2,1.7),.5)
