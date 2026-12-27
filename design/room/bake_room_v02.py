"""Bake and export pipeline for the Psy Labs room v02.

Run with Blender headless; ROOM_OUT is a working folder outside the repo:
  prepare  builds the scene, joins it per atlas, unwraps it and saves prepared.blend
  bake     bakes the atlases named in ATLAS (comma separated) to ROOM_OUT/<atlas>.npy
  export   tone-maps the bakes and writes public/models/psy-room-v02*.glb and .json
"""
import bpy, bmesh, json, math, os, sys, time
import numpy as np
from mathutils import Matrix, Vector
HERE=os.path.dirname(os.path.abspath(__file__)); OUT=os.environ['ROOM_OUT']+'/'; PUB=os.path.normpath(HERE+'/../../public/models')+'/'
MODE=sys.argv[sys.argv.index('--')+1]
SIZES=dict(floor=2048,walls=4096,fixtures=2048,north=2048,mac=2048,rack=2048,music=2048,shutter=1024,lockers=2048,inside=2048,clothes=2048,cans=1024)
OPEN={'inside','clothes'}; ANGLE=(0,-1.92,1.92); EXPOSURE=float(os.environ.get('EXPO','.72'))

def activate(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]

def split(o,test,name):
    """Move the faces that pass the test to a new object that shares transform and parent."""
    n=o.copy(); n.data=o.data.copy(); bpy.context.scene.collection.objects.link(n); n.name=name
    for ob,keep in((o,False),(n,True)):
        bm=bmesh.new(); bm.from_mesh(ob.data); bm.normal_update()
        bmesh.ops.delete(bm,geom=[f for f in bm.faces if test(f)!=keep],context='FACES'); bm.to_mesh(ob.data); bm.free()
    return n

def join(objects,name,frame=None):
    """Join into one mesh expressed in the given parent's space, or in world space."""
    inv=frame.matrix_world.inverted() if frame else Matrix(); mats=[o.matrix_world.copy() for o in objects]
    for o,m in zip(objects,mats):
        if o.data.users>1: o.data=o.data.copy()
        flip=(inv@m).to_3x3().determinant()<0
        o.data.transform(inv@m)
        if flip: o.data.flip_normals()
        o.parent=None; o.matrix_world=Matrix()
    activate(objects)
    if len(objects)>1: bpy.ops.object.join()
    o=bpy.context.view_layer.objects.active; o.name=o.data.name=name
    if frame: o.parent=frame; o.matrix_parent_inverse=Matrix(); o.matrix_basis=Matrix()
    return o

def prepare():
    exec(compile(open(HERE+'/build_room_v02.py').read(),HERE+'/build_room_v02.py','exec'),{'__name__':'room','__file__':HERE+'/build_room_v02.py'})
    sc=bpy.context.scene; bpy.context.view_layer.update()
    geo=[o for o in bpy.data.objects if o.type in('MESH','CURVE')]
    activate(geo); bpy.ops.object.convert(target='MESH'); bpy.context.view_layer.update()
    doors=[bpy.data.objects[f'door-{i}'] for i in range(3)]; lk=doors[0].parent; groups={}
    parts={i:[o for o in bpy.data.objects if o.type=='MESH' and o.parent==d] for i,d in enumerate(doors)}; used={o for v in parts.values() for o in v}
    for i,v in parts.items():
        o=join(v,f'door-{i}-front',doors[i]); groups.setdefault('lockers',[]).append(o)
        back=split(o,lambda f:f.normal.y>.5 and f.calc_center_median().y>-.012,f'door-{i}-back')
        if i: groups.setdefault('inside',[]).append(back)
        else: bpy.data.objects.remove(back)
    rec=[o for o in bpy.data.objects if o.type=='MESH' and o.get('part')=='record']
    c=sum((rec[0].matrix_world@Vector(b) for b in rec[0].bound_box),Vector())/8; hub=bpy.data.objects.new('record',None); sc.collection.objects.link(hub); hub.location=c; bpy.context.view_layer.update()
    groups['music']=[join(rec,'record-disc',hub)]
    for o in [o for o in bpy.data.objects if o.type=='MESH' and o.get('atlas')=='eq']:
        # Scale from the bottom edge
        m=o.matrix_world.copy(); o.data=o.data.copy(); o.data.transform(m); z=min(v.co.z for v in o.data.vertices); x=sum((v.co for v in o.data.vertices),Vector())/len(o.data.vertices)
        o.parent=None; o.data.transform(Matrix.Translation((-x.x,-x.y,-z))); o.matrix_world=Matrix.Translation((x.x,x.y,z))
    scr=bpy.data.objects['screen']; scr=join([scr],'screen'); vs=[v.co.copy() for v in scr.data.vertices]
    lo=Vector([min(v[i] for v in vs) for i in range(3)]); hi=Vector([max(v[i] for v in vs) for i in range(3)])
    uv=scr.data.uv_layers.new(name='Bake')
    for lp in scr.data.loops: q=vs[lp.vertex_index]; uv.data[lp.index].uv=((q.x-lo.x)/(hi.x-lo.x),(q.z-lo.z)/(hi.z-lo.z))
    n=sum((p.normal*p.area for p in scr.data.polygons),Vector()).normalized(); print('SCREEN',lo[:],hi[:],n[:],[round(v.y,4) for v in vs][:60])
    rest={}
    for o in bpy.data.objects:
        if o.type=='MESH' and o.get('atlas') not in(None,'eq','screen') and o not in used and not o.name.startswith(('door-','record')): rest.setdefault(o['atlas'],[]).append(o)
    for name,v in rest.items():
        o=join(v,name)
        if name in('floor','walls','fixtures','shutter'):
            bm=bmesh.new(); bm.from_mesh(o.data); bm.normal_update(); L=4.497
            def hidden(f):
                p=f.calc_center_median(); n=f.normal
                if name=='floor': return n.z<.5
                if name=='walls':
                    if abs(p.x)>4.65 or abs(p.y)>4.65 or p.z<.001 or p.z>3.499: return True
                    return False
                return p.z>3.501 or n.z>.9 and p.z>3.45 or (name=='shutter' and p.y<-4.499)
            bmesh.ops.delete(bm,geom=[f for f in bm.faces if hidden(f)],context='FACES'); bm.to_mesh(o.data); bm.free()
        if name=='lockers':
            inv=lk.matrix_world.inverted(); w=.70*1.5+.012; ud=.56
            def outer(f):
                p=inv@f.calc_center_median(); n=inv.to_3x3()@f.normal
                return p.z<.09 or p.z>.09+1.977 or abs(p.x)>w-.004 or (n.y<-.5 and p.y<-ud+.004)
            ins=split(o,lambda f:not outer(f),'inside'); bm=bmesh.new(); bm.from_mesh(ins.data)
            bmesh.ops.delete(bm,geom=[f for f in bm.faces if (inv@f.calc_center_median()).x<-.355],context='FACES'); bm.to_mesh(ins.data); bm.free(); groups['inside'].append(ins)
        groups.setdefault(name,[]).append(o)
    total=0
    for name,v in groups.items():
        for o in v:
            o['atlas']=name; me=o.data
            if me.uv_layers: me.uv_layers[0].active_render=True
            else: me.uv_layers.new(name='UVMap').active_render=True
            b=me.uv_layers.new(name='Bake'); me.uv_layers.active=b; q=sum(len(p.vertices)-2 for p in me.polygons); total+=q; print('TRIS',name,o.name,q)
        activate(v); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT')
        if name=='floor': 
            bpy.ops.object.mode_set(mode='OBJECT')
            for o in v:
                for lp in o.data.loops: p=o.data.vertices[lp.vertex_index].co; o.data.uv_layers['Bake'].data[lp.index].uv=((p.x+4.7)/9.4,(p.y+4.7)/9.4)
            continue
        bpy.ops.uv.smart_project(angle_limit=math.radians(60),island_margin=0,area_weight=0,correct_aspect=True,scale_to_bounds=False)
        bpy.ops.uv.select_all(action='SELECT'); bpy.ops.uv.average_islands_scale()
        bpy.ops.uv.pack_islands(rotate=True,margin_method='FRACTION',margin=1.6/SIZES[name]*1.5,shape_method='AABB')
        bpy.ops.object.mode_set(mode='OBJECT')
    print('TOTAL',total); bpy.ops.wm.save_as_mainfile(filepath=OUT+'prepared.blend',compress=True)

def bake():
    bpy.ops.wm.open_mainfile(filepath=OUT+'prepared.blend'); sc=bpy.context.scene
    import addon_utils; addon_utils.enable('cycles'); p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='METAL'; p.get_devices()
    for d in p.devices: d.use=True
    sc.cycles.device='GPU'; sc.cycles.samples=int(os.environ.get('SPP','96')); sc.cycles.use_denoising=True; sc.cycles.use_adaptive_sampling=True; sc.cycles.adaptive_threshold=.03; sc.cycles.sample_clamp_indirect=4
    k=float(os.environ.get('SCALE','1'))
    for name in os.environ['ATLAS'].split(','):
        t0=time.time(); obs=[o for o in bpy.data.objects if o.type=='MESH' and o.get('atlas')==name]; n=int(SIZES[name]*k)
        im=bpy.data.images.new('bake-'+name,n,n,alpha=True,float_buffer=True); im.colorspace_settings.name='Non-Color'; im.generated_color=(0,0,0,0)
        for i in range(3):
            bpy.data.objects[f'door-{i}'].rotation_euler=(0,0,ANGLE[i] if name in OPEN else 0)
        for i,l in enumerate(sorted((o for o in bpy.data.objects if o.type=='LIGHT' and o.parent and o.parent==bpy.data.objects['door-0'].parent),key=lambda o:o.location.x)): l.data.energy=9 if name in OPEN and i else 0
        for m in bpy.data.materials:
            if not m.use_nodes: continue
            nt=m.node_tree; q=nt.nodes.get('BAKE') or nt.nodes.new('ShaderNodeTexImage'); q.name='BAKE'; q.image=im; nt.nodes.active=q
            for x in nt.nodes: x.select=x==q
        for o in obs:
            o.data.uv_layers.active=o.data.uv_layers['Bake']
        activate(obs); sc.render.bake.margin=max(2,int(4*k)); sc.render.bake.margin_type='EXTEND'; sc.render.bake.use_clear=True
        if name=='floor': sc.render.bake.use_pass_direct=sc.render.bake.use_pass_indirect=sc.render.bake.use_pass_color=True; bpy.ops.object.bake(type='DIFFUSE')
        else: bpy.ops.object.bake(type='COMBINED')
        a=np.empty(n*n*4,np.float32); im.pixels.foreach_get(a); a=a.reshape(n,n,4); np.save(OUT+name+'.npy',a[...,:4].astype(np.float16)); print('BAKED',name,n,round(time.time()-t0,1),'s mean',a[...,:3].mean(),flush=True); bpy.data.images.remove(im)

def neutral(c):
    """Khronos PBR Neutral, so the web matches the approved Blender renders."""
    c=np.maximum(c,0)*2**EXPOSURE; s,d=.8-.04,.15; x=c.min(-1,keepdims=True); off=np.where(x<.08,x-6.25*x*x,.04); c=c-off; peak=c.max(-1,keepdims=True)
    q=1-s; np_=1-q*q/(peak+q-s); r=c*np_/np.maximum(peak,1e-6); g=1-1/(d*(peak-np_)+1); return np.where(peak<s,c,r*(1-g)+np_*g)
def srgb(c): c=np.clip(c,0,1); return np.where(c<=.0031308,c*12.92,1.055*c**(1/2.4)-.055)

def export(lite):
    """Unlit GLB: one material per atlas, Draco geometry and WebP textures."""
    bpy.ops.wm.open_mainfile(filepath=OUT+'prepared.blend'); sc=bpy.context.scene
    import addon_utils; addon_utils.enable('io_scene_gltf2')
    def material(name): m=bpy.data.materials.new(name); m.use_nodes=True; return m,m.node_tree.nodes['Principled BSDF']
    mats={}
    for name in SIZES:
        a=np.load(OUT+name+'.npy').astype(np.float32); k=2 if lite else 1; n=a.shape[0]//k
        c=neutral(a[...,:3])
        if name=='clothes': c=c*np.minimum(1,.66/np.maximum(c@np.array([.2126,.7152,.0722],np.float32),1e-4))[...,None]  # white ink below the web bloom threshold, same hue
        if k==2: c=c.reshape(n,2,n,2,3).mean((1,3))
        im=bpy.data.images.new(name,n,n); px=np.ones((n,n,4),np.float32); px[...,:3]=srgb(c); im.pixels.foreach_set(px.ravel()); im.filepath_raw=OUT+f'{name}-{n}.png'; im.file_format='PNG'; im.save()
        im=bpy.data.images.load(OUT+f'{name}-{n}.png'); m,b=material(name); q=m.node_tree.nodes.new('ShaderNodeTexImage'); q.image=im; m.node_tree.links.new(q.outputs[0],b.inputs['Base Color']); mats[name]=m
    keep=set()
    for o in [o for o in bpy.data.objects if o.type=='MESH']:
        name=o.get('atlas')
        if name=='eq':
            e=next(n for n in o.data.materials[0].node_tree.nodes if n.type=='BSDF_PRINCIPLED'); col=np.array(e.inputs['Emission Color'].default_value[:3])*e.inputs['Emission Strength'].default_value*.6
            key='glow-'+o.data.materials[0].name
            if key not in mats: m,b=material(key); b.inputs['Base Color'].default_value=(*neutral(col[None])[0],1); mats[key]=m
            m=mats[key]
        elif name=='screen': m=mats.setdefault('screen',material('screen')[0])
        elif name in SIZES: m=mats[name]
        else: continue
        for l in [l.name for l in o.data.uv_layers if l.name!='Bake']: o.data.uv_layers.remove(o.data.uv_layers[l])
        o.data.materials.clear(); o.data.materials.append(m); o.data.polygons.foreach_set('material_index',[0]*len(o.data.polygons)); keep.add(o)
        while o.parent: keep.add(o.parent); o=o.parent
    for i in range(3): bpy.data.objects[f'door-{i}'].rotation_euler=(0,0,0)
    for o in list(bpy.data.objects):
        if o not in keep: bpy.data.objects.remove(o)
    file=PUB+('psy-room-v02-lite.glb' if lite else 'psy-room-v02.glb')
    bpy.ops.export_scene.gltf(filepath=file,export_format='GLB',export_image_format='WEBP',export_image_quality=80 if lite else 84,export_normals=False,export_draco_mesh_compression_enable=True,export_draco_mesh_compression_level=7,export_draco_position_quantization=14,export_draco_texcoord_quantization=14,export_animations=False,export_cameras=False,export_lights=False)
    print('EXPORTED',file,round(os.path.getsize(file)/1e6,2),'MB')

def manifest():
    bpy.ops.wm.open_mainfile(filepath=OUT+'prepared.blend'); s=bpy.data.objects['screen']; vs=[v.co for v in s.data.vertices]
    lo=[min(v[i] for v in vs) for i in range(3)]; hi=[max(v[i] for v in vs) for i in range(3)]; n=sum((p.normal*p.area for p in s.data.polygons),Vector()).normalized()
    c=lambda name,x0,x1,z0,z1:dict(name=name,minX=x0,maxX=x1,minZ=z0,maxZ=z1)
    i=lambda id,label,pos,size,**k:dict(id=id,label=label,position=pos,size=size,**k)
    locker=lambda n,z,label,**k:i(f'locker-{n}',label,[4.16,1.08,z],[.62,2.0,.70],**k); grip=lambda f:[f*.601,1.02,.060]  # In the space of its door
    data=dict(version=2,reach=3.8,bounds=c('room',-4.2,4.2,-4.2,4.15),spawn=[0,1.64,3.4],
        colliders=[c('desk',-.95,.95,-4.5,-3.52),c('stool',.42,.82,-3.18,-2.78),c('rack',-4.5,-3.2,-4.5,-3.42),c('sound',-4.5,-3.6,-1.95,-.15),c('lockers',3.88,4.5,-2.18,-.02),c('pipes',4.0,4.5,-4.5,-4.2),c('cans',3.98,4.5,1.90,2.78),c('bar',-4.5,-4.02,1.98,2.86)],
        screen=dict(position=[round((lo[0]+hi[0])/2,4),round((lo[2]+hi[2])/2,4),round(-(lo[1]+hi[1])/2+.012,4)],width=round(hi[0]-lo[0],4),height=round(hi[2]-lo[2],4),tilt=round(-math.atan2(n.z,-n.y),4)),
        lockers=[dict(id='locker-0',node='door-0',angle=0,handle=grip(1),door=None),dict(id='locker-1',node='door-1',angle=ANGLE[1],handle=grip(1),door=c('door-1',3.2,3.9,-1.70,-1.42)),dict(id='locker-2',node='door-2',angle=ANGLE[2],handle=grip(-1),door=c('door-2',3.2,3.9,-.07,.24))],
        lockerFront=dict(x=2.85,minZ=-2.0,maxZ=.5),
        interactions=[i('computer','Turn on',[-.02,1.22,-4.0],[.9,1.0,.9],touch=[.10,.828,-3.72],tilt=.42),i('music','Turn on',[-4.02,.9,-1.05],[.86,1.75,1.85],touch=[-3.725,1.24,-1.25],tilt=.10,openLabel='Turn off'),
            locker(0,-1.812,'Locked'),locker(1,-1.10,'Open locker',openLabel='Close locker'),locker(2,-.388,'Open locker',openLabel='Close locker'),i('gate','Open',[0,1.32,4.47],[2.95,2.64,.24],openLabel='Close'),i('cans','Paint',[4.25,1.1,2.3],[.5,2.2,1.3],openLabel='Clean the wall'),
            i('bottle','Drink',[-4.25,1.0,2.42],[.5,1.1,.95],openLabel='Empty'),i('rack','Overclock',[-3.72,1.1,-4.0],[1.0,2.2,.86],openLabel='Cool down')])
    json.dump(data,open(PUB+'psy-room-v02.json','w'),indent=2); print(data['screen'])

if MODE=='prepare': prepare()
elif MODE=='bake': bake()
elif MODE=='export': export('lite' in sys.argv); manifest()
