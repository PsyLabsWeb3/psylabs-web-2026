"""Build the first explorable Psy Labs room through the connected Blender MCP."""
import bpy, math, json, os
from mathutils import Vector

ROOT = os.environ.get("PSY_ROOT", os.getcwd())  # Root of this repository
scene = bpy.data.scenes.new("Psy Labs | Room Prototype 01")
bpy.context.window.scene = scene
scene.unit_settings.system = 'METRIC'
scene.render.engine = 'BLENDER_EEVEE'
scene.render.resolution_x = 1440
scene.render.resolution_y = 900
scene.render.resolution_percentage = 100
scene.world = bpy.data.worlds.new("Psy Room Night")
scene.world.use_nodes = True
scene.world.node_tree.nodes["Background"].inputs[0].default_value = (.035,.045,.085,1)
scene.world.node_tree.nodes["Background"].inputs[1].default_value = .24
scene.view_settings.view_transform = 'AgX'
collections = {}
def group(name):
    c = bpy.data.collections.new(name)
    scene.collection.children.link(c)
    collections[name] = c
    return c
shell = group("01 | Room shell")
work = group("02 | Workstation")
rack = group("03 | Network rack")
radio = group("04 | Radio corner")
detail = group("05 | Fixtures and details")
lights = group("06 | Lighting and cameras")
current = shell
def move(obj):
    for c in list(obj.users_collection): c.objects.unlink(obj)
    current.objects.link(obj)
    return obj
def mat(name, color, metal=0, rough=.7, emission=0):
    m = bpy.data.materials.new(name); m.diffuse_color = (*color,1); m.use_nodes=True
    n=m.node_tree.nodes.get("Principled BSDF")
    n.inputs["Base Color"].default_value=(*color,1)
    n.inputs["Metallic"].default_value=metal; n.inputs["Roughness"].default_value=rough
    if emission:
        n.inputs["Emission Color"].default_value=(*color,1)
        n.inputs["Emission Strength"].default_value=emission
    return m
concrete=mat("Concrete | charcoal",(.115,.125,.145))
floor=mat("Floor | sealed concrete",(.10,.11,.13),.1,.8)
steel=mat("Steel | powder coated",(.045,.055,.07),.55,.55)
edge=mat("Steel | exposed edge",(.22,.25,.29),.75,.4)
black=mat("Black | rubber",(.012,.018,.026))
cream=mat("Mac | warm ivory",(.62,.57,.43),.05,.55)
screen=mat("Mac | screen off",(.006,.012,.018),.2,.18)
yellow=mat("Psy | safety yellow",(.95,.72,.045),.15,.6)
violet=mat("Psy | violet",(.33,.075,.82),.1,.55)
paper=mat("Paper",(.67,.66,.55))
blueLED=mat("LED | blue",(.05,.38,1),0,.4,3)
violetLED=mat("LED | violet",(.39,.05,1),0,.4,2)
warmLED=mat("LED | amber",(1,.49,.08),0,.4,3)
white=mat("Lettering",(.68,.73,.79))
colliders=[]
def box(name,loc,dims,m,bevel=0,collision=False):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o=move(bpy.context.object);o.name=name;o.dimensions=dims
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.data.materials.append(m)
    if bevel:
        b=o.modifiers.new("Soft manufactured edges",'BEVEL');b.width=bevel;b.segments=2
        o.modifiers.new("Weighted normals",'WEIGHTED_NORMAL')
    if collision:
        colliders.append({"name":name,"minX":loc[0]-dims[0]/2,"maxX":loc[0]+dims[0]/2,"minZ":-loc[1]-dims[1]/2,"maxZ":-loc[1]+dims[1]/2})
    return o
def cyl(name,loc,radius,depth,m,rotation=None):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16,radius=radius,depth=depth,location=loc)
    o=move(bpy.context.object);o.name=name
    if rotation:o.rotation_euler=rotation
    o.data.materials.append(m)
    b=o.modifiers.new("Edge highlights",'BEVEL');b.width=.006;b.segments=2
    o.modifiers.new("Weighted normals",'WEIGHTED_NORMAL')
    return o
def tube(name,points,m,r=.014):
    curve=bpy.data.curves.new(name,'CURVE');curve.dimensions='3D';curve.resolution_u=12
    curve.bevel_depth=r;curve.bevel_resolution=2
    s=curve.splines.new('BEZIER');s.bezier_points.add(len(points)-1)
    for b,p in zip(s.bezier_points,points):b.co=p;b.handle_left_type='AUTO';b.handle_right_type='AUTO'
    o=bpy.data.objects.new(name,curve);current.objects.link(o);o.data.materials.append(m);return o
def text(name,body,loc,size,m,rotation=(math.pi/2,0,0)):
    c=bpy.data.curves.new(name,'FONT');c.body=body;c.size=size;c.extrude=.0005;c.align_x='LEFT'
    o=bpy.data.objects.new(name,c);current.objects.link(o);o.location=loc;o.rotation_euler=rotation;c.materials.append(m)
    return o
def light(name,loc,color,power,size=1,target=None,kind='AREA'):
    d=bpy.data.lights.new(name,kind);d.energy=power;d.color=color
    if kind=='AREA':d.shape='DISK';d.size=size
    if kind=='POINT':d.shadow_soft_size=size
    o=bpy.data.objects.new(name,d);lights.objects.link(o);o.location=loc
    if target:o.rotation_euler=(Vector(target)-o.location).to_track_quat('-Z','Y').to_euler()
    return o

# Full enclosure, entrance recess and a generous clear circulation area.
box("Floor",(0,0,-.09),(8,8,.18),floor)
box("Back wall",(0,4.08,1.65),(8.3,.16,3.3),concrete)
box("West wall",(-4.08,0,1.65),(.16,8,3.3),concrete)
box("East wall",(4.08,0,1.65),(.16,8,3.3),concrete)
box("Entrance west",(-2.45,-4.08,1.65),(3.1,.16,3.3),concrete)
box("Entrance east",(2.45,-4.08,1.65),(3.1,.16,3.3),concrete)
box("Door lintel",(0,-4.08,2.95),(1.8,.16,.7),steel)
box("Door | closed",(0,-4.15,1.28),(1.78,.12,2.55),steel)
box("Door | window",(0,-4.06,1.7),(.6,.025,.45),black,.03)
box("Ceiling",(0,0,3.38),(8,8,.16),concrete)
for x in [-3.95,3.95]:
    box("Baseboard",(x,0,.12),(.06,8,.22),steel)
for x in [-3,-1,1,3]:
    box("Floor expansion seam",(x,0,.004),(.009,8,.004),black)
for y in [-3,-1,1,3]:
    box("Floor expansion seam",(0,y,.004),(8,.009,.004),black)
for x in [-3.8,3.8]:
    box("Ceiling beam",(x,0,3.13),(.12,8,.24),steel)
for y in [-2,1.5]:
    box("Ceiling crossbeam",(0,y,3.15),(8,.10,.20),steel)
# A high industrial window; a graphic grille, not an apartment window.
box("High window frame",(-1.9,3.965,2.65),(2.5,.055,.62),steel,.025)
box("High window glass",(-1.9,3.93,2.65),(2.34,.018,.48),mat("Night window",(.045,.075,.16),.3,.3))
for x in [-2.8,-2.35,-1.9,-1.45,-1]:
    box("Window grille",(x,3.90,2.65),(.025,.035,.49),edge)
box("Window horizontal bar",(-1.9,3.88,2.65),(2.36,.035,.025),edge)

current=work
box("Desk | top",(0,2.35,.85),(2.8,1.12,.10),steel,.025,True)
for x in [-1.28,1.28]:
    for y in [1.92,2.79]:box("Desk | leg",(x,y,.41),(.075,.075,.82),edge,.009)
box("Desk | rear brace",(0,2.78,.28),(2.56,.045,.055),edge)
for x in [-1.29,1.29]:
    cyl("Desk | front bolt",(x,1.78,.84),.013,.012,edge,(math.pi/2,0,0))
mac=box("Macintosh | cabinet",(0,2.43,1.27),(.66,.49,.75),cream,.055)
mac["interaction"]="computer"
box("Macintosh | foot",(0,2.43,.94),(.62,.48,.10),cream,.02)
box("Macintosh | bezel shadow",(0,2.165,1.38),(.54,.025,.43),black,.035)
display=box("Macintosh | display",(0,2.145,1.38),(.48,.012,.36),screen,.027)
display["interaction"]="computer"
box("Macintosh | floppy slot",(.13,2.163,1.055),(.22,.015,.016),black,.006)
box("Macintosh | eject",(.26,2.15,1.055),(.024,.018,.025),edge)
for i in range(6):box("Macintosh | vent",(-.335,2.32+i*.035,1.08),(.012,.018,.17),black)
text("Macintosh | label","PSY / 001",(-.235,2.16,1.06),.033,steel)
keyboard=box("Keyboard | chassis",(0,1.97,.93),(.73,.27,.055),cream,.018);keyboard["interaction"]="keyboard"
# Linked mesh instances keep the repeated keycaps light.
first=None
for row in range(4):
    for col in range(12):
        loc=(-.315+col*.057,1.875+row*.055,.969)
        if first is None:first=box("Keyboard | key",loc,(.048,.044,.022),cream,.004)
        else:
            o=first.copy();o.data=first.data;current.objects.link(o);o.location=loc
box("Keyboard | space",(0,1.84,.967),(.29,.037,.024),cream,.004)
box("Mouse",(.63,1.98,.948),(.105,.17,.065),cream,.025)
tube("Mouse | cable",[(.63,2.06,.94),(.81,2.22,.92),(.57,2.64,.92),(.33,2.58,.98)],black,.008)
phone=box("Phone | chassis",(.99,2.05,.928),(.145,.27,.025),black,.014);phone["interaction"]="phone"
box("Phone | screen",(.99,2.04,.943),(.125,.235,.006),screen,.008)
# Task lamp with a real articulated silhouette.
cyl("Lamp | base",(-1.02,2.36,.925),.16,.05,steel)
tube("Lamp | arm",[(-1.02,2.36,.95),(-1.2,2.36,1.42),(-.84,2.36,1.75)],edge,.023)
cyl("Lamp | shade",(-.84,2.36,1.68),.16,.18,steel)
cyl("Lamp | diffuser",(-.84,2.36,1.583),.14,.014,warmLED)
cyl("Mug",(-.66,1.99,1.01),.065,.18,violet)
cyl("Mug | coffee",(-.66,1.99,1.103),.057,.006,black)
box("Notebook",(-1,1.98,.93),(.27,.32,.04),paper,.008)

# Network rack, deliberately on another side of the room.
current=rack
box("Rack | footprint",(-3.17,.95,.07),(.92,1.1,.14),steel,.02,True)
for x in [-3.59,-2.75]:
    for y in [.47,1.43]:box("Rack | rail",(x,y,1.07),(.045,.045,2.05),edge,.005)
box("Rack | cap",(-3.17,.95,2.12),(.94,1.10,.06),steel,.018)
for level in range(6):
    z=.37+level*.27
    unit=box("Rack | server %02d"%level,(-3.17,.9,z),(.78,.87,.21),black,.012)
    unit["interaction"]="servers"
    box("Rack | frontplate",(-3.17,.447,z),(.77,.02,.19),steel,.008)
    for j in range(6):box("Rack | drive",(-3.38+j*.075,.429,z),(.05,.008,.08),edge)
    for j in range(2):box("Rack | status",(-2.89+j*.035,.424,z+.04),(.012,.008,.012),blueLED)
for j in range(4):
    tube("Rack | patch cable",[(-3.43+j*.13,.413,1.76),(-3.43+j*.13,.25,1.58),(-3.1+j*.07,.25,1.37),(-3.1+j*.07,.41,1.22)],yellow,.009)
text("Rack | label","NODE / 01",(-3.53,.409,2.02),.07,white)

current=radio
box("Radio bench | surface",(3.03,.7,.88),(1.45,.83,.09),steel,.02,True)
for x in [2.4,3.65]:
    for y in [.38,1.02]:box("Radio bench | leg",(x,y,.43),(.06,.06,.86),edge)
receiver=box("Radio | body",(3.03,.75,1.14),(.79,.39,.42),steel,.035);receiver["interaction"]="radio"
box("Radio | tuner",(2.91,.538,1.22),(.42,.015,.12),black,.005)
box("Radio | dial light",(2.91,.526,1.22),(.36,.006,.045),warmLED)
for x in [3.18,3.33]:cyl("Radio | knob",(x,.513,1.08),.045,.04,edge,(math.pi/2,0,0))
for i in range(7):box("Radio | speaker grille",(2.81+i*.035,.526,1.05),(.012,.012,.095),black)
tube("Radio | antenna",[(3.33,.9,1.32),(3.44,.94,1.98)],edge,.008)
text("Radio | label","PSY / SIGNAL",(2.72,.519,1.34),.035,white)
box("Radio | manual",(2.54,.57,.948),(.25,.32,.035),paper,.005)

current=detail
# Three pieces of wall signage establish the lab without over-decoration.
text("Brand | wall","PSY LABS",(.65,3.975,2.25),.38,violet)
text("Brand | subtitle","INDEPENDENT SYSTEMS / EST. 2024",(.68,3.972,2.04),.062,white)
box("Brand | yellow underline",(1.69,3.961,1.96),(2,.02,.025),yellow)
text("Wayfinding | entrance","01 / THE LAB",(-.74,-3.99,2.78),.13,white,(math.pi/2,0,math.pi))
# Organized utility conduits.
for x in [-3.82,3.82]:
    tube("Conduit | vertical",[(x,3.94,.2),(x,3.94,2.9),(x,2.4,3.05),(x,-3.7,3.05)],edge,.018)
tube("Conduit | back run",[(-3.8,3.93,2.05),(-2.7,3.93,2.05),(-2.7,3.93,1.75),(-1.35,3.93,1.75)],edge)
box("Electrical box",(-1.4,3.89,1.7),(.24,.12,.28),steel,.012)
for side in [-1,1]:
    for j in range(5):
        box("Floor | aisle dash",(side*.92,-2.2+j*.48,.008),(.035,.24,.008),yellow)
# Side shelving, never blocking the central path.
for x in [3.53,3.87]:
    for y in [2.22,3.58]:box("Shelf | post",(x,y,1.19),(.035,.035,2.38),edge)
for z in [.2,.95,1.7,2.35]:
    box("Shelf | tray",(3.7,2.9,z),(.43,1.45,.04),steel)
for i in range(3):
    box("Shelf | archive box",(3.68,2.45+i*.43,.42),(.35,.33,.37),black,.012)
    box("Shelf | label",(3.445,2.45+i*.43,.43),(.01,.17,.055),paper)
for i in range(4):
    box("Shelf | binder",(3.69,2.45+i*.11,1.12),(.33,.065,.31),violet if i==2 else paper,.004)
colliders.append({"name":"Shelf","minX":3.35,"maxX":4,"minZ":-3.7,"maxZ":-2.1})
# Spare clean cases and a padded stool.
box("Case | equipment",(-3.3,3.05,.27),(1,.68,.54),steel,.035,True)
box("Case | stripe",(-3.3,2.702,.29),(.75,.008,.045),yellow)
cyl("Stool | seat",(1.55,.62,.53),.26,.09,black)
for x,y in [(1.37,.45),(1.73,.45),(1.55,.84)]:
    tube("Stool | leg",[(x,y,.05),(x,y,.52)],edge,.022)
colliders.append({"name":"Stool","minX":1.24,"maxX":1.87,"minZ":-.95,"maxZ":-.3})
# Ceiling fixtures and colored practical lighting.
for x in [-2.8,2.8]:
    box("Ceiling | light housing",(x,.4,3.18),(.13,1.2,.06),steel,.01)
    box("Ceiling | diffuser",(x,.4,3.139),(.09,1.13,.012),violetLED if x<0 else blueLED)
light("Violet ambient",(-3.5,.9,2.55),(.38,.09,1),155,2,(0,1,1))
light("Blue ambient",(3.5,1.1,2.5),(.10,.40,1),130,2,(0,1,1))
light("Task light",(-.84,2.3,1.57),(1,.65,.30),45,.5,(0,2.2,.8))
light("Ceiling soft fill",(0,-.5,3.1),(.53,.60,.78),145,4,(0,1,0))
light("Entry rim",(0,-3.6,2.3),(.45,.28,1),85,2,(0,1,1))
light("Window spill",(-1.9,3.6,2.7),(.20,.35,.7),70,1.8,(-1,0,0))
# Cameras and semantic anchors survive in the source file.
d=bpy.data.cameras.new("Entrance Camera");cam=bpy.data.objects.new("Entrance Camera",d);lights.objects.link(cam)
cam.location=(0,-3.2,1.64);cam.rotation_euler=(Vector((0,2.15,1.3))-cam.location).to_track_quat('-Z','Y').to_euler();d.lens=22
scene.camera=cam
for name,loc in [("Spawn",(0,-2.8,1.64)),("ComputerScreen",(0,2.135,1.38)),("ServerInteraction",(-3.17,.42,1.25)),("RadioInteraction",(3.03,.5,1.15))]:
    o=bpy.data.objects.new(name,None);detail.objects.link(o);o.location=loc
# Convert curves/text for a portable glTF without relying on Blender fonts.
for o in list(scene.objects):
    if o.type in {'FONT','CURVE'}:
        bpy.ops.object.select_all(action='DESELECT');o.select_set(True);bpy.context.view_layer.objects.active=o
        bpy.ops.object.convert(target='MESH')
bpy.ops.object.select_all(action='DESELECT')
bpy.context.view_layer.update()
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_perspective='CAMERA'
        area.spaces.active.shading.type='MATERIAL'
        area.spaces.active.overlay.show_overlays=False
metadata={
 "version":1,"bounds":{"minX":-3.7,"maxX":3.7,"minZ":-3.7,"maxZ":3.7},
 "spawn":[0,1.64,2.8],"colliders":colliders,
 "screen":{"position":[0,1.38,-2.135],"width":.48,"height":.36},
 "interactions":[
  {"id":"computer","label":"Power on Psy Labs OS","position":[0,1.38,-2.135],"size":[.8,.95,.65],"radius":2},
  {"id":"keyboard","label":"Wake the workstation","position":[0,.96,-1.97],"size":[.8,.18,.32],"radius":1.8},
  {"id":"phone","label":"Pick up the phone","position":[.99,.96,-2.04],"size":[.20,.12,.30],"radius":1.8},
  {"id":"servers","label":"Inspect the network","position":[-3.17,1.25,-.42],"size":[.9,2,.9],"radius":2},
  {"id":"radio","label":"Tune the transmission","position":[3.03,1.15,-.5],"size":[.85,.5,.5],"radius":2}
 ]}
os.makedirs(ROOT+"/design/room",exist_ok=True);os.makedirs(ROOT+"/public/models",exist_ok=True)
with open(ROOT+"/public/models/psy-room.json","w") as f:json.dump(metadata,f,indent=2)
bpy.ops.wm.save_as_mainfile(filepath=ROOT+"/design/room/psy-labs-room-v01.blend")
# Export only the new scene; preserve the untouched startup scene in the .blend.
bpy.ops.export_scene.gltf(filepath=ROOT+"/public/models/psy-room.glb",export_format='GLB',use_active_scene=True,export_cameras=False,export_lights=False,export_extras=True,export_apply=True)
scene.render.filepath=ROOT+"/design/room/entrance-v01.png"
bpy.ops.wm.save_as_mainfile(filepath=ROOT+"/design/room/psy-labs-room-v01.blend")
result={"scene":scene.name,"objects":len(scene.objects),"blend":ROOT+"/design/room/psy-labs-room-v01.blend","glb_bytes":os.path.getsize(ROOT+"/public/models/psy-room.glb")}
