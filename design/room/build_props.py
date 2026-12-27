"""Props added after the room was baked: bar table with the lava lamp, and the shutter's handle.

Run with Blender headless; ROOM_OUT is a working folder outside the repo:
  preview  renders the corner to ROOM_OUT/props.png
  export   bakes the light of the room on them and writes public/models/psy-props.glb

The room is rebuilt only to light the props, so its own atlases stay untouched. Their shadows on
the floor and the wall are exported as two planes to multiply over the baked room.
The bottle, the lava and its glass are made on the web (src/lib/room/Bar.ts) because they move.
"""
import bpy, math, os, sys
import numpy as np
from mathutils import Vector
HERE=os.path.dirname(os.path.abspath(__file__)); OUT_=os.environ['ROOM_OUT']+'/'; PUB=os.path.normpath(HERE+'/../../public/models')+'/'
MODE=sys.argv[sys.argv.index('--')+1]
g_=dict(__name__='room',__file__=HERE+'/build_room_v02.py'); exec(compile(open(HERE+'/build_room_v02.py').read(),'room','exec'),g_); globals().update({k:v for k,v in g_.items() if not k.startswith('__')})
V3=Vector; old=snap()

# ----- bar table against the west wall; Three.js (x, z) is Blender (x, -y) -----
BX,BY,TOP=-4.25,-2.42,.88; LAMP=(-4.29,-2.68)
frame=steel('4A4E5A',.42); plate=steel('8A909C',.34,lo=.8)
box((BX,BY,TOP-.0125),(.44,.86,.025),plate,.006)
box((BX+.212,BY,TOP-.045),(.014,.86,.05),plate,.004)
for x in(-.19,.19):
    for y in(-.39,.39): box((BX+x,BY+y,(TOP-.025)/2),(.035,.035,TOP-.025),frame,.005); cyl((BX+x,BY+y,.008),.026,.016,ink,None,.003,24)
    box((BX+x,BY,TOP-.055),(.025,.76,.05),frame,.004); box((BX+x,BY,.20),(.025,.76,.03),frame,.004)
box((BX,BY,.222),(.40,.80,.014),frame,.004)
for y in(-.39,.39): box((BX,BY+y,.20),(.36,.025,.03),frame,.004); box((BX,BY+y,TOP-.055),(.36,.025,.05),frame,.004)
# Lava lamp: spun metal base and cap
lx,ly=LAMP; spun=steel('8A909C',.2)
lathe([(.0001,0),(.056,0),(.058,.003),(.057,.008),(.050,.030),(.040,.062),(.0335,.092),(.0335,.098),(.0385,.112),(.0400,.120),(.0385,.121),(.0360,.116),(.0001,.112)],(lx,ly,TOP),spun)
lathe([(.0275,.318),(.0290,.318),(.0290,.324),(.0250,.352),(.0215,.372),(.0200,.375),(.0001,.376)],(lx,ly,TOP),spun)
tube([(lx-.05,ly,TOP+.006),(lx-.14,ly-.02,TOP+.004),(-4.485,ly-.05,TOP-.02),(-4.487,ly-.06,.55),(-4.485,ly-.05,.33)],matte('101014',.45),.0032)
box((-4.492,ly-.05,.32),(.016,.075,.115),matte('17171C',.4),.004); box((-4.478,ly-.05,.33),(.022,.030,.030),ink,.004)
for o in snap()-old: o['atlas']='bar'
# Handle on the ninth slat of the shutter
now=snap()
tube([(-.17,-4.434,.91),(-.17,-4.400,.91),(-.155,-4.386,.91),(.155,-4.386,.91),(.17,-4.400,.91),(.17,-4.434,.91)],steel('8A909C',.2),.0105,False)
for x in(-.17,.17): cyl((x,-4.431,.91),.024,.008,frame,(R,0,0),.002,28)
for o in snap()-now: o['atlas']='handle'
# Stands in for the lit globe while baking
now=snap(); globe=lathe([(.0385,.120),(.0445,.150),(.0430,.200),(.0350,.260),(.0275,.318)],(lx,ly,TOP),glow('A45BFF',9)); globe['atlas']='proxy'
bpy.context.view_layer.update()

if MODE=='preview':
    cd=bpy.data.cameras.new('eye'); c=bpy.data.objects.new('eye',cd); sc.collection.objects.link(c); sc.camera=c; cd.sensor_fit='VERTICAL'; cd.angle=math.radians(54); cd.clip_start=.05
    c.location=(-2.55,-1.9,1.55); c.rotation_euler=(V3((BX,BY,.8))-c.location).to_track_quat('-Z','Y').to_euler()
    sc.cycles.samples=48; sc.render.resolution_x,sc.render.resolution_y=1100,800; sc.render.filepath=OUT_+'props.png'; bpy.ops.render.render(write_still=True); sys.exit()

text=open(HERE+'/bake_room_v02.py').read(); EXPOSURE=.72; exec(text[text.index('def neutral'):text.index('def export')],globals())
def select(objects):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objects: o.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
def bake(objects,size,kind,margin=4):
    im=bpy.data.images.new('bake',size,size,float_buffer=True); im.colorspace_settings.name='Non-Color'
    for o in objects:
        for m in o.data.materials: n=m.node_tree.nodes; q=n.get('BAKE') or n.new('ShaderNodeTexImage'); q.name='BAKE'; q.image=im; n.active=q
    select(objects); sc.render.bake.margin=margin; b=sc.render.bake; b.use_pass_direct=b.use_pass_indirect=True; b.use_pass_color=kind=='COMBINED'
    bpy.ops.object.bake(type=kind); a=np.empty(size*size*4,np.float32); im.pixels.foreach_get(a); return a.reshape(size,size,4)[...,:3]
def baked(name,rgb):
    n=len(rgb); px_=np.ones((n,n,4),np.float32); px_[...,:3]=srgb(rgb); im=bpy.data.images.new(name,n,n); im.pixels.foreach_set(px_.ravel()); im.filepath_raw=OUT_+f'props-{name}.png'; im.file_format='PNG'; im.save()
    m,n,l,b=new(name); q=n.new('ShaderNodeTexImage'); q.image=bpy.data.images.load(OUT_+f'props-{name}.png'); l.new(q.outputs[0],b.inputs['Base Color']); return m
def dress(o,m): o.data.materials.clear(); o.data.materials.append(m); o.data.polygons.foreach_set('material_index',[0]*len(o.data.polygons))

parts={}
for name in('bar','handle'):
    obs=[o for o in bpy.data.objects if o.get('atlas')==name]; select(obs); bpy.ops.object.convert(target='MESH')
    if len(obs)>1: bpy.ops.object.join()
    o=bpy.context.object; bpy.ops.object.transform_apply(); o.name=o.data.name=name; parts[name]=o
    for u in list(o.data.uv_layers): o.data.uv_layers.remove(u)
    o.data.uv_layers.new(name='Bake')
both=list(parts.values()); select(both); bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.select_all(action='SELECT'); bpy.ops.uv.smart_project(angle_limit=math.radians(60),island_margin=.003); bpy.ops.object.mode_set(mode='OBJECT')
sc.cycles.samples=int(os.environ.get('SPP','128')); sc.cycles.use_denoising=True
light_=bake(both,1024,'COMBINED')
# Shadows: how much light the bar takes from the floor and the wall behind it
white,n,l,b=new('catcher'); b.inputs['Base Color'].default_value=(.8,.8,.8,1); b.inputs['Roughness'].default_value=1; catch={}
globe.hide_render=True
for name,loc,rot,size in(('shadow-floor',(-3.95,BY,.003),(0,0,0),(1.1,1.9)),('shadow-wall',(-4.488,BY,.80),(0,R,0),(1.6,1.9))):
    bpy.ops.mesh.primitive_plane_add(size=1,location=loc,rotation=rot); o=bpy.context.object; o.scale=(*size,1); bpy.ops.object.transform_apply(); o.name=o.data.name=name; o.data.materials.append(white.copy()); catch[name]=o
for name,o in catch.items():
    for c in catch.values(): c.hide_render=c!=o
    a=bake([o],256,'DIFFUSE'); parts['bar'].hide_render=True; b_=bake([o],256,'DIFFUSE'); parts['bar'].hide_render=False
    k=np.clip(a.mean(2)/np.maximum(b_.mean(2),1e-5),0,1); s=np.linspace(0,1,256); edge=np.minimum(1,np.minimum(s,1-s)/.16); edge=edge*edge*(3-2*edge); w=edge[:,None]*edge[None,:]
    if name=='shadow-floor': w=edge[:,None]*np.minimum(1,(1-s)/.16)[None,:]  # the wall side needs no fade
    k=1-(1-k)*w; print(name,'darkest',round(float(k.min()),3)); catch[name]['ratio']=1; dress(o,baked(name,np.repeat(k[...,None],3,2)))
m=baked('props',neutral(light_)); keep=[*both,*catch.values()]
for o in both: dress(o,m)
for o in list(bpy.data.objects):
    if o not in keep: bpy.data.objects.remove(o)
for o in keep: o.hide_render=False
bpy.ops.export_scene.gltf(filepath=PUB+'psy-props.glb',export_format='GLB',export_image_format='WEBP',export_image_quality=84,export_normals=False,export_draco_mesh_compression_enable=True,export_draco_position_quantization=14,export_yup=True)
print('EXPORTED',[len(o.data.polygons) for o in keep],round(os.path.getsize(PUB+'psy-props.glb')/1e6,2),'MB')
