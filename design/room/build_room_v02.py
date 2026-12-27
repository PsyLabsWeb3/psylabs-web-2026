"""Psy Labs room v02: scene description. Loaded by bake_room_v02.py; run alone for review renders.

Blender units are meters. Blender (x, y, z) maps to Three.js (x, z, -y).
"""
import bpy, math, os, random, bmesh
import numpy as np
from mathutils import Matrix, Vector
HERE=os.path.dirname(os.path.abspath(__file__)); BB=HERE+'/assets/'; OUT=os.environ['ROOM_OUT']+'/'; NAME=os.environ.get('NAME','v02')
random.seed(7); R=math.pi/2
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene
import addon_utils; addon_utils.enable('cycles'); addon_utils.enable('io_curve_svg'); addon_utils.enable('io_scene_gltf2')
sc.render.engine='CYCLES'
try:
    p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='METAL'; p.get_devices()
    for d in p.devices: d.use=True
    sc.cycles.device='GPU'
except Exception as e: print('GPU off',e)
sc.cycles.samples=int(os.environ.get('SPP','110')); sc.cycles.use_denoising=True; sc.cycles.transparent_max_bounces=24; sc.cycles.max_bounces=6
sc.render.resolution_x=1600; sc.render.resolution_y=1000; sc.render.resolution_percentage=int(os.environ.get('PCT','100')); sc.render.use_persistent_data=True
sc.view_settings.view_transform='Khronos PBR Neutral'; sc.view_settings.exposure=float(os.environ.get('EXPO','0.62'))
lin=lambda c:c/12.92 if c<=.04045 else ((c+.055)/1.055)**2.4
hx=lambda h:tuple(lin(int(h[i:i+2],16)/255) for i in(0,2,4))
Y,V,B='FDE53B','843BFD','3BB4FD'; Y5,V4,V5,B3,B4='FFFAD8','CEB1FE','E6D8FF','89D2FE','B1E1FE'; INK='08060C'
w=bpy.data.worlds.new('night'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(*hx('1B1640'),1); w.node_tree.nodes['Background'].inputs[1].default_value=.25
M={}
def new(name):
    m=bpy.data.materials.new(name); m.use_nodes=True; n=m.node_tree.nodes; return m,n,m.node_tree.links,n['Principled BSDF']
def noise(n,l,co,scale,detail=8,rough=.6,stretch=None):
    t=n.new('ShaderNodeTexNoise'); t.inputs['Scale'].default_value=scale; t.inputs['Detail'].default_value=detail; t.inputs['Roughness'].default_value=rough
    if stretch:
        mp=n.new('ShaderNodeMapping'); mp.inputs['Scale'].default_value=stretch; l.new(co,mp.inputs[0]); co=mp.outputs[0]
    l.new(co,t.inputs['Vector']); return t.outputs[0]
def ramp(n,l,src,stops):
    r=n.new('ShaderNodeValToRGB'); e=r.color_ramp.elements
    while len(e)<len(stops): e.new(.5)
    for q,(p,c) in zip(e,stops): q.position=p; q.color=(*c,1) if len(c)==3 else c
    l.new(src,r.inputs[0]); return r.outputs[0]
def pos(n): return n.new('ShaderNodeNewGeometry').outputs['Position']
def concrete(name,lo,mid,hi,rough=(.65,.9),bump=.35,streak=.75,crack=False):
    if name in M:return M[name]
    m,n,l,b=new(name); co=pos(n)
    big=ramp(n,l,noise(n,l,co,.9,10,.62),[(.30,hx(lo)),(.52,hx(mid)),(.74,hx(hi))])
    drip=ramp(n,l,noise(n,l,co,2.2,6,.6,(1.6,1.6,.16)),[(.42,(.55,.55,.6)),(.60,(1,1,1))])
    pit=ramp(n,l,noise(n,l,co,26,4,.7),[(.33,(.35,.35,.4)),(.41,(1,1,1))])
    c=big
    for f,x in((streak,drip),(.6,pit)):
        mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=f; l.new(c,mx.inputs[6]); l.new(x,mx.inputs[7]); c=mx.outputs[2]
    if crack:
        ns=n.new('ShaderNodeTexNoise'); ns.inputs['Scale'].default_value=2.2; ns.inputs['Detail'].default_value=9; l.new(co,ns.inputs['Vector']); ad=n.new('ShaderNodeVectorMath'); ad.operation='MULTIPLY_ADD'; l.new(ns.outputs[1],ad.inputs[0]); ad.inputs[1].default_value=(.7,.7,.7); l.new(co,ad.inputs[2])
        vo=n.new('ShaderNodeTexVoronoi'); vo.feature='DISTANCE_TO_EDGE'; vo.inputs['Scale'].default_value=.42; l.new(ad.outputs[0],vo.inputs['Vector']); mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=.55; l.new(c,mx.inputs[6]); l.new(ramp(n,l,vo.outputs[0],[(.0006,(.15,.15,.16)),(.0022,(1,1,1))]),mx.inputs[7]); c=mx.outputs[2]
    l.new(c,b.inputs['Base Color'])
    l.new(ramp(n,l,noise(n,l,co,1.7,8),[(.35,(rough[0],)*3),(.65,(rough[1],)*3)]),b.inputs['Roughness'])
    bp=n.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=bump; bp.inputs['Distance'].default_value=.02; l.new(noise(n,l,co,14,10,.7),bp.inputs['Height']); l.new(bp.outputs[0],b.inputs['Normal'])
    M[name]=m; return m
def steel(h='6E7480',r=.34,key=None,lo=.55):
    h={'4A4E5A':'6A6F7B','6E7480':'9AA0AB','8A909C':'C2C7CF','5C616D':'8D939E','7C828E':'B0B6C0'}.get(h,h)
    k=('steel',h,r,lo)
    if k in M:return M[k]
    m,n,l,b=new('steel '+h); co=pos(n); b.inputs['Metallic'].default_value=.82
    l.new(ramp(n,l,noise(n,l,co,3,8),[(.3,tuple(c*lo for c in hx(h))),(.7,hx(h))]),b.inputs['Base Color'])
    l.new(ramp(n,l,noise(n,l,co,9,8,.6,(1,1,9)),[(.3,(r*.7,)*3),(.7,(min(1,r*1.6),)*3)]),b.inputs['Roughness']); M[k]=m; return m
def paint(h,wear=.36,r=.42):
    """Brand enamel over steel: chips and scratches expose the metal."""
    k=('paint',h,wear)
    if k in M:return M[k]
    m,n,l,b=new('paint '+h); co=pos(n)
    chip=ramp(n,l,noise(n,l,co,7,12,.72),[(wear-.012,(1,1,1)),(wear+.012,(0,0,0))])
    bv=n.new('ShaderNodeBevel'); bv.samples=4; bv.inputs[0].default_value=.012; ge=n.new('ShaderNodeNewGeometry'); dt=n.new('ShaderNodeVectorMath'); dt.operation='DOT_PRODUCT'; l.new(bv.outputs[0],dt.inputs[0]); l.new(ge.outputs['Normal'],dt.inputs[1])
    ed=ramp(n,l,dt.outputs['Value'],[(.86,(1,1,1)),(.985,(0,0,0))]); en=ramp(n,l,noise(n,l,co,16,10,.75),[(.50,(0,0,0)),(.56,(1,1,1))])
    m1=n.new('ShaderNodeMath'); m1.operation='MULTIPLY'; l.new(ed,m1.inputs[0]); l.new(en,m1.inputs[1]); m2=n.new('ShaderNodeMath'); m2.operation='MAXIMUM'; l.new(m1.outputs[0],m2.inputs[0]); l.new(chip,m2.inputs[1]); chip=m2.outputs[0]
    dirt=ramp(n,l,noise(n,l,co,2.4,10,.68),[(.28,tuple(c*.58 for c in hx(h))),(.58,hx(h))])
    fb=n.new('ShaderNodeBump'); fb.inputs['Strength'].default_value=.10; fb.inputs['Distance'].default_value=.004; l.new(noise(n,l,co,120,3),fb.inputs['Height']); l.new(fb.outputs[0],b.inputs['Normal']); b.inputs['Coat Weight'].default_value=.25; b.inputs['Coat Roughness'].default_value=.18
    mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; l.new(chip,mx.inputs[0]); l.new(dirt,mx.inputs[6]); mx.inputs[7].default_value=(*hx('4A4E58'),1)
    l.new(mx.outputs[2],b.inputs['Base Color']); l.new(chip,b.inputs['Metallic']); b.inputs['Roughness'].default_value=r; M[k]=m; return m
def glow(h,k=1.):
    q=('glow',h,k)
    if q in M:return M[q]
    m,n,l,b=new('glow '+h); b.inputs['Base Color'].default_value=(0,0,0,1); b.inputs['Emission Color'].default_value=(*hx(h),1); b.inputs['Emission Strength'].default_value=k; M[q]=m; return m
def matte(h,r=.8):
    q=('matte',h)
    if q in M:return M[q]
    m,n,l,b=new('matte '+h); b.inputs['Base Color'].default_value=(*hx(h),1); b.inputs['Roughness'].default_value=r; b.inputs['Specular IOR Level'].default_value=.2; M[q]=m; return m
ink=matte(INK,.7)
def imgmat(img,wear=0,emit=0,rough=.6):
    m,n,l,b=new('print'); t=n.new('ShaderNodeTexImage'); t.image=bpy.data.images.load(BB+img) if isinstance(img,str) else img
    g=ramp(n,l,noise(n,l,pos(n),3.2,12,.7),[(.30,(.50,.50,.52)),(.64,(.97,.97,.97))]); gx=n.new('ShaderNodeMix'); gx.data_type='RGBA'; gx.blend_type='MULTIPLY'; gx.inputs[0].default_value=0 if emit else .9; l.new(t.outputs[0],gx.inputs[6]); l.new(g,gx.inputs[7]); l.new(gx.outputs[2],b.inputs['Base Color'])
    if wear: q=n.new('ShaderNodeBump'); q.inputs['Strength'].default_value=.3; q.inputs['Distance'].default_value=.02; l.new(noise(n,l,pos(n),14,10,.7),q.inputs['Height']); l.new(q.outputs[0],b.inputs['Normal'])
    b.inputs['Roughness'].default_value=rough; b.inputs['Specular IOR Level'].default_value=.25; a=t.outputs[1]
    if wear:
        k=ramp(n,l,noise(n,l,pos(n),5.5,13,.74),[(wear-.02,(0,0,0)),(wear+.03,(1,1,1))]); mu=n.new('ShaderNodeMath'); mu.operation='MULTIPLY'; l.new(a,mu.inputs[0]); l.new(k,mu.inputs[1]); a=mu.outputs[0]
    l.new(a,b.inputs['Alpha'])
    if emit: l.new(t.outputs[0],b.inputs['Emission Color']); b.inputs['Emission Strength'].default_value=emit
    return m
def finish(o,edge,seg=3):
    o.data.shade_smooth(); o.data.set_sharp_from_angle(angle=.6)
    if edge:
        b=o.modifiers.new('round','BEVEL'); b.width=max(edge*.6,.0025); b.segments=seg; b.limit_method='ANGLE'; b.angle_limit=.6; b.harden_normals=True
    return o
def box(loc,dims,m,edge=.012,rot=None):
    bpy.ops.mesh.primitive_cube_add(size=1,location=loc); o=bpy.context.object; o.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); o.data.materials.append(m)
    if rot:o.rotation_euler=rot
    return finish(o,edge)
def cyl(loc,r,h,m,rot=None,edge=.008,v=56):
    bpy.ops.mesh.primitive_cylinder_add(vertices=v,radius=r,depth=h,location=loc); o=bpy.context.object; o.data.materials.append(m)
    if rot:o.rotation_euler=rot
    return finish(o,edge,2)
def lathe(prof,loc,m,rot=(0,0,0),v=64):
    """Revolve (radius, height) pairs around local Z."""
    vs=[(q*math.cos(t*2*math.pi/v),q*math.sin(t*2*math.pi/v),z) for q,z in prof for t in range(v)]
    fs=[(a*v+t,a*v+(t+1)%v,(a+1)*v+(t+1)%v,(a+1)*v+t) for a in range(len(prof)-1) for t in range(v)]
    me=bpy.data.meshes.new('lathe'); me.from_pydata(vs,[],fs); me.materials.append(m); me.shade_smooth(); me.set_sharp_from_angle(angle=.7)
    o=bpy.data.objects.new('lathe',me); sc.collection.objects.link(o); o.location=loc; o.rotation_euler=rot; return o
def driver(loc,q,cap,rot=(R,0,0)):
    rub=matte('17161C',.45); cone=paint(Y,.27,.5)
    lathe([(q*1.10,-.034),(q*1.10,.012),(q*1.06,.018),(q*.97,.018),(q*.95,.010)],loc,steel('8A909C',.25),rot)
    a=[(q*.95,.010)]+[(q*(.95-.17*k/8),.010+.020*math.sin(math.pi*k/8)*q/.19) for k in range(1,9)]; lathe(a,loc,rub,rot)
    lathe([(q*.78,.010),(q*.60,-.010*q/.19),(q*.42,-.021*q/.19),(q*.33,-.026*q/.19)],loc,cone,rot)
    lathe([(q*.35*math.cos(k*math.pi/16)+1e-5,-.026*q/.19+q*.20*math.sin(k*math.pi/16)) for k in range(9)],loc,paint(cap,.25,.3),rot)
    for k in range(6):
        t=k*math.pi/3+.5; c,z=q*1.03*math.cos(t),q*1.03*math.sin(t); cyl((loc[0]+c,loc[1]-.019,loc[2]+z),.0065,.006,steel(),rot,0,12)
def tube(pts,m,r=.03,auto=True):
    c=bpy.data.curves.new('tube','CURVE'); c.dimensions='3D'; c.bevel_depth=r; c.bevel_resolution=5; c.resolution_u=16
    s=c.splines.new('BEZIER' if auto else 'POLY')
    if auto:
        s.bezier_points.add(len(pts)-1)
        for b,p in zip(s.bezier_points,pts): b.co=p; b.handle_left_type=b.handle_right_type='AUTO'
    else:
        s.points.add(len(pts)-1)
        for b,p in zip(s.points,pts): b.co=(*p,1)
    o=bpy.data.objects.new('tube',c); sc.collection.objects.link(o); c.materials.append(m); return o
def decal(img,loc,wd,rot=(R,0,0),wear=0,emit=0,h=None):
    m=imgmat(img,wear,emit); im=next(n for n in m.node_tree.nodes if n.type=='TEX_IMAGE').image
    bpy.ops.mesh.primitive_plane_add(size=1,location=loc,rotation=rot); o=bpy.context.object; o.scale=(wd,h or wd*im.size[1]/im.size[0],1); o.data.materials.append(m); return o
def cloth(img,loc,wd,seed=0):
    o=decal(img,loc,wd); o.name='cloth'; me=o.data; bm=bmesh.new(); bm.from_mesh(me); bmesh.ops.subdivide_edges(bm,edges=bm.edges,cuts=110,use_grid_fill=True)
    for v in bm.verts:
        x,y=v.co.x,v.co.y; d=.5-y; k=.35+d
        v.co.z=.030*k*math.sin(x*21+seed+1.6*math.sin(y*5))+.016*k*math.sin(x*43+y*7+seed*2)+.05*(1-(2*x)**2)*(.6+.4*d)+.010*math.sin(y*26+x*9+seed)*k
    bm.to_mesh(me); bm.free(); me.shade_smooth(); b=me.materials[0].node_tree.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=.92; b.inputs['Sheen Weight'].default_value=.25; return o
def light(kind,loc,h,e,size=.1,tgt=None,**k):
    d=bpy.data.lights.new(kind,kind); d.energy=e; d.color=hx(h); o=bpy.data.objects.new(kind,d); sc.collection.objects.link(o); o.location=loc
    if kind=='AREA': d.size=size; d.shape=k.get('shape','SQUARE'); d.size_y=k.get('sy',size)
    elif kind=='SUN': d.angle=size
    else: d.shadow_soft_size=size
    if kind=='SPOT': d.spot_size=k.get('cone',1.4); d.spot_blend=.5
    if tgt: o.rotation_euler=(Vector(tgt)-o.location).to_track_quat('-Z','Y').to_euler()
    o.visible_camera=False; return o


def place(pre,pivot,loc,rz=0,sc_=1):
    e=bpy.data.objects.new('station',None); sc.collection.objects.link(e); e.location=pivot; bpy.context.view_layer.update()
    for o in set(bpy.data.objects)-pre-{e}:
        if o.parent is None: o.parent=e; o.matrix_parent_inverse=e.matrix_world.inverted()
    e.location=loc; e.rotation_euler=(0,0,rz); e.scale=(sc_,)*3; bpy.context.view_layer.update(); return e
snap=lambda:set(bpy.data.objects)
# ---------------------------------------------------------------- modelled clothes on a rolling rack
def px(img):
    im=bpy.data.images.load(BB+img); W,H=im.size; a=np.empty(W*H*4,np.float32); im.pixels.foreach_get(a); return a.reshape(H,W,4)[::-1].copy()
def toimg(name,a):
    H,W=a.shape[:2]; im=bpy.data.images.new(name,W,H,alpha=True); im.pixels.foreach_set(a[::-1].astype(np.float32).ravel()); im.pack(); return im
def grow(m,k):
    for _ in range(k):
        p=np.pad(m,1); m=p[1:-1,1:-1]|p[:-2,1:-1]|p[2:,1:-1]|p[1:-1,:-2]|p[1:-1,2:]
    return m
rgb=lambda h:np.array([int(h[i:i+2],16)/255 for i in(0,2,4)],np.float32)
def shirt_print():
    """Keep only the official flames and dragon; the drawn garment outline becomes plain fabric."""
    a=px('shirt-color.png'); c=a[...,:3]; art=(np.abs(c-rgb(V)).max(2)<.14)|(np.abs(c-rgb(Y)).max(2)<.14); art&=a[...,3]>.5
    k=grow(art,10)&(a[...,3]>.5); a[...,:3]=np.where(k[...,None],c,rgb(B)); a[...,3]=1; return toimg('shirt print',a)
def build_print():
    a=px('shorts-color.png')[555:742,418:752]; a[...,3]*=(a[...,:3].min(2)>.6); a[...,:3]=.86; return toimg('build print',a)
def fabric(h,img=None,alpha=False,rough=.88):
    m,n,l,b=new('fabric '+h); tc=n.new('ShaderNodeTexCoord').outputs['Object']; b.inputs['Roughness'].default_value=rough; b.inputs['Sheen Weight'].default_value=.18; b.inputs['Sheen Roughness'].default_value=.5; b.inputs['Specular IOR Level'].default_value=.25
    v=ramp(n,l,noise(n,l,tc,9,8,.65),[(.3,(.70,.70,.72)),(.7,(.96,.96,.96))]); mx=n.new('ShaderNodeMix'); mx.data_type='RGBA'; mx.blend_type='MULTIPLY'; mx.inputs[0].default_value=1; l.new(v,mx.inputs[7]); mx.inputs[6].default_value=(*hx(h),1)
    if img: t=n.new('ShaderNodeTexImage'); t.image=img; t.extension='EXTEND'; l.new(t.outputs[0],mx.inputs[6]); 
    if alpha: l.new(t.outputs[1],b.inputs['Alpha'])
    l.new(mx.outputs[2],b.inputs['Base Color'])
    w1=n.new('ShaderNodeBump'); w1.inputs['Strength'].default_value=.35; w1.inputs['Distance'].default_value=.012; l.new(noise(n,l,tc,13,5,.55),w1.inputs['Height'])
    w2=n.new('ShaderNodeBump'); w2.inputs['Strength'].default_value=.22; w2.inputs['Distance'].default_value=.0012; l.new(noise(n,l,tc,520,2),w2.inputs['Height']); l.new(w1.outputs[0],w2.inputs['Normal']); l.new(w2.outputs[0],b.inputs['Normal']); return m
def sheet(fn,nu,nv,m,par,uv=None,closed=True,thick=.0022):
    nu,nv=max(8,nu//2),max(3,nv//2)  # web density; the bake keeps the wrinkles
    vs=[fn(i/nu,j/nv) for j in range(nv+1) for i in range(nu+(0 if closed else 1))]; row=nu if closed else nu+1
    fs=[(j*row+i,j*row+(i+1)%row,(j+1)*row+(i+1)%row,(j+1)*row+i) for j in range(nv) for i in range(nu)]
    me=bpy.data.meshes.new('cloth'); me.from_pydata(vs,[],fs); me.materials.append(m); me.shade_smooth()
    if uv:
        ly=me.uv_layers.new(); k=0
        for j in range(nv):
            for i in range(nu):
                for a,b in((i,j),(i+1,j),(i+1,j+1),(i,j+1)): ly.data[k].uv=uv(a/nu,b/nv); k+=1
    o=bpy.data.objects.new('cloth',me); sc.collection.objects.link(o); o.parent=par
    if thick: q=o.modifiers.new('t','SOLIDIFY'); q.thickness=thick; q.offset=1
    return o
sg=lambda q,p:math.copysign(abs(q)**p,q)
def group(loc,rz,par=None):
    o=bpy.data.objects.new('grp',None); sc.collection.objects.link(o); o.location=loc; o.rotation_euler=(0,0,rz); o.parent=par; return o
wood=matte('7A5533',.45); chrome=steel('8A909C',.16); Z0=-.115
def hanger(par,turn=False,clips=False):
    k=[(0,0,-.055),(.018,0,-.036),(.0225,0,0),(0,0,.0225),(-.0225,0,.002)]
    if turn:k=[(0,x,z) for x,_,z in k]
    tube([(0,0,Z0+.016),(0,0,-.055)]+k[1:],chrome,.0022).parent=par
    if clips:
        tube([(-.17,0,Z0+.016),(0,0,Z0+.018),(.17,0,Z0+.016)],chrome,.0035).parent=par
        for s in(-1,1): box((s*.15,0,Z0-.005),(.030,.030,.05),matte('101014',.4),.006).parent=par
    else: tube([(-.205,0,Z0-.062),(-.10,0,Z0-.012),(0,0,Z0+.012),(.10,0,Z0-.012),(.205,0,Z0-.062)],wood,.0115).parent=par
def top(par,m,seed,uvimg=False,collar=True,trim=None):
    def P(u,v,off=0):
        t=2*math.pi*u; c,s=math.cos(t),math.sin(t); w=.222+.050*min(1,v*4)**.5+.014*v; d=.016+.045*v**.5; x=w*sg(c,.8); q=x/w; fr=s<0
        y=(d+off)*sg(s,.7); z=Z0-.70*v-.072*(abs(x)/.222)**1.25*(1-v)**1.6
        if fr: z-=.135*max(0,1-abs(x)/.080)*(1-v)**9
        else: z-=.012*max(0,1-abs(x)/.080)*(1-v)**9
        A=.0015+.019*v**1.35; ph=seed*(1 if fr else 1.7)
        y+=A*(math.sin(6.2*q+ph)+.6*math.sin(12.5*q+2.1*ph+1.7*v)+.32*math.sin(21*q+3.3*ph-1.3*v))*(1-abs(q)**6)
        y+=.0045*math.sin(46*(abs(x)*.75+(Z0-z)*.55)+ph)*math.exp(-((v-.20)/.17)**2); z+=.007*math.sin(5*q+ph)*v**3
        if fr and collar and x>-.010: y-=.0028*min(1,(x+.010)/.004)
        return (x,y,z)
    def U(u,v):
        s=math.sin(2*math.pi*(u%1)); c=math.cos(2*math.pi*u); q=sg(c,.8)
        if s>1e-6 and u%1<.5: return (.60,.965)
        return ((460+(300+28*v)*q)/965,1-(150+775*v)/996)
    sheet(P,168,110,m,par,U if uvimg else None)
    plain=trim or m
    for s in(-1,1):
        def S(u,v,s=s):
            t=2*math.pi*u; c,q=math.cos(t),math.sin(t); r=.096+.016*v; d=(.018+.030*v)*(1+.0)+0; ax=(s*.42,-.9075); pr=(s*.9075,.42); L=.285*v
            bx,bz=s*.222-pr[0]*.096,Z0-.070-pr[1]*.096; f=(.002+.008*v)*(math.sin(5*c+seed+s)+.6*math.sin(11*c+2*seed))
            return (bx+ax[0]*L+pr[0]*r*c,d*sg(q,.8)+f,bz+ax[1]*L+pr[1]*r*c)
        sheet(S,72,40,plain,par); sheet(lambda u,v,S=S:tuple(a+(b-a)*1.045 for a,b in zip((S(0,.90+.1*v)[0]*.5+S(.5,.90+.1*v)[0]*.5,0,S(0,.90+.1*v)[2]*.5+S(.5,.90+.1*v)[2]*.5),S(u,.90+.1*v))),72,4,plain,par)
    if collar:
        z=Z0
        for s in(-1,1):
            for pl in(((s*.076,-.010,z+.006),(s*.150,-.046,z-.082),(s*.086,-.056,z-.104),(s*.046,-.040,z-.070)),((s*.046,-.040,z-.070),(s*.098,-.054,z-.128),(s*.052,-.056,z-.165),(s*.002,-.050,z-.182))):
                def F(u,v,p=pl):
                    a=[p[0][i]*(1-u)+p[1][i]*u for i in range(3)]; b=[p[3][i]*(1-u)+p[2][i]*u for i in range(3)]; r=[a[i]*(1-v)+b[i]*v for i in range(3)]; r[1]-=.010*math.sin(math.pi*u)*math.sin(math.pi*v); return tuple(r)
                sheet(F,14,14,plain,par,None,False,.0045)
        sheet(lambda u,v:(.078*math.cos(math.pi*u),-.010+.052*math.sin(math.pi*u),z+.006+.026*math.sin(math.pi*u)*(1-v)-.022*v),30,5,plain,par,None,False,.004)
        for v in(.31,.47,.63,.79): p=P(.75,v); cyl((p[0]+.004,p[1]-.0045,p[2]),.0062,.0028,matte('EDE8DA',.25),(R,0,0),.0012,20).parent=par
    else:
        sheet(lambda u,v:(.083*math.cos(2*math.pi*u),.026*math.sin(2*math.pi*u)-.003,Z0-.006-.052*max(0,-math.sin(2*math.pi*u))**1.2+.012*(v-.5)),48,3,plain,par,None,True,.004)
def shorts(par,m,seed=2.):
    def Wa(u,v,off=0):
        t=2*math.pi*u; c,s=math.cos(t),math.sin(t); w=.190+.050*v**.8+off; d=.020+.038*v+off; f=.004*v*(1-v)*(math.sin(7*c+seed)+.6*math.sin(15*c+seed*2)); return (w*sg(c,.85),d*sg(s,.75)+f,Z0-.03-.185*v)
    def Lg(s,u,v,off=0):
        # Each leg starts as one half of the hip section, so there is no seam, and rounds out below the crotch
        t=2*math.pi*((u+.5)%1-.5); a=.75*math.pi; q=t/a*math.pi/2
        if abs(t)<=a: hx_,hy=.240*sg(math.cos(q),.85),.058*sg(math.sin(q),.75)
        else: hx_,hy=0,math.copysign(.058*(math.pi-abs(t))/(math.pi-a),t)
        c,k=math.cos(t),math.sin(t); w=.122+.014*v; d=.060+.012*v; lx,ly=.128+.014*v+w*sg(c,.85),d*sg(k,.8)
        m_=min(1,v/.45); m_=m_*m_*(3-2*m_); f=(.0015+.009*v)*min(1,v*5)*(math.sin(5*c+seed+s)+.55*math.sin(12*c+2*seed+3*v))
        return (s*(hx_*(1-m_)+lx*m_+off*c),hy*(1-m_)+ly*m_+off*k+f,Z0-.215-.385*v)
    sheet(Wa,110,40,m,par); sheet(lambda u,v:Wa(u,.14*v,.0035),110,5,m,par)
    for x in(-.12,.0,.12):
        for q in(-1,): box((x,q*.034,Z0-.050),(.010,.004,.048),m,.002).parent=par
    for s in(-1,1):
        sheet(lambda u,v,s=s:Lg(s,u,v),96,56,m,par); sheet(lambda u,v,s=s:Lg(s,u,.92+.08*v,.0035),96,5,m,par)
        k=box((s*.262,-.006,Z0-.375),(.026,.125,.150),m,.014,(0,s*-.05,0)); k.parent=par; k=box((s*.268,-.006,Z0-.312),(.028,.132,.048),m,.010,(0,s*-.05,0)); k.parent=par
    def Pr(u,v):
        c=-.80+1.60*u; t=-math.acos(max(-1,min(1,c)))/(2*math.pi); p=Lg(1,t,.56+.27*v,.0085); return p
    sheet(Pr,60,24,fabric('FFFFFF',build_print(),True,.7),par,lambda u,v:(u,1-v),False,0).data.flip_normals()  # the bake reads the front face
    box((0,-.0425,Z0-.050),(.014,.004,.014),chrome,.003).parent=par

top_hide=[]
def can(loc,color,cap=None,rot=(0,0,0),seg=40):
    """Standard 400 ml can: steel rims, enamel body with a dark band, fat cap or lid."""
    shell=steel('8A909C',.22); body=paint(color,.27,.3)
    lathe([(.0001,.004),(.026,.003),(.0300,0),(.0325,.002),(.0325,.0055)],loc,shell,rot,seg)
    lathe([(.0325,.0055),(.0325,.030)],loc,ink,rot,seg); lathe([(.0325,.030),(.0325,.146)],loc,body,rot,seg)
    lathe([(.0325,.146),(.0335,.1475),(.0335,.1500),(.0322,.1515),(.0290,.1560),(.0215,.1615),(.0150,.1640),(.0150,.1665),(.0118,.1672),(.0110,.1655),(.0060,.1655),(.0032,.1660),(.0032,.1720)],loc,shell,rot,seg)
    if cap: lathe([(.0290,.1535),(.0290,.190),(.0272,.1945),(.0001,.1950)],loc,paint(cap,.2,.45),rot,seg)
def tag(name):
    """Assign every object created since the last call to a baked texture atlas."""
    for o in bpy.data.objects:
        if 'atlas' not in o: o['atlas']=name
# ===== shell: 9 x 9 x 3.5 m =====
wall=concrete('wall','4A4B52','83858C','B4B5B8'); slab=concrete('slab','3C3D43','595B61','77797E',(.13,.46),.10,.25,True); dk=steel('4A4E5A',.42); g=steel('8A909C',.28)
box((0,0,-.1),(9.4,9.4,.2),slab,0); tag('floor'); top_hide.append(box((0,0,3.6),(9.4,9.4,.2),concrete('ceil','2C2D34','4A4C54','66686F'),0))
wx0,wx1,wz0,wz1=2.35,3.95,2.15,2.95
for (x,y,z),d in(((-4.6,0,1.75),(.2,9.4,3.5)),((4.6,0,1.75),(.2,9.4,3.5)),((0,-4.6,1.75),(9.4,.2,3.5)),(((wx0-4.7)/2,4.6,1.75),(4.7+wx0,.2,3.5)),(((wx1+4.7)/2,4.6,1.75),(4.7-wx1,.2,3.5)),(((wx0+wx1)/2,4.6,wz0/2),(wx1-wx0,.2,wz0)),(((wx0+wx1)/2,4.6,(wz1+3.5)/2),(wx1-wx0,.2,3.5-wz1))): box((x,y,z),d,wall,0)
tag('walls'); top_hide[0]['atlas']='fixtures'
for q in(-2.25,0,2.25):
    box((q,4.498,1.75),(.006,.01,3.5),ink,0); box((q,0,.002),(.006,9,.004),ink,0); box((0,q,.002),(9,.006,.004),ink,0)
    for t in(-1,1): box((t*4.498,q,1.75),(.01,.006,3.5),ink,0)
hole=matte('15151A',.9)
for x in(-4.1,-2.65,-1.85,1.85):
    for z in(.5,1.5,2.9): lathe([(.036,.004),(.030,.0),(.022,-.02),(.0001,-.02)],(x,4.492,z),hole,(R,0,0),24)
for y in(-3.6,-2.65,-1.85,-.4,.4,2.65,3.6):
    for z in(.5,1.5,2.9):
        for t in(-1,1): lathe([(.036,.004),(.030,.0),(.022,-.02),(.0001,-.02)],(t*4.492,y,z),hole,(0,-t*R,0),24)
tag('walls')
for y in(-1.6,1.9):
    for z,t,d in((3.49,.03,.24),(3.23,.03,.24),(3.36,.24,.05)): top_hide.append(box((0,y,z),(9,d,t),dk,.008))
for q in(-.16,.16): top_hide.append(box((-4.12+q,0,3.05),(.025,9,.07),steel(),.006))
for i in range(25): top_hide.append(box((-4.12,-4.3+i*.36,3.03),(.32,.03,.02),steel(),0))
for i in range(5): top_hide.append(tube([(-4.22+i*.05,-4.4,3.06),(-4.21+i*.05,0,3.065),(-4.23+i*.05,4.4,3.06)],matte((INK,'2A2B31',Y,INK,'2A2B31')[i],.5),.016))
for x,r in((4.28,.055),(4.13,.035)):
    cyl((x,4.36,1.75),r,3.5,steel('7C828E',.3),None,0)
    for z in(.7,1.9,2.9): cyl((x,4.36,z),r*1.45,.05,dk,None,.006)
for x in np.linspace(wx0,wx1,7): box((float(x),4.53,(wz0+wz1)/2),(.03,.03,wz1-wz0),dk,.005)
for z in(wz0,(wz0+wz1)/2,wz1): box(((wx0+wx1)/2,4.53,z),(wx1-wx0,.04,.035),dk,.005)
tag('fixtures')
# ===== north: sign + workstation, nothing else on the desk =====
def wordmark():
    t=open(BB+'wordmark-yellow.svg',encoding='utf8').read().replace('class="cls-1"','fill="#fde53c"')
    open(OUT+'wordmark_inline.svg','w').write(t); prev=set(bpy.data.objects); bpy.ops.import_curve.svg(filepath=OUT+'wordmark_inline.svg'); obs=[o for o in bpy.data.objects if o not in prev]
    pts=[o.matrix_world@Vector(c) for o in obs for c in o.bound_box]; x0,x1=min(p.x for p in pts),max(p.x for p in pts); y0,y1=min(p.y for p in pts),max(p.y for p in pts)
    k=3.5/(x1-x0); root=bpy.data.objects.new('wordmark',None); sc.collection.objects.link(root)
    for i,o in enumerate(obs):
        yel=max(o.data.materials[0].diffuse_color[:3])>.3; o.data.materials.clear(); o.data.materials.append(paint(Y,.335) if yel else ink)
        o.data.dimensions='2D'; o.data.fill_mode='BOTH'; o.data.extrude=(.060 if yel else .022)/k; o.location.z=((.05 if yel else 0)+i*.0005)/k; o.parent=root
    root.scale=(k,)*3; root.rotation_euler=(R,0,0); root.location=(-k*(x0+x1)/2,4.33,2.56-k*(y0+y1)/2)

wordmark()
for i in range(10): light('POINT',(-1.60+i*.355,4.43,2.56+(.20 if i%2 else -.20)),V,8,.03) if abs(-1.60+i*.355)>.12 else None
box((0,3.95,.735),(1.9,.85,.045),steel('8A909C',.42,lo=.86),.010)
for x in(-.88,.88):
    for y in(3.58,4.32): box((x,y,.357),(.05,.05,.71),dk,.007)
    box((x,3.95,.14),(.04,.74,.04),dk,.006)
box((0,4.31,.42),(1.72,.025,.30),dk,.006)
tag('north')
# Macintosh by MJGOODWINART, CC BY 4.0 (assets/CREDITS.md). Its front faces +x in the source file.
def mac_station():
    pre=snap(); bpy.ops.import_scene.gltf(filepath=BB+'macintosh-cortland.glb'); new_=[o for o in bpy.data.objects if o not in pre]; bpy.context.view_layer.update()
    M_=Matrix.Translation((-.02,4.12,.7575))@Matrix.Rotation(-R,4,'Z')@Matrix.Scale(.70,4)
    for o in [o for o in new_ if o.type=='MESH']:
        w_=o.matrix_world.copy(); o.parent=None; o.matrix_world=M_@w_; o['atlas']='mac'
        if len(o.data.polygons)>5000: d=o.modifiers.new('thin','DECIMATE'); d.ratio=.3
        if o.data.materials[0].name.startswith('screen'): o.name='screen'; o['atlas']='screen'; o.data.materials[0]=glow('1C0E48',.8)
    for o in [o for o in new_ if o.type!='MESH']: bpy.data.objects.remove(o)
mac_station()
cyl((.62,2.98,.47),.18,.06,matte('17171C',.38),None,.022); cyl((.62,2.98,.436),.176,.02,steel('8A909C',.16),None,.004)
for i in range(4): t=i*R+.5; tube([(.62+.10*math.cos(t),2.98+.10*math.sin(t),.43),(.62+.21*math.cos(t),2.98+.21*math.sin(t),.01)],steel('8A909C',.2),.012,False)
tag('north')
# ===== north-west corner: server rack =====
_p=snap()
rx,ry=-1.96,3.42
for x in(-.47,.47):
    for y in(-.36,.42): box((rx+x,ry+y,1.1),(.055,.055,2.2),dk,.007)
box((rx,ry+.03,2.2),(1.0,.84,.05),dk,.008); box((rx,ry+.03,.06),(1.0,.84,.10),dk,.008); box((rx,ry+.42,1.1),(.9,.02,2.1),ink,0)
for i in range(6):
    z=.32+i*.32; c=(None,None,V,None,B,None)[i]; f=paint(c,.33) if c else steel('5C616D',.36)
    box((rx,ry+.03,z),(.86,.72,.26),dk,.006); box((rx,ry-.345,z),(.90,.03,.27),f,.009)
    for j in range(5): box((rx-.33+j*.088,ry-.365,z),(.062,.014,.17),ink,0); box((rx-.33+j*.088,ry-.374,z-.05),(.018,.008,.012),glow((B,V,Y)[(i+j)%3],7 if (i*j+i)%3 else .3),0)
    for j in range(4): box((rx+.16+j*.055,ry-.365,z+.05),(.036,.012,.036),ink,0)
for j,c in enumerate((Y,B,V,Y)):
    q=rx+.16+j*.055; tube([(q,ry-.37,1.97-j*.32),(q+.20,ry-.56,1.62-j*.2),(q+.02,ry-.37,1.02-j*.22)],matte(c,.45),.014)


place(_p,(rx,ry+.45,0),(-3.72,4.42,0))
tag('rack')
# ===== west: music =====
_p=snap()
sx,sy=2.70,2.75; chrome_=steel('8A909C',.16)
box((sx,sy,.33),(1.75,.76,.58),matte('15131C',.5),.01)
for z in(.05,.61): box((sx,sy,z),(1.78,.79,.045),steel('8A909C',.28),.006)
for q in(-.875,0,.875): box((sx+q,sy-.385,.33),(.05,.02,.56),steel('8A909C',.28),.005)
for s in(-1,1):
    box((sx+s*.58,sy,1.17),(.50,.58,1.06),matte('17171B',.5),.014)
    for z,q in((.98,.175),(1.44,.088)): driver((sx+s*.58,sy-.322,z),q,'1A1A1F')
    for k in(-.13,.13): cyl((sx+s*.58+k,sy-.292,.72),.030,.012,matte('050506',.9),(R,0,0),.004)
for i,z in enumerate((.76,1.0,1.24)):
    box((sx,sy,z),(.60,.54,.225),steel('8A909C',.26) if i!=1 else dk,.009); box((sx-.08,sy-.275,z+.03),(.32,.01,.08),glow('140A26',1),0)
    for j,v in enumerate([2,5,3,6,4,7,3,5,2]): eq=box((sx-.21+j*.033,sy-.283,z+.0+v*.004),(.02,.008,v*.009),glow((B,Y,V)[i],5),0); eq.name=f'eq-{i}-{j}'; eq['atlas']='eq'
    cyl((sx+.20,sy-.285,z),.04,.04,steel(),(R,0,0),.006)
for o_ in(cyl((sx,sy-.02,1.366),.215,.018,steel('8A909C',.26),None,.003),): pass
for o_ in(cyl((sx,sy-.02,1.385),.20,.012,ink,None,.002),cyl((sx,sy-.02,1.392),.07,.004,matte(Y),None,0),box((sx+.035,sy-.02,1.3945),(.045,.014,.002),ink,0)): o_.name='record'; o_['part']='record'
tube([(sx+.25,sy+.19,1.37),(sx+.25,sy+.19,1.42),(sx+.22,sy-.02,1.42),(sx+.13,sy-.12,1.402)],chrome_,.006)


place(_p,(sx,sy+.38,0),(-4.42,1.05,0),R)
tube([(-4.3,2.05,.02),(-4.15,2.7,.012),(-4.3,3.3,.012),(-4.1,3.75,.02)],matte('101014',.45),.011)
tag('music')
# ===== south: the shutter you came in through =====
_p=snap()
for i in range(24): cyl((-3.985,-.55,.07+i*.105),.055,2.7,steel('6E7480',.36),(R,0,0),0,12)
for y in(-1.95,.85): box((-3.94,y,1.32),(.12,.12,2.64),dk,.010)
box((-3.88,-.55,2.72),(.30,2.95,.26),dk,.012)

place(_p,(-4,-.55,0),(0,-4.5,0),R)
tag('shutter')
# ===== east: lockers with the clothes inside =====
LK=group((4.46,1.10,0),-R); DOORS=[]; LEDS=[]
def lk(o,p=None): o.parent=p or LK; return o
UW,UD,UH=.70,.56,1.98
for i,c in enumerate((None,V,None)):
    x=(i-1)*(UW+.012); m=paint(c,.335) if c else steel('5C616D',.4); inn=steel('5C616D',.5); z0=.09
    lk(box((x,-UD/2,z0-.045),(UW-.06,UD-.06,.09),dk,.005))
    for d,q in(((.018,UD,UH),(x-UW/2+.009,-UD/2,z0+UH/2)),((.018,UD,UH),(x+UW/2-.009,-UD/2,z0+UH/2)),((UW,UD,.018),(x,-UD/2,z0+.009)),((UW,UD,.018),(x,-UD/2,z0+UH-.009)),((UW-.03,UD-.05,.014),(x,-UD/2+.01,z0+1.66))): lk(box(q,d,m,.004))
    lk(box((x,-.008,z0+UH/2),(UW-.02,.014,UH-.02),inn,0)); lk(cyl((x,-UD/2,z0+1.595),.011,UW-.04,chrome,(0,R,0),0))
    f_=-1 if i==2 else 1; h=group((x-f_*(UW/2-.012),-UD-.004,z0),0,LK); DOORS.append(h); h.name=f'door-{i}'; w=UW-.024
    lk(box((f_*w/2,-.010,UH/2),(w,.020,UH-.03),m,.006),h); lk(box((f_*w/2,-.022,UH/2),(w-.09,.006,UH-.13),m,.004),h)
    for k in range(6): lk(box((f_*w/2,-.0262,UH-.22-k*.032),(.30,.004,.010),ink,0),h); lk(box((f_*w/2,-.0262,.17+k*.032),(.30,.004,.010),ink,0),h)
    lk(box((f_*(w-.075),-.030,1.02),(.050,.014,.17),dk,.006),h); lk(box((f_*(w-.075),-.044,1.02),(.018,.022,.10),chrome,.005),h)
    for z in(.22,UH/2,UH-.22): lk(cyl((.0,-.012,z),.010,.09,dk,None,.003,20),h)
    L_=light('AREA',(0,0,0),'FFF0D8',0,.40,shape='RECTANGLE',sy=.05); L_.parent=LK; L_.location=(x,-UD+.07,z0+1.64); L_.rotation_euler=(-.35,0,0); L_.visible_glossy=False; LEDS.append(L_)
tag('lockers')
zr=.09+1.595
q=group((0,-UD/2,zr),.30,LK); q.scale=(.86,)*3; hanger(q,True); top(q,fabric(B,shirt_print()),1.3,True,True,fabric(B))
q=group((UW+.012,-UD/2,zr),-.16,LK); q.scale=(.95,)*3; hanger(q,True,True); shorts(q,fabric('1B1B20'))
tag('clothes')
# ===== east, by the entrance: spray cans under the free wall =====
box((4.18,-2.25,.15),(.34,.62,.27),steel('5C616D',.45),.010); box((4.18,-2.25,.292),(.37,.65,.018),dk,.006)
for y in(-2.02,-2.25,-2.48): box((4.006,y,.15),(.006,.012,.20),ink,0)
can((4.20,-2.03,.301),V,V,(0,0,.6)); can((4.14,-2.135,.301),Y,Y,(0,0,1.9)); can((4.245,-2.17,.301),B,B); can((4.17,-2.41,.301),'E9E6F2',INK,(0,0,.3)); can((4.25,-2.49,.301),V)
can((4.02,-2.72,.0325),B,B,(0,R,2.3)); can((4.30,-2.68,0),Y)
tag('cans')
# ===== light: one pool per station, dark in between =====
for x in(-1.9,1.9):
    top_hide+= [box((x,-.1,3.13),(.16,1.7,.06),dk,.008),box((x,-.1,3.085),(.05,1.55,.03),glow('EDF3FF',9),0)]; light('AREA',(x,-.1,3.05),'E8EFFF',115,.12,(x,-.1,0),shape='RECTANGLE',sy=1.5)
light('SPOT',(4.35,8.3,5.5),'7FA6FF',7000,.03,(1.75,1.2,0),cone=.62)
for x in(-1.0,1.0): light('SPOT',(x,3.05,3.38),'FFF1D0',70,.05,(x,4.4,2.5),cone=1.45)
light('SPOT',(0,2.7,3.3),'FFE9C8',120,.05,(0,3.95,.8),cone=.95); light('AREA',(0,3.50,1.12),'8F6BFF',3,.25,(0,2.4,.9))
light('SPOT',(-2.3,1.05,3.3),'FFE2B8',270,.07,(-4.3,1.05,.95),cone=1.05); light('SPOT',(2.2,1.10,3.3),'EAF1FF',300,.07,(4.3,1.10,1.0),cone=1.10); light('SPOT',(-3.2,2.5,3.3),'BFD4FF',170,.06,(-3.72,4.1,1.1),cone=.85)
light('SPOT',(2.0,-2.25,3.3),'EAF1FF',330,.07,(4.45,-2.25,1.45),cone=1.25)
light('AREA',(-4.36,1.05,.22),V,9,1.6,(-3.4,1.05,1.6),shape='RECTANGLE',sy=.05); light('AREA',(0,-3.9,3.0),'AAB4CC',62,3,(0,1.5,.8)); light('AREA',(0,-2.9,3.1),'DDE6FF',22,1,(0,-4.5,1.3))
tag('fixtures')
