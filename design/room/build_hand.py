"""First-person hand: build, preview, bake and export.

Run with Blender headless; ROOM_OUT is a working folder outside the repo:
  preview [pose]  renders the hand from the visitor's eyes to ROOM_OUT/hand-<pose>.png
  export [pose]   bakes the light and writes public/models/psy-hand-<pose>.glb (psy-hand.glb for the can)

Poses, all in meters with +Y away from the visitor:
  can    the spray can stands on the origin and sprays towards +Y
  press  the tip of the index finger is the origin
  grab   the origin is the middle of a vertical handle
  bottle the bottle stands on the origin and the hand wraps its body
"""
import bpy, math, os, sys
import numpy as np
from mathutils import Vector
HERE=os.path.dirname(os.path.abspath(__file__)); OUT=os.environ['ROOM_OUT']+'/'; PUB=os.path.normpath(HERE+'/../../public/models')+'/'
MODE=sys.argv[sys.argv.index('--')+1]; SIZE=1024
POSE=(sys.argv[sys.argv.index('--')+2:]+['can'])[0]; MODEL='psy-hand' if POSE=='can' else 'psy-hand-'+POSE
# Reuse the room's materials and helpers without building the room.
source=open(HERE+'/build_room_v02.py').read(); exec(compile(source[:source.index('# ===== shell')],'room helpers','exec'),globals())
V3=Vector

def curve(pts,step=.0016):
    """Catmull-Rom through (point, radius) pairs, so fingers bend instead of folding."""
    q=[np.array([*p,r]) for p,r in pts]; q=[2*q[0]-q[1]]+q+[2*q[-1]-q[-2]]; out=[]
    for a,b,c,d in zip(q,q[1:],q[2:],q[3:]):
        n=max(3,int(np.linalg.norm(c[:3]-b[:3])/step))
        for k in range(n): s=k/n; out.append(.5*(2*b+(c-a)*s+(2*a-5*b+4*c-d)*s*s+(3*b-a-3*c+d)*s**3))
    return out+[q[-2]]
def patch(a,b,n=16):
    """Fill the skin between two curves."""
    a,b=np.array(a),np.array(b); pick=lambda c,s:c[min(len(c)-1,int(s*(len(c)-1)+.5))]
    return [pick(a,i/40)*(1-k/n)+pick(b,i/40)*k/n for i in range(41) for k in range(n+1)]
def skin(balls):
    """Union of many spheres, remeshed into one smooth surface."""
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=2,radius=1); s=bpy.context.object; v=np.array([x.co[:] for x in s.data.vertices]); f=np.array([x.vertices[:] for x in s.data.polygons]); bpy.data.objects.remove(s)
    vs=np.concatenate([v*x[3]+x[:3] for x in balls]); fs=np.concatenate([f+i*len(v) for i in range(len(balls))])
    me=bpy.data.meshes.new('glove'); me.from_pydata(vs.tolist(),[],fs.tolist()); o=bpy.data.objects.new('glove',me); sc.collection.objects.link(o); bpy.context.view_layer.objects.active=o
    m=o.modifiers.new('skin','REMESH'); m.mode='VOXEL'; m.voxel_size=.0011; m.use_smooth_shade=True
    m=o.modifiers.new('soft','SMOOTH'); m.factor=.5; m.iterations=12 if ROUND else 26
    return o

# ----- glove: right hand -----
D=lambda a,q,z:(q*math.cos(math.radians(a)),q*math.sin(math.radians(a)),z)
ROUND=POSE in('can','bottle')  # wrapped around a 65 mm cylinder
if ROUND:
    wrist=(.088,-.100,.050); elbow=(.215,-.395,-.120)
    index=curve([((.0600,.000,.136),.0152),((.0585,-.002,.158),.0128),((.0510,-.003,.1790),.0134),((.0380,-.001,.1935),.0114),((.0240,.001,.1990),.0118),((.0050,.003,.1965),.0100)])
    wrap=lambda z,k:curve([(D(4,.0625,z),.0154*k),(D(28,.0580,z-.001),.0130*k),(D(52,.0520,z-.002),.0134*k),(D(74,.0470,z-.003),.0116*k),(D(94,.0455,z-.004),.0120*k),(D(126,.0438,z-.005),.0100*k)])
    if POSE=='bottle': index=wrap(.138,.98)
    rest_=[wrap(z,k) for z,k in((.114,1.),(.090,.99),(.067,.89))]
    thumb=curve([((.0800,-.084,.070),.0215),((.0640,-.072,.092),.0205),((.0440,-.0620,.112),.0160),((.0260,-.0550,.123),.0136),((.0100,-.0500,.131),.0140),((-.0060,-.0460,.137),.0118),((-.0200,-.0415,.141),.0104)])
    bone=lambda m,r,dz:curve([(tuple(V3(wrist)+V3((0,.004,dz))),.0225),(tuple((V3(wrist)+V3(m))/2+V3((.006,0,.002))),.0185),(m,r)])
    palm=[bone((.0600,.000,.136),.0152,.016),bone(D(4,.0625,.114),.0154,.006),bone(D(4,.0625,.090),.0152,-.004),bone(D(4,.0625,.067),.0137,-.013)]
    balls=index+sum(rest_,[])+thumb+sum(palm,[])
    for a,b in zip(palm,palm[1:]): balls+=patch(a,b)
    # The web between the thumb and the index finger
    balls+=patch(thumb[:len(thumb)*52//100],palm[0]); balls+=patch(curve([((.0500,-.0640,.107),.0125),((.0560,-.0560,.110),.0120)]),curve([((.0590,-.020,.133),.0115),((.0605,-.004,.142),.0120)]))
else:
    if POSE=='press':
        wrist,elbow=(.060,-.205,-.006),(.150,-.500,-.130)
        fingers=[[((.0180,-.112,.018),.0156),((.0140,-.084,.0265),.0136),((.0090,-.056,.0235),.0136),((.0050,-.032,.0140),.0118),((.0025,-.016,.0065),.0116),((0,0,0),.0098)],
            [((.0405,-.108,.021),.0160),((.0410,-.084,.0215),.0138),((.0415,-.064,.0060),.0140),((.0410,-.062,-.0150),.0122),((.0405,-.074,-.0280),.0120),((.0400,-.090,-.0300),.0102)],
            [((.0615,-.114,.016),.0157),((.0620,-.092,.0150),.0134),((.0625,-.074,-.0010),.0136),((.0615,-.073,-.0200),.0118),((.0605,-.085,-.0320),.0116),((.0600,-.100,-.0330),.0100)],
            [((.0800,-.125,.007),.0142),((.0805,-.106,.0050),.0120),((.0805,-.092,-.0090),.0121),((.0790,-.092,-.0240),.0106),((.0780,-.103,-.0330),.0104),((.0770,-.115,-.0330),.0090)]]
        thumb=curve([((.0360,-.186,-.010),.0215),((.0170,-.160,-.016),.0195),((.0060,-.134,-.021),.0158),((.0060,-.113,-.026),.0138),((.0130,-.095,-.030),.0136),((.0240,-.082,-.031),.0112)])
        web=(((.0110,-.140,-.014),.0125),((.0160,-.114,.008),.0120))
    else:
        wrist,elbow=(.079,-.128,-.014),(.200,-.415,-.150)
        fingers=[[((.0480+s,-.040,z),.0154*k),((.0450+s,-.014,z+.001),.0132*k),((.0330+s*.5,.004,z),.0134*k),((.0150,.0125,z-.001),.0116*k),((.0010,.0130,z-.001),.0114*k),((-.0140,.0050,z-.002),.0098*k)] for z,k,s in((.036,1.,-.001),(.012,1.03,.001),(-.012,1.,0),(-.034,.88,-.003))]
        thumb=curve([((.0660,-.108,.010),.0220),((.0450,-.086,.026),.0200),((.0260,-.064,.036),.0158),((.0130,-.046,.039),.0138),((.0020,-.030,.036),.0136),((-.0080,-.017,.030),.0110)])
        web=(((.0350,-.066,.034),.0130),((.0440,-.044,.038),.0125))
    chains=[curve(f) for f in fingers]; W=V3(wrist); out_=V3((0,0,.006)) if POSE=='press' else V3((.006,0,.002))
    palm=[]
    for f,o in zip(fingers,(.016,.006,-.004,-.013)):
        m=V3(f[0][0]); side=V3((-o,0,0)) if POSE=='press' else V3((0,.004,o))
        palm.append(curve([(tuple(W+side),.0225),(tuple((W+m)/2+out_),.0188),(tuple(m),f[0][1])]))
    balls=sum(chains,[])+thumb+sum(palm,[])
    for a,b in zip(palm,palm[1:]): balls+=patch(a,b)
    balls+=patch(thumb[:len(thumb)*52//100],palm[0])+patch(curve(list(web)),palm[0][len(palm[0])//2:])
elbow=V3(elbow); arm=V3(wrist); d=(elbow-arm).normalized()
balls+=curve([(tuple(arm-d*.012),.0235),(wrist,.0250),(tuple(arm+d*.04),.0268),(tuple(arm+d*.075),.0295)])
glove=skin([np.array(x) for x in balls])
gm,n,l,b=new('nitrile'); co=pos(n); b.inputs['Base Color'].default_value=(*hx('1A1A20'),1); b.inputs['Roughness'].default_value=.44 if POSE=='can' else .56; b.inputs['Specular IOR Level'].default_value=.55
bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.35 if POSE=='can' else .2; bp.inputs['Distance'].default_value=.0010
l.new(noise(n,l,co,60,3,.5,(1,1,2.2)),bp.inputs['Height']); l.new(bp.outputs[0],b.inputs['Normal']); glove.data.materials.clear(); glove.data.materials.append(gm)
tx=bpy.data.textures.new('wrinkle','CLOUDS'); tx.noise_scale=.020; dm=glove.modifiers.new('wrinkle','DISPLACE'); dm.texture=tx; dm.strength=.0016; dm.mid_level=.5; dm.texture_coords='GLOBAL'
def ring_at(p,axis,r,w,m):
    bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=w,major_segments=48,minor_segments=10,location=p); o=bpy.context.object
    o.rotation_euler=axis.to_track_quat('Z','Y').to_euler(); o.data.materials.append(m); o.data.shade_smooth(); return o
ring_at(arm+d*.074,d,.0288,.0022,gm)

# ----- hoodie sleeve -----
# Pulling the shutter shows the whole arm, so that sleeve reaches past the shoulder
LONG=dict(can=.34,bottle=.52,press=.52,grab=1.15)[POSE]; FOLDS=max(1,LONG/.52)
rows,cols=int(46*FOLDS),72; q=d.to_track_quat('Z','Y'); verts=[]
for i in range(rows):
    t=i/(rows-1); s=.050+t*LONG; t*=FOLDS
    for j in range(cols):
        a=j/cols*2*math.pi; cuff=max(0,1-abs(t-.045)/.05)
        r=.0365+.020*min(t,1.4)+(.0045 if t<.09 else .0045+.010*min(1,(t-.09)/.08))
        fold=.0045*math.sin(t*46+2.1*math.sin(a+.6)+1.2*math.sin(2*a))*min(1,max(0,(t-.10)/.08))*(1-.5*min(t,1))
        rib=.0011*math.sin(a*30) if t<.095 else 0
        if i==0: r-=.006
        verts.append(arm+d*s+q@V3(((r+fold+rib)*math.cos(a),(r+fold+rib)*math.sin(a),0)))
faces=[(i*cols+j,i*cols+(j+1)%cols,(i+1)*cols+(j+1)%cols,(i+1)*cols+j) for i in range(rows-1) for j in range(cols)]
me=bpy.data.meshes.new('sleeve'); me.from_pydata(verts,[],faces); me.materials.append(fabric('3A3744')); me.shade_smooth(); sleeve=bpy.data.objects.new('sleeve',me); sc.collection.objects.link(sleeve)

# ----- can -----
if POSE=='can':
    can((0,0,0),V,seg=72); tip=paint(Y,.18,.4)
    lathe([(.0060,.1705),(.0086,.1712),(.0086,.1825),(.0076,.1868),(.0040,.1885),(.0001,.1880)],(0,0,0),tip); cyl((0,.0080,.1785),.0026,.004,ink,(R,0,0),0,20)

# ----- light: cool key from above, violet from the left, warm rim from the right -----
off=V3((0,0,0)) if ROUND else V3((.04,-.13,-.10)); gain=1 if POSE=='can' else .62
for loc,color,energy,size,target in(((.05,-.25,.85),'E8EFFF',9,.45,(0,0,.1)),((-.55,-.10,.30),'8F6BFF',3.2,.30,(0,0,.1)),((.55,.25,.35),'FFE2B8',1.3,.5,(.05,-.05,.08)),((-.10,-.65,.10),'BFD4FF',1.6,.40,(.03,0,.1))):
    light('AREA',tuple(V3(loc)+off),color,energy*gain,size,tuple(V3(target)+off))
sc.world.node_tree.nodes['Background'].inputs[1].default_value=.55

def render(path):
    cd=bpy.data.cameras.new('eye'); c=bpy.data.objects.new('eye',cd); sc.collection.objects.link(c); sc.camera=c; cd.shift_x=0; cd.sensor_fit='VERTICAL'; cd.angle=math.radians(54); cd.clip_start=.01
    c.location,c.rotation_euler=((-.05,-.36,.20),(R,0,0)) if ROUND else ((-.10,-.47,.30),(math.radians(58),0,math.radians(-10))); sc.cycles.samples=64; sc.render.resolution_x,sc.render.resolution_y=1200,620; sc.render.resolution_percentage=100; sc.render.filepath=path; bpy.ops.render.render(write_still=True)

if MODE=='preview': render(OUT+f'hand-{POSE}.png')
elif MODE=='export':
    # Tone mapping shared with the room, so both match on the web.
    text=open(HERE+'/bake_room_v02.py').read(); EXPOSURE=.72; exec(text[text.index('def neutral'):text.index('def export')],globals())
    obs=[o for o in bpy.data.objects if o.type in('MESH','CURVE')]; bpy.ops.object.select_all(action='DESELECT')
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active=glove; bpy.ops.object.convert(target='MESH')
    bpy.ops.object.select_all(action='DESELECT'); glove.select_set(True); bpy.context.view_layer.objects.active=glove
    dc=glove.modifiers.new('light','DECIMATE'); dc.ratio=min(1,(13000 if POSE=='can' else 17000)/len(glove.data.polygons)/2); bpy.ops.object.modifier_apply(modifier='light')
    for o in obs: o.select_set(True)
    bpy.ops.object.join(); o=bpy.context.object; o.name=o.data.name='hand'; me=o.data; bpy.ops.object.transform_apply()
    for u in list(me.uv_layers): me.uv_layers.remove(u)
    me.uv_layers.new(name='Bake'); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(66),island_margin=.003); bpy.ops.object.mode_set(mode='OBJECT')
    im=bpy.data.images.new('bake',SIZE,SIZE,float_buffer=True); im.colorspace_settings.name='Non-Color'
    for m in me.materials: q=m.node_tree.nodes.new('ShaderNodeTexImage'); q.image=im; m.node_tree.nodes.active=q
    sc.cycles.samples=160 if POSE=='can' else 110; sc.render.bake.margin=6; sc.render.bake.view_from='ABOVE_SURFACE'; bpy.ops.object.bake(type='COMBINED')
    a=np.empty(SIZE*SIZE*4,np.float32); im.pixels.foreach_get(a); a=a.reshape(SIZE,SIZE,4)
    px_=np.ones((SIZE,SIZE,4),np.float32); px_[...,:3]=srgb(neutral(a[...,:3])); tex=bpy.data.images.new('hand',SIZE,SIZE); tex.pixels.foreach_set(px_.ravel()); tex.filepath_raw=OUT+MODEL+'-atlas.png'; tex.file_format='PNG'; tex.save(); tex=bpy.data.images.load(OUT+MODEL+'-atlas.png')
    m,n,l,b=new('hand-baked'); q=n.new('ShaderNodeTexImage'); q.image=tex; l.new(q.outputs[0],b.inputs['Base Color']); me.materials.clear(); me.materials.append(m); me.polygons.foreach_set('material_index',[0]*len(me.polygons))
    for x in list(bpy.data.objects):
        if x!=o: bpy.data.objects.remove(x)
    bpy.ops.export_scene.gltf(filepath=PUB+MODEL+'.glb',export_format='GLB',export_image_format='WEBP',export_image_quality=84,export_normals=False,export_draco_mesh_compression_enable=True,export_yup=True)
    print('EXPORTED',len(me.polygons),round(os.path.getsize(PUB+MODEL+'.glb')/1e6,2),'MB')
