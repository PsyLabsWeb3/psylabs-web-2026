"""Remove the computer maker's logos from the Macintosh textures without baking the room again.

Run with Blender headless: remove_badge.py -- <file.glb> [...]
Only the pixels of each logo change: they are filled with the grain of the plastic next to them.
The badge of Psy Labs is placed on the web (RoomEngine.addBadge). Run it once per file:
a second pass only clones plastic over plastic. After a new bake from the cleaned model it is not needed.
"""
import bpy, json, os, struct, sys, tempfile
import numpy as np
TMP=tempfile.mkdtemp()

def read(path):
    b=open(path,'rb').read(); n=struct.unpack('<I',b[12:16])[0]; return json.loads(b[20:20+n]),b[28+n:]
def write(path,j,views):
    data=b''
    for v,x in zip(j['bufferViews'],views): v['byteOffset']=len(data); v['byteLength']=len(x); data+=x+b'\0'*(-len(x)%4)
    j['buffers'][0]['byteLength']=len(data); t=json.dumps(j,separators=(',',':')).encode(); t+=b' '*(-len(t)%4)
    open(path,'wb').write(b'glTF'+struct.pack('<II',2,28+len(t)+len(data))+struct.pack('<I',len(t))+b'JSON'+t+struct.pack('<I',len(data))+b'BIN\0'+data)

def grow(m,k):
    for _ in range(k): p=np.pad(m,1); m=p[1:-1,1:-1]|p[:-2,1:-1]|p[2:,1:-1]|p[1:-1,:-2]|p[1:-1,2:]
    return m
def heal(a,box):
    """Clone the plastic beside the logo and bend its tone to match the border of the hole."""
    n=len(a); x0,x1,y0,y1=(round(v*n) for v in box); h,w=y1-y0,x1-x0; k=max(3,n//250); best=None
    part=a[y0-k:y1+k,x0-k:x1+k]; m=np.zeros(part.shape[:2],bool); m[k:-k,k:-k]=True; ring=grow(m,2)&~grow(m,1); tone=np.median(part[ring],0)
    for dy,dx in((h+k,0),(-h-k,0),(0,w+k),(0,-w-k),(2*h,0),(-2*h,0),(0,2*w),(0,-2*w)):
        c=a[y0-k+dy:y1+k+dy,x0-k+dx:x1+k+dx]
        if c.shape!=part.shape: continue
        score=c.std((0,1)).sum()+np.abs(np.median(c,(0,1))-tone).sum()
        if best is None or score<best[0]: best=(score,c.copy())
    src=best[1]; gap=part-src; middle=np.median(gap[ring],0)
    # A label may touch the logo: its border must not bleed into the repair
    gap=np.where((np.abs(gap-middle).max(2)>.05)[...,None],middle,gap); d=np.where(m[...,None],middle,gap)
    for _ in range(600):
        q=np.pad(d,((1,1),(1,1),(0,0)),'edge'); d=np.where(m[...,None],(q[:-2,1:-1]+q[2:,1:-1]+q[1:-1,:-2]+q[1:-1,2:])/4,d)
    part[m]=(src+d)[m]

# u0, u1, v0, v1 of the front and the back logo
SOURCE=[(.0755,.0950,.5995,.6220),(.4115,.4240,.7805,.7965)]
ROOM=[(.4135,.4320,.8345,.8505),(.1872,.2003,.6640,.6800)]
for path in sys.argv[sys.argv.index('--')+1:]:
    j,data=read(path); views=[data[v.get('byteOffset',0):v.get('byteOffset',0)+v['byteLength']] for v in j['bufferViews']]; name=os.path.basename(path)
    for im in j['images']:
        if len(j['images'])>1 and not im.get('name','').startswith('mac'): continue
        kind=im['mimeType'].split('/')[1]; f=f'{TMP}/{name}.{kind}'; open(f,'wb').write(views[im['bufferView']]); before=len(views[im['bufferView']])
        p=bpy.data.images.load(f); p.colorspace_settings.name='Non-Color'; W,H=p.size; a=np.empty(W*H*4,np.float32); p.pixels.foreach_get(a); a=a.reshape(H,W,4); rgb=a[...,:3].copy()
        for box in SOURCE if len(j['images'])==1 else ROOM: heal(rgb,box)
        a[...,:3]=np.clip(rgb,0,1); q=bpy.data.images.new('clean',W,H); q.colorspace_settings.name='Non-Color'; q.pixels.foreach_set(a.ravel()); q.filepath_raw=f+'.out'; q.file_format=kind.upper(); q.save(quality=94 if kind=='jpeg' else 90); views[im['bufferView']]=open(f+'.out','rb').read()
        print(name,(W,H),before,'->',len(views[im['bufferView']]))
    write(path,j,views)
