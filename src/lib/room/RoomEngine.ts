import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js'
import { Reflector } from 'three/addons/objects/Reflector.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
// Explicit URLs: Vite's dependency cache breaks the loader's own relative paths
import dracoWrapper from 'three/examples/jsm/libs/draco/gltf/draco_wasm_wrapper.js?url'
import dracoWasm from 'three/examples/jsm/libs/draco/gltf/draco_decoder.wasm?url'
import { Bar } from './Bar'
import { Hand, type Gesture, type HandPose } from './Hand'
import { Mural } from './Mural'
import { Rack } from './Rack'
import { RoomSounds, type Playing, type SoundName } from './RoomSounds'
import { bakedMaterial, detailTexture, floorShader, outsideMaterial, roomUniforms, screenMaterial, skyMaterial, type Survivor } from './shaders'
import { Faces, Trip, TripPass } from './Trip'

export type InteractionId = 'computer' | 'music' | 'locker-0' | 'locker-1' | 'locker-2' | 'gate' | 'cans' | 'bottle' | 'rack'
type Vector3Tuple = [number, number, number]
interface Obstacle { minX: number; maxX: number; minZ: number; maxZ: number }
interface Interaction {
  id: InteractionId; label: string; openLabel?: string; position: Vector3Tuple; size: Vector3Tuple
  /** What the finger presses. */
  touch?: Vector3Tuple; tilt?: number
}
interface RoomManifest {
  /** Metres from which a station can be used: the visitor walks up to it. */
  reach: number
  spawn: Vector3Tuple; bounds: Obstacle; colliders: Obstacle[]
  screen: { position: Vector3Tuple; width: number; height: number; tilt: number }
  lockers: { id: InteractionId; node: string; angle: number; handle: Vector3Tuple; door: Obstacle | null }[]
  lockerFront: { x: number; minZ: number; maxZ: number }
  interactions: Interaction[]
}
interface Callbacks {
  progress: (value: number) => void
  target: (target: Interaction | null) => void
  interact: (id: InteractionId) => void
  screen: (open: boolean) => void
  paint: (state: 'off' | 'on' | 'done') => void
  lock: (locked: boolean) => void
  error: (message: string) => void
}
export type MusicState = 'off' | 'tuning' | 'on'
type Mode = 'idle' | 'explore' | 'reach' | 'approach' | 'screen' | 'paint' | 'paused'
interface Journey {
  from: THREE.Vector3; to: THREE.Vector3
  fromRotation: THREE.Quaternion; toRotation: THREE.Quaternion
  fromFit: number; toFit: number
  start: number; duration: number; done: () => void
}

interface Locker {
  id: InteractionId; pivot: THREE.Object3D; angle: number; handle: THREE.Vector3; door: Obstacle | null
  open: boolean; amount: number; speed: number; rattle: number
}

/** Baked atlases whose bright pixels or moonlight survive the power cut. */
const survivors: Record<string, Survivor> = { rack: 'bright', music: 'bright', walls: 'none' }

/**
 * The light fails once, shortly after arriving: [seconds, power], eased between keys.
 * Two shallow dips and one cut stay well below the WCAG three-flash threshold.
 */
const blackout: [number, number][] = [
  [0, 1], [1.8, 1], [1.95, .45], [2.35, 1], [3.1, 1], [3.25, .25], [3.6, .8], [3.95, .75], [4.1, 0],
  [5.7, 0], [6.1, .35], [6.45, .25], [7.6, 1],
]
const calmBlackout: [number, number][] = [[0, 1], [1.8, 1], [3.4, .25], [4.2, .25], [6, 1]]

// Metres and metres per second
const EYE = 1.64
const WALK = 2.3
const RUN = 3.9
const STEP = .74

/** Power keys for the shutter: the light fails as it opens and comes back once it is shut. */
const powerDown: [number, number][] = [[0, 1], [.2, .3], [.55, .8], [.85, .7], [1, 0]]
const powerUp: [number, number][] = [[0, 0], [.4, .35], [.75, .25], [1.9, 1]]
const GATE_TRAVEL = 2.42
const GATE_SECONDS = 2.6
const LAUGHS: SoundName[] = ['laugh-1', 'laugh-2', 'laugh-3']
const GATE = new THREE.Vector3(0, 1.7, 4.4)

/** Visible casing around the Macintosh glass when the computer is open, in metres. */
const CASING = .037

export class RoomEngine {
  private scene = new THREE.Scene()
  private camera = new THREE.PerspectiveCamera(54, 1, .04, 30)
  private renderer: THREE.WebGLRenderer
  private pageLayer = document.createElement('div')
  private page: HTMLDivElement | null = null
  private frame: HTMLIFrameElement | null = null
  private pageLoaded = false
  private bootTimer: ReturnType<typeof setTimeout> | undefined
  private manifest: RoomManifest | null = null
  private raycaster = new THREE.Raycaster()
  private rayObjects: THREE.Object3D[] = []
  private pointer = new THREE.Vector2()
  private keys = new Set<string>()
  private abort = new AbortController()
  private observer: ResizeObserver
  private mode: Mode = 'idle'
  private current: Interaction | null = null
  // Look: input moves the aim, the camera follows it
  private yaw = 0
  private pitch = -.05
  private aim = { yaw: 0, pitch: -.05 }
  // Walk: the body collides, the camera adds the footsteps on top
  private body = new THREE.Vector3(0, EYE, 0)
  private velocity = new THREE.Vector2()
  private stick = new THREE.Vector2()
  private gait = { phase: 0, amount: 0, lean: 0, rush: 0 }
  private baseFov = 54
  private relock = false
  // Computer: 0 is the real Macintosh, 1 is the casing stretched to the window
  private fit = 0
  private opening = false
  private mural: Mural | null = null
  private hand = new Hand(this.scene)
  readonly sounds = new RoomSounds()
  private bar: Bar | null = null
  private rack: Rack | null = null
  private faces: Faces | null = null
  private trip = new Trip()
  private tripPass = new TripPass()
  private rolling: Playing | null = null
  private hiss: Playing | null = null
  private currentOpen = false
  private laughs: { at: number; name: SoundName }[] = []
  private laughing: Playing | null = null
  private tuning: Playing | null = null
  private booting: Playing | null = null
  private lookAt: (() => THREE.Vector3) | null = null
  private approach: { from: THREE.Vector2; to: THREE.Vector2; time: number; duration: number; arrive: (() => void) | null } | null = null
  private footfalls = 0
  private painting = false
  private spraying: { x: number; y: number; at: number; still: boolean } | null = null
  private sway = new THREE.Vector2()
  private idleFrames = 0
  private badge: THREE.Mesh | null = null
  private casing: { mesh: THREE.Mesh; rest: Float32Array; moves: Uint8Array }[] = []
  private pressed: number | null = null
  private dragged = false
  private previousPointer = { x: 0, y: 0 }
  private journey: Journey | null = null
  private animation = 0
  private previousTime = 0
  private disposed = false
  private lite = matchMedia('(pointer: coarse), (max-width: 767px)').matches
  private composer: EffectComposer | null = null
  private lockers: Locker[] = []
  private bars: { node: THREE.Object3D; phase: number; level: number }[] = []
  private record: THREE.Object3D | null = null
  private floor: Reflector | null = null
  private musicPosition = new THREE.Vector3()
  private playing = false
  private music: MusicState = 'off'
  private display: { mesh: THREE.Mesh; context: CanvasRenderingContext2D; texture: THREE.CanvasTexture; bars: THREE.Object3D[]; text: string; since: number; drawn: string } | null = null
  private neon: [number, number][] = []
  private power: { keys: [number, number][]; start: number } | null = null
  private gate: { slats: THREE.Object3D; outside: THREE.Mesh; time: THREE.IUniform<number>; open: boolean; amount: number } | null = null
  private stepBack: number | null = null
  private reduced = matchMedia('(prefers-reduced-motion: reduce)')
  private onReducedMotion = () => {
    if (this.reduced.matches && this.journey) {
      const journey = this.journey
      this.journey = null
      this.camera.position.copy(journey.to)
      this.camera.quaternion.copy(journey.toRotation)
      this.stretch(journey.toFit)
      journey.done()
    }
  }

  private host: HTMLElement
  private callbacks: Callbacks

  constructor(host: HTMLElement, callbacks: Callbacks) {
    this.host = host
    this.callbacks = callbacks
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.lite ? 1.5 : 1.75))
    this.renderer.outputColorSpace = THREE.SRGBColorSpace
    // The bake is already tone mapped in Blender's PBR Neutral transform.
    this.renderer.toneMapping = THREE.NoToneMapping
    this.renderer.domElement.tabIndex = 0
    this.renderer.domElement.setAttribute('aria-label', 'Psy Labs room. WASD or arrow keys to move, mouse to look, Shift to run, E to interact.')
    this.host.append(this.renderer.domElement)
    this.pageLayer.style.cssText = 'position:absolute;inset:0;overflow:hidden;pointer-events:none;'
    this.host.append(this.pageLayer)
    this.scene.background = new THREE.Color('#05050a')
    roomUniforms.uDetail.value = detailTexture()
    roomUniforms.uPower.value = 1
    roomUniforms.uGate.value = 0
    roomUniforms.uNeon.value = 1
    roomUniforms.uTime.value = 0
    roomUniforms.uFace.value = 1
    roomUniforms.uTint.value.set(1, 1, 1, 0)
    roomUniforms.uLamp.value = 1
    this.renderer.localClippingEnabled = true
    if (!this.lite) this.composer = this.makeComposer()
    this.camera.rotation.order = 'YXZ'
    this.observer = new ResizeObserver(() => this.resize())
    this.observer.observe(host)
    this.bind()
    this.reduced.addEventListener('change', this.onReducedMotion)
    this.resize()
  }

  /** Phones draw straight to the screen and only need this while the bottle takes effect. */
  private makeComposer() {
    const composer = new EffectComposer(this.renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 }))
    composer.addPass(new RenderPass(this.scene, this.camera))
    if (!this.lite) composer.addPass(new UnrealBloomPass(new THREE.Vector2(1, 1), .22, .55, .8))
    composer.addPass(this.tripPass)
    composer.addPass(new OutputPass())
    return composer
  }

  async load() {
    const sounds = this.sounds.load()
    const response = await fetch('/models/psy-room-v02.json', { signal: this.abort.signal })
    if (!response.ok) throw new Error('The room could not be loaded.')
    this.manifest = await response.json() as RoomManifest
    const draco = new DRACOLoader().setDecoderPath({ js: dracoWrapper, wasm: dracoWasm })
    const file = this.lite ? '/models/psy-room-v02-lite.glb' : '/models/psy-room-v02.glb'
    const [gltf, props, symbol, logo, glasses] = await Promise.all([
      new GLTFLoader().setDRACOLoader(draco).loadAsync(file, event => {
        this.callbacks.progress(event.total ? Math.round(event.loaded / event.total * 95) : 50)
      }),
      new GLTFLoader().setDRACOLoader(draco).loadAsync('/models/psy-props.glb'),
      new THREE.TextureLoader().loadAsync('/brand/psy-symbol-violet.png'),
      new THREE.TextureLoader().loadAsync('/brand/psy-imagotipo-violet.webp'),
      new THREE.TextureLoader().loadAsync('/brand/psy-glasses.webp'),
      sounds,
    ])
    if (this.disposed) {
      draco.dispose()
      this.disposeObject(gltf.scene)
      this.disposeObject(props.scene)
      return
    }
    symbol.colorSpace = THREE.SRGBColorSpace
    symbol.flipY = false
    symbol.needsUpdate = true
    this.mural = new Mural(logo, this.lite)
    this.mural.attach(this.camera, this.scene)
    this.scene.add(this.camera)
    this.build(gltf.scene, symbol)
    this.scene.add(gltf.scene)
    this.addBadge(glasses)
    this.addProps(props.scene)
    this.bar = new Bar(this.scene, this.sounds, () => this.startTrip())
    this.rack = new Rack(this.scene, symbol, this.sounds)
    this.faces = new Faces(this.scene, symbol)
    for (const interaction of this.manifest.interactions) {
      const proxy = new THREE.Mesh(
        new THREE.BoxGeometry(...interaction.size),
        new THREE.MeshBasicMaterial(),
      )
      proxy.position.fromArray(interaction.position)
      proxy.userData.interaction = interaction.id
      proxy.visible = false // Raycaster still tests it
      this.scene.add(proxy)
      this.rayObjects.push(proxy)
    }
    this.body.fromArray(this.manifest.spawn)
    this.poseCamera(0)
    this.callbacks.progress(100)
    this.animation = requestAnimationFrame(this.tick)
    // Hands can arrive after the room; sounds are already decoded.
    const loader = new GLTFLoader().setDRACOLoader(draco)
    const hands: [string, (model: THREE.Object3D) => void][] = [
      ['psy-hand', model => this.mural?.setHand(model)],
      ['psy-hand-press', model => this.hand.add('press', model)],
      ['psy-hand-grab', model => this.hand.add('grab', model)],
      ['psy-hand-bottle', model => this.bar?.setHand(model)],
    ]
    void Promise.all(hands.map(([name, use]) => loader.loadAsync(`/models/${name}.glb`)
      .then(({ scene }) => { if (this.disposed) this.disposeObject(scene); else use(scene) })
      .catch(cause => console.warn(`The hand "${name}" could not be loaded:`, cause))))
      .finally(() => draco.dispose())
  }

  /** Swap the exported materials for unlit ones and collect the moving parts. */
  private build(root: THREE.Group, symbol: THREE.Texture) {
    const anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    const materials = new Map<string, THREE.MeshBasicMaterial>()
    const meshes: THREE.Mesh[] = []
    root.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object) })
    for (const mesh of meshes) {
      const source = mesh.material as THREE.MeshStandardMaterial
      mesh.matrixAutoUpdate = true
      if (mesh.name === 'screen') {
        mesh.material = screenMaterial(symbol)
        this.addCasing(mesh)
      } else if (source.map) {
        const atlas = source.name
        source.map.anisotropy = anisotropy
        if (atlas === 'floor' && !this.lite) {
          this.addFloor(source.map)
          mesh.removeFromParent()
        } else {
          let material = materials.get(atlas)
          if (!material) {
            material = bakedMaterial(source.map, atlas === 'floor' ? 'moon' : survivors[atlas] ?? 'none', atlas === 'walls' || atlas === 'floor', {
              mural: atlas === 'walls', neon: atlas === 'walls' || atlas === 'north',
            })
            materials.set(atlas, material)
          }
          mesh.material = material
        }
      } else {
        mesh.material = new THREE.MeshBasicMaterial({ color: source.color, toneMapped: false })
      }
      if (mesh.name === 'mac') this.addCasing(mesh)
      if (mesh.name === 'shutter') this.addGate(mesh)
      source.dispose()
      if (mesh.name.startsWith('eq-')) {
        const [, row, column] = mesh.name.split('-').map(Number)
        this.bars.push({ node: mesh, phase: row! * 2.1 + column! * 1.7, level: .12 })
      }
    }
    this.record = root.getObjectByName('record') ?? null
    // Closes the window opening from outside the wall
    const sky = new THREE.Mesh(new THREE.PlaneGeometry(1.9, 1.1), skyMaterial())
    sky.position.set(3.15, 2.55, -4.71)
    root.add(sky)
    this.addDisplay(this.bars.flatMap(({ node }) => node.name.startsWith('eq-2-') ? [node] : []))
    this.lockers = this.manifest!.lockers.flatMap(({ id, node, angle, handle, door }) => {
      const pivot = root.getObjectByName(node)
      return pivot ? [{ id, pivot, angle, handle: new THREE.Vector3(...handle), door, open: false, amount: 0, speed: 0, rattle: 0 }] : []
    })
    const music = this.manifest!.interactions.find(item => item.id === 'music')
    if (music) this.musicPosition.fromArray(music.position)
  }

  /** Which connected part each vertex belongs to. */
  private parts(geometry: THREE.BufferGeometry) {
    const index = geometry.getIndex()
    const parent = Int32Array.from({ length: geometry.getAttribute('position').count }, (_, i) => i)
    const root = (i: number) => { while (parent[i] !== i) i = parent[i] = parent[parent[i]!]!; return i }
    if (index) for (let i = 0; i < index.count; i += 3) {
      parent[root(index.getX(i + 1))] = root(index.getX(i))
      parent[root(index.getX(i + 2))] = root(index.getX(i))
    }
    return root
  }

  /** Split the slats from their rails and housing, and put the outside behind them. */
  private addGate(mesh: THREE.Mesh) {
    const position = mesh.geometry.getAttribute('position')
    const index = mesh.geometry.getIndex()
    if (!index) return
    const root = this.parts(mesh.geometry)
    const fixed = new Set<number>()
    for (let i = 0; i < position.count; i++) {
      if (Math.abs(position.getX(i)) > 1.365 || position.getY(i) > 2.56 || position.getZ(i) < 4.42) fixed.add(root(i))
    }
    const rails: number[] = [], slats: number[] = []
    for (let i = 0; i < index.count; i += 3) {
      (fixed.has(root(index.getX(i))) ? rails : slats).push(index.getX(i), index.getX(i + 1), index.getX(i + 2))
    }
    const geometry = mesh.geometry.clone()
    geometry.setIndex(slats)
    mesh.geometry.setIndex(rails)
    // The slats disappear into the housing instead of climbing the wall
    const material = (mesh.material as THREE.MeshBasicMaterial)
    material.clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.72)]
    const railMaterial = bakedMaterial(material.map!, 'none', false)
    const curtain = new THREE.Mesh(geometry, material)
    curtain.frustumCulled = false
    mesh.material = railMaterial
    const outside = new THREE.Mesh(new THREE.PlaneGeometry(2.72, 2.62), outsideMaterial())
    outside.position.set(0, 1.31, 4.494)
    outside.rotation.y = Math.PI
    outside.visible = false
    mesh.parent!.add(curtain, outside)
    this.gate = { slats: curtain, outside, time: (outside.material as THREE.ShaderMaterial).uniforms.uTime as THREE.IUniform<number>, open: false, amount: 0 }
  }

  /** Bar table, handle of the shutter, and the shadows they add to a room that was baked without them. */
  private addProps(root: THREE.Object3D) {
    const meshes: THREE.Mesh[] = []
    root.traverse(object => { if (object instanceof THREE.Mesh) meshes.push(object) })
    let material: THREE.MeshBasicMaterial | null = null
    for (const mesh of meshes) {
      const source = mesh.material as THREE.MeshStandardMaterial
      const map = source.map!
      map.anisotropy = 4
      if (mesh.name.startsWith('shadow')) {
        mesh.material = new THREE.MeshBasicMaterial({ map, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true })
        mesh.renderOrder = -1
      } else {
        // Baked with the lamp on
        material ??= bakedMaterial(map, 'none', false, { lamp: false })
        mesh.material = material
      }
      if (mesh.name === 'handle' && this.gate) {
        mesh.material = bakedMaterial(map, 'none', false)
        ;(mesh.material as THREE.MeshBasicMaterial).clippingPlanes = [new THREE.Plane(new THREE.Vector3(0, -1, 0), 2.72)]
        this.gate.slats.add(mesh)
      } else this.scene.add(mesh)
      source.dispose()
    }
  }

  private startTrip() {
    this.trip.start()
    // The faces tease quietly, one at a time and each time in another order
    const names = THREE.MathUtils.randInt(0, 2)
    this.laughs = [2.3, 4.6, 6.7].map((at, i) => ({ at: at + Math.random() * .5, name: LAUGHS[(names + i) % 3]! }))
    if (!this.composer) { this.composer = this.makeComposer(); this.resize() }
  }

  /** Remember the resting shape of the Macintosh, leaving out keyboard, mouse and cable. */
  private addCasing(mesh: THREE.Mesh) {
    const position = mesh.geometry.getAttribute('position')
    const rest = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) rest.set([position.getX(i), position.getY(i), position.getZ(i)], i * 3)
    const root = this.parts(mesh.geometry)
    // Every part of the case ends behind its front plate and left of the mouse.
    const screen = this.manifest!.screen
    const front = screen.position[2] + .024, side = screen.position[0] + .19
    const outside = new Set<number>()
    for (let i = 0; i < position.count; i++) if (rest[i * 3]! > side || rest[i * 3 + 2]! > front) outside.add(root(i))
    const moves = Uint8Array.from({ length: position.count }, (_, i) => Number(!outside.has(root(i))))
    mesh.geometry.setAttribute('position', new THREE.BufferAttribute(rest.slice(), 3))
    mesh.frustumCulled = false
    this.casing.push({ mesh, rest, moves })
  }

  /** The official glasses, printed on the front plate of the Macintosh. */
  private addBadge(map: THREE.Texture) {
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = Math.min(8, this.renderer.capabilities.getMaxAnisotropy())
    const material = bakedMaterial(map, 'none', false)
    // Ink takes the light of the plastic around it
    material.color.setRGB(.60, .55, .46)
    material.transparent = true
    material.depthWrite = false
    const width = .034
    this.badge = new THREE.Mesh(new THREE.PlaneGeometry(width, width * 55.77 / 128.32), material)
    this.badge.position.set(-.1325, .8776, -3.8612)
    this.badge.rotation.x = this.manifest!.screen.tilt
    this.scene.add(this.badge)
  }

  /** Where the open computer sits in the window, in CSS pixels, and the glass size that needs in metres. */
  private layout() {
    const width = this.host.clientWidth, height = this.host.clientHeight
    const edge = THREE.MathUtils.clamp(Math.min(width, height) * .07, 16, 52)
    const bottom = Math.max(edge, 48) // Room for the Esc key
    const scale = edge / CASING
    const page = { width: Math.round(width - edge * 2), height: Math.round(height - edge - bottom) }
    return { edge, bottom, scale, page, glass: { width: page.width / scale, height: page.height / scale } }
  }

  private glass() {
    const { width, height } = this.manifest!.screen
    const { glass } = this.layout()
    return { width: THREE.MathUtils.lerp(width, glass.width, this.fit), height: THREE.MathUtils.lerp(height, glass.height, this.fit) }
  }

  /** The glass grows upwards from its lower edge, so the desk never covers it. */
  private glassCenter(height: number) {
    const { position, tilt, height: rest } = this.manifest!.screen
    const rise = (height - rest) / 2
    return new THREE.Vector3(position[0], position[1] + Math.cos(tilt) * rise, position[2] + Math.sin(tilt) * rise)
  }

  /**
   * Nine-slice the casing in 3D: the glass takes the proportions of the window
   * while the frame around it keeps its real thickness.
   */
  private stretch(fit: number) {
    if (fit === this.fit) return
    this.fit = fit
    const { position: center, tilt, width: w, height: h } = this.manifest!.screen
    const { width, height } = this.glass()
    const cos = Math.cos(tilt), sin = Math.sin(tilt)
    const growX = (width - w) / 2, growY = height - h
    // Keeps its size and its distance to the corner
    if (this.badge) this.badge.position.x = -.1325 - growX
    for (const { mesh, rest, moves } of this.casing) {
      const attribute = mesh.geometry.getAttribute('position') as THREE.BufferAttribute
      const array = attribute.array as Float32Array
      for (let i = 0; i < moves.length; i++) {
        if (!moves[i]) continue
        const x = rest[i * 3]! - center[0]
        const y = (rest[i * 3 + 1]! - center[1]) * cos + (rest[i * 3 + 2]! - center[2]) * sin
        const rise = THREE.MathUtils.clamp(y / h + .5, 0, 1) * growY
        array[i * 3] = rest[i * 3]! + THREE.MathUtils.clamp(x / (w / 2), -1, 1) * growX
        array[i * 3 + 1] = rest[i * 3 + 1]! + rise * cos
        array[i * 3 + 2] = rest[i * 3 + 2]! + rise * sin
      }
      attribute.needsUpdate = true
      if (mesh.material instanceof THREE.ShaderMaterial) mesh.material.uniforms.uAspect!.value = width / height
    }
  }

  private addFloor(map: THREE.Texture) {
    const floor = new Reflector(new THREE.PlaneGeometry(9.4, 9.4), {
      textureWidth: 1024, textureHeight: 640, clipBias: .001, multisample: 0, shader: floorShader,
    })
    const material = floor.material as THREE.ShaderMaterial
    material.uniforms.uMap!.value = map
    material.uniforms.uPower = roomUniforms.uPower
    material.uniforms.uDetail = roomUniforms.uDetail
    material.uniforms.uGate = roomUniforms.uGate
    material.uniforms.uTint = roomUniforms.uTint
    material.uniforms.uLamp = roomUniforms.uLamp
    floor.rotation.x = -Math.PI / 2
    this.scene.add(floor)
    this.floor = floor
  }

  /** The visitor is already inside: hand over control and let the light fail once. */
  enter() {
    this.start(false)
    this.playPower(this.reduced.matches ? calmBlackout : blackout)
  }

  setMusic(state: MusicState, title = '') {
    if (state !== this.music) {
      const at = this.musicPosition
      if (state === 'tuning' || state === 'off') this.sounds.play('switch', { at, gain: .8 })
      if (state === 'tuning') this.tuning = this.sounds.play('tuning', { at, gain: .55, delay: .12 })
      else { this.tuning?.stop(state === 'on' ? .9 : .12); this.tuning = null }
    }
    this.music = state
    this.playing = state === 'on'
    if (this.display) {
      const text = state === 'tuning' ? 'TUNING IN' : state === 'on' ? title : ''
      if (text !== this.display.text) this.display.since = performance.now()
      this.display.text = text
      this.display.mesh.visible = !!text
      for (const bar of this.display.bars) bar.visible = !text
    }
    if (this.current?.id === 'music') this.current = null // Refresh its label
  }

  /** Text on the top window of the sound system, over its equalizer. */
  private addDisplay(bars: THREE.Object3D[]) {
    const context = document.createElement('canvas').getContext('2d')
    if (!bars.length || !context) return
    context.canvas.width = 512
    context.canvas.height = 128
    const texture = new THREE.CanvasTexture(context.canvas)
    texture.colorSpace = THREE.SRGBColorSpace
    texture.anisotropy = 4
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(.3, .075), new THREE.MeshBasicMaterial({ map: texture, toneMapped: false }))
    const box = new THREE.Box3()
    for (const bar of bars) box.expandByPoint(bar.position)
    box.getCenter(mesh.position)
    mesh.position.x = box.max.x + .007
    mesh.position.y = box.min.y + .031
    mesh.rotation.y = Math.PI / 2
    mesh.visible = false
    bars[0]!.parent!.add(mesh)
    this.display = { mesh, context, texture, bars, text: '', since: 0, drawn: '' }
  }

  private drawDisplay(time: number) {
    const display = this.display
    if (!display?.text) return
    const { context, text } = display
    const { width, height } = context.canvas
    const at = Math.max(0, time - display.since) / 1000
    const still = this.reduced.matches
    context.font = '600 60px "JetBrains Mono", ui-monospace, monospace'
    const tuning = this.music === 'tuning'
    const dots = tuning ? '.'.repeat(still ? 3 : Math.floor(at * 2.5) % 4) : ''
    const length = context.measureText(text).width
    // Long titles scroll after a short pause
    const loop = length + 120
    const shift = !tuning && !still && length > width - 48 ? Math.round(Math.max(0, at - 1.5) * 70 % loop) : 0
    const state = text + dots + shift
    if (state === display.drawn) return
    display.drawn = state
    context.fillStyle = '#07040f'
    context.fillRect(0, 0, width, height)
    context.fillStyle = '#FDE53B'
    context.textBaseline = 'middle'
    context.fillText(text + dots, 24 - shift, height / 2 + 3)
    if (shift) context.fillText(text, 24 - shift + loop, height / 2 + 3)
    display.texture.needsUpdate = true
  }

  /** 1 next to the speakers, fading with distance. */
  musicLevel() {
    const distance = this.camera.position.distanceTo(this.musicPosition)
    return THREE.MathUtils.clamp(1.15 - distance * .11, .25, 1)
  }

  toggleLocker(id: InteractionId) {
    const locker = this.lockers.find(item => item.id === id)
    if (!locker) return
    const at = this.handle(locker)
    if (!locker.angle) {
      locker.rattle = 1
      this.sounds.play('locker-locked', { at, gain: .8 })
      return
    }
    locker.open = !locker.open
    if (locker.open) this.sounds.play('locker-open', { at, gain: .8 })
    const front = this.manifest!.lockerFront
    const { x, z } = this.body
    // Make room for the swinging door instead of passing it through the visitor.
    if (locker.open && x > front.x && z > front.minZ && z < front.maxZ) {
      this.stepBack = front.x
      this.sounds.step(true, .1, .12)
      this.sounds.step(false, 0, .46)
    }
    this.current = null
  }

  start(lock = false) {
    if (!this.manifest || this.mode === 'approach') return
    this.mode = 'explore'
    this.relock = false
    this.renderer.domElement.focus({ preventScroll: true })
    if (lock) {
      try {
        const request = this.renderer.domElement.requestPointerLock()
        if (request) void request.catch(() => this.callbacks.lock(false))
      } catch { this.callbacks.lock(false) }
    }
  }

  /** Analog walking from the on-screen stick: x right, y forward, both -1 to 1. */
  setStick(x: number, y: number) { this.stick.set(x, y) }

  private halt() {
    this.keys.clear()
    this.stick.set(0, 0)
    this.velocity.set(0, 0)
    this.pressed = this.spraying = null
  }

  pause() {
    this.halt()
    if (this.mode === 'reach') { this.hand.hide(); this.bar?.cancel(); this.lookAt = this.approach = null; this.mode = 'explore' }
    if (this.mode === 'explore') this.mode = 'paused'
    this.unlock()
  }

  resume() { if (this.mode === 'paused') this.start(this.relock) }

  reset() {
    if (!this.manifest) return
    this.journey = null
    this.hideScreen()
    this.stopPainting()
    this.hand.hide()
    this.bar?.cancel()
    this.trip.stop()
    this.lookAt = this.approach = null
    this.stretch(0)
    this.halt()
    this.body.fromArray(this.manifest.spawn)
    this.yaw = this.aim.yaw = 0
    this.pitch = this.aim.pitch = -.05
    this.poseCamera(0)
    this.mode = 'explore'
    this.callbacks.target(null)
  }

  interact() {
    if (this.mode !== 'explore' || !this.current) return
    const { id, touch, tilt = 0 } = this.current
    const act = () => this.callbacks.interact(id)
    const locker = this.lockers.find(item => item.id === id)
    if (locker) {
      // The eyes go to the handle first, then to what is inside
      const inside = new THREE.Vector3(...this.current.position).setY(1.45)
      this.reachFor('grab', () => { this.lookAt = () => inside; act() }, {
        contact: () => this.handle(locker),
        turn: () => locker.pivot.rotation.y * .55,
        tilt: .12,
        // Let go once the door swings on its own; a locked one is shaken first
        release: seconds => !locker.angle ? seconds > .62 : locker.open ? locker.amount > .52 : locker.amount < .42,
      })
    } else if (touch) {
      const point = new THREE.Vector3(...touch)
      const computer = id === 'computer'
      this.reachFor('press', () => {
        if (computer) this.sounds.play('key', { at: point, gain: .9 })
        else act()
      }, { contact: () => point.clone(), tilt, release: seconds => seconds > .2, after: computer ? act : undefined })
    } else if (id === 'gate') {
      // Lifted by its handle, pulled down by its lower edge; it finishes on its own
      const gate = this.gate!
      const lift = !gate.open
      const side = THREE.MathUtils.clamp(this.body.x, -1, 1)
      const point = new THREE.Vector3()
      this.reachFor('grab', act, {
        contact: () => lift ? point.set(.03, .91 + gate.slats.position.y, 4.386) : point.set(side, .02 + gate.slats.position.y, 4.44),
        // The forearm always comes from the shoulder, below the eyes
        tilt: () => -.45 - Math.atan2(point.y - 1.38, Math.abs(point.z - this.body.z)),
        roll: Math.PI / 2,
        release: () => lift ? gate.slats.position.y > .86 : gate.slats.position.y < 1.25,
      }, lift ? .74 : .52)
    } else if (id === 'bottle') {
      const { bar } = this
      if (!bar || bar.isEmpty) return
      this.reachFor(null, () => { if (this.reduced.matches) bar.drinkNow(); else bar.start(this.camera.position) }, {
        contact: () => bar.bottle.clone().setY(bar.bottle.y + bar.tilt * .95), tilt: 0, release: () => true,
      }, .56)
    } else if (id === 'rack') {
      const { rack } = this
      if (!rack) return
      this.reachFor('press', () => rack.next(this.reduced.matches), { contact: () => rack.button.clone(), tilt: .1, release: seconds => seconds > .2 })
    } else act() // The spray cans already bring their own hand and camera
  }

  /** Walk up to the object while looking at it, then let the hand do it. The action happens on contact. */
  private reachFor(pose: HandPose | null, act: () => void, gesture: Omit<Gesture, 'pose' | 'act'>, distance = .6) {
    const station = this.current!
    if (this.reduced.matches) {
      act()
      gesture.after?.()
      return
    }
    this.mode = 'reach'
    this.velocity.set(0, 0)
    this.current = null
    this.callbacks.target(null)
    this.lookAt = gesture.contact
    const from = new THREE.Vector2(this.body.x, this.body.z)
    const to = this.standBy(station, gesture.contact(), distance)
    this.approach = {
      from, to, time: 0, duration: .3 + from.distanceTo(to) / 2.9,
      arrive: () => {
        if (pose && this.hand.has(pose)) this.hand.start({ ...gesture, pose, act })
        else { act(); gesture.after?.() }
      },
    }
  }

  /** Free spot in front of a station, on the visitor's side when possible. */
  private standBy({ position }: Interaction, contact: THREE.Vector3, distance: number) {
    // Every station has its back to the nearest wall
    const facing = Math.abs(position[0]) > Math.abs(position[2])
      ? Math.atan2(0, -Math.sign(position[0]))
      : Math.atan2(-Math.sign(position[2]), 0)
    const side = Math.atan2(this.body.z - contact.z, this.body.x - contact.x) - facing
    const angle = THREE.MathUtils.clamp(Math.atan2(Math.sin(side), Math.cos(side)), -.45, .45)
    for (let far = distance; far < distance + .7; far += .05) for (const turn of [angle, 0, -angle]) {
      const x = contact.x + Math.cos(facing + turn) * far, z = contact.z + Math.sin(facing + turn) * far
      if (!this.blocked(x, z)) return new THREE.Vector2(x, z)
    }
    return new THREE.Vector2(this.body.x, this.body.z)
  }

  private animateReach(time: number, dt: number) {
    const { approach, body } = this
    if (approach) {
      approach.time += dt
      const t = Math.min(approach.time / approach.duration, 1)
      const { x, z } = body
      const at = approach.from.clone().lerp(approach.to, t * t * (3 - 2 * t))
      body.x = at.x
      body.z = at.y
      const walked = Math.hypot(body.x - x, body.z - z)
      this.stride(walked, dt ? walked / dt : 0, dt)
      // The arm starts to rise on the last step
      if (approach.arrive && t > .84) {
        const { arrive } = approach
        approach.arrive = null
        arrive()
      }
      if (t === 1) this.approach = null
    } else this.stride(0, 0, dt)

    const contact = this.lookAt?.()
    if (contact) {
      // Turn only as much as needed to have it in view
      const away = new THREE.Vector2(body.x - contact.x, body.z - contact.z)
      const yaw = Math.atan2(away.x, away.y)
      const off = Math.atan2(Math.sin(this.yaw - yaw), Math.cos(this.yaw - yaw))
      const pitch = Math.atan2(contact.y - EYE, away.length())
      this.yaw = THREE.MathUtils.damp(this.yaw, this.yaw - off + THREE.MathUtils.clamp(off, -.16, .16), 6, dt)
      this.pitch = THREE.MathUtils.damp(this.pitch, THREE.MathUtils.clamp(this.pitch, pitch - .05, pitch + .24), 6, dt)
    }
    this.poseCamera(time)
    if (!this.approach && !this.hand.active && !this.bar?.active && this.mode === 'reach') {
      this.lookAt = null
      this.aim.yaw = this.yaw
      this.aim.pitch = this.pitch
      this.mode = 'explore'
    }
  }

  private handle(locker: Locker) {
    locker.pivot.updateWorldMatrix(true, false)
    return locker.pivot.localToWorld(locker.handle.clone())
  }

  openComputer() {
    if (!this.manifest || this.mode === 'approach' || this.mode === 'screen') return
    this.lookAt = this.approach = null
    this.trip.stop()
    this.halt()
    this.unlock()
    this.current = null
    this.callbacks.target(null)
    this.opening = true
    this.mountScreen()
    const { to, rotation } = this.screenView()
    this.travel(to, rotation, 1, () => {
      this.mode = 'screen'
      this.showScreen()
      this.callbacks.screen(true)
    })
  }

  /** Pick up a can and face the wall. Once the logo is finished, the same action cleans the wall. */
  paint() {
    if (!this.mural || this.mode !== 'explore') return
    this.current = null
    if (this.mural.complete) { this.mural.clean(); return }
    this.halt()
    this.unlock()
    this.callbacks.target(null)
    this.painting = true
    // In time with the hand, that shakes the can once it is in view
    if (!this.reduced.matches) this.sounds.play('shake', { gain: .5, delay: 1.02 })
    this.callbacks.paint('on')
    const { to, rotation } = this.muralView()
    this.travel(to, rotation, 0, () => {
      this.mode = 'paint'
      this.sway.set(0, 0)
      this.pointer.set(0, 0)
      this.mural?.show(true)
      this.renderer.domElement.style.cursor = 'crosshair'
    }, 900)
  }

  /** Far enough to see the whole logo. */
  private muralView() {
    const { center, width } = this.mural!
    const half = Math.tan(THREE.MathUtils.degToRad(this.baseFov / 2)) * this.camera.aspect
    const distance = THREE.MathUtils.clamp(width * 1.14 / (2 * half), 2.5, 6.5)
    return {
      to: new THREE.Vector3(center.x - distance, EYE, center.z),
      rotation: new THREE.Quaternion().setFromEuler(new THREE.Euler(0, -Math.PI / 2, 0, 'YXZ')),
    }
  }

  private stopPainting() {
    if (!this.painting) return false
    this.painting = false
    this.hiss?.stop(.08)
    this.hiss = null
    this.spraying = null
    this.pressed = null
    this.journey = null
    this.mural?.show(false)
    this.renderer.domElement.style.cursor = 'grab'
    this.callbacks.paint('off')
    return true
  }

  putCanDown() {
    if (!this.stopPainting()) return
    this.returnToBody()
  }

  private animatePaint(time: number, dt: number) {
    if (!this.mural) return
    const still = this.reduced.matches
    if (!still) {
      this.sway.lerp(this.pointer, 1 - Math.exp(-3 * dt))
      this.camera.rotation.set(this.sway.y * .03, -Math.PI / 2 - this.sway.x * .05, 0)
    }
    this.camera.updateMatrixWorld()
    this.raycaster.setFromCamera(this.pointer, this.camera)
    const { origin, direction } = this.raycaster.ray
    const aim = origin.clone().addScaledVector(direction, (this.mural.center.x - origin.x) / Math.max(direction.x, .05))
    // A short tap may still become "paint it all": wait before spraying
    const held = !!this.spraying && (!this.spraying.still || time - this.spraying.at > 260)
    if (this.mural.update(time, dt, aim, held, this.camera, still)) this.callbacks.paint('done')
    if (this.mural.spraying && !this.hiss) this.hiss = this.sounds.play('spray', { gain: .42, loop: true, pan: .12 })
    else if (!this.mural.spraying && this.hiss) { this.hiss.stop(.1); this.hiss = null }
  }

  /** Camera pose where the stretched casing frames the whole window. */
  private screenView() {
    const { edge, bottom, scale, glass } = this.layout()
    const focal = this.host.clientHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.baseFov / 2)))
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.manifest!.screen.tilt, 0, 0))
    const to = new THREE.Vector3(0, (edge - bottom) / 2 / scale, focal / scale).applyQuaternion(rotation).add(this.glassCenter(glass.height))
    return { to, rotation }
  }

  closeComputer() {
    if (!this.opening) return
    if (this.mode === 'screen') this.sounds.play('screen-off', { gain: .7 })
    this.opening = false
    this.journey = null
    this.hideScreen()
    this.callbacks.screen(false)
    this.returnToBody()
  }

  private returnToBody() {
    const rotation = new THREE.Quaternion().setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, 'YXZ'))
    this.travel(this.body, rotation, 0, () => {
      this.gait.amount = this.gait.lean = this.gait.rush = 0
      this.mode = 'explore'
      this.start(this.relock)
    })
  }

  /** Load the page while the camera is still on its way. */
  private mountScreen() {
    if (!this.page) {
      const page = document.createElement('div')
      page.className = 'os-page'
      const frame = document.createElement('iframe')
      frame.src = '/desktop'
      frame.title = 'Psy Labs OS'
      frame.setAttribute('allow', 'fullscreen; autoplay; encrypted-media')
      // Same origin: Escape must leave the computer even while the page has focus.
      frame.addEventListener('load', () => {
        this.pageLoaded = true
        frame.contentWindow?.addEventListener('keydown', event => {
          if (event.key === 'Escape' && !event.defaultPrevented) this.closeComputer()
        })
      })
      const boot = document.createElement('div')
      boot.className = 'os-boot'
      boot.setAttribute('role', 'status')
      boot.innerHTML = '<img src="/isotipo_violeta.svg" alt="" /><p>Psy_OS</p><div class="os-boot-bar" aria-hidden="true"><span></span></div><span class="os-boot-label">Loading</span>'
      page.append(frame, boot)
      this.page = page
      this.frame = frame
      this.pageLayer.append(page)
    }
    this.sizePage()
    this.page.classList.remove('is-on', 'is-booting', 'is-ready')
    this.page.style.visibility = 'visible'
  }

  /** The page gets the real pixels of the glass, so phones receive their own layout. */
  private sizePage() {
    if (!this.page) return
    const { width, height } = this.layout().page
    Object.assign(this.page.style, { width: `${width}px`, height: `${height}px`, margin: `${-height / 2}px 0 0 ${-width / 2}px` })
  }

  /** Psy_OS starts up on the glass, for as long as the page needs and at least long enough to be seen. */
  private showScreen() {
    if (!this.page) return
    this.placePage()
    const first = !this.page.dataset.used
    this.page.dataset.used = 'true'
    const duration = first ? 2800 : 1500
    this.page.style.setProperty('--boot', `${duration}ms`)
    this.page.classList.add('is-on', 'is-booting')
    this.booting = this.sounds.play('boot', { gain: .6 })
    const started = performance.now()
    const finish = () => {
      if (!this.pageLoaded && performance.now() - started < 10000) {
        this.bootTimer = setTimeout(finish, 150)
        return
      }
      this.page?.classList.replace('is-booting', 'is-ready')
      this.booting?.stop(.6)
      this.frame?.focus({ preventScroll: true })
    }
    this.bootTimer = setTimeout(finish, duration)
  }

  private hideScreen() {
    clearTimeout(this.bootTimer)
    this.booting?.stop()
    this.booting = null
    this.opening = false
    if (!this.page) return
    this.page.style.visibility = 'hidden'
    this.page.classList.remove('is-on', 'is-booting', 'is-ready')
    this.frame?.blur()
  }

  /**
   * Glue the page to the Macintosh glass with one camera-relative transform.
   * CSS3DRenderer nests a plane behind the eye, which makes Chromium drop clicks on the page.
   */
  private placePage() {
    if (!this.page || !this.manifest || this.page.style.visibility === 'hidden') return
    const { tilt } = this.manifest.screen
    const { width, height } = this.glass()
    const focal = this.host.clientHeight / (2 * Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)))
    const scale = this.page.offsetWidth / width
    this.camera.updateMatrixWorld()
    const pose = new THREE.Matrix4().makeRotationX(tilt).setPosition(this.glassCenter(height)).premultiply(this.camera.matrixWorldInverse)
    const flip = new THREE.Matrix4().makeScale(1, -1, 1)
    const e = pose.premultiply(flip).multiply(flip).elements
    e[12]! *= scale
    e[13]! *= scale
    e[14] = e[14]! * scale + focal
    this.pageLayer.style.perspective = `${focal}px`
    this.page.style.transform = `matrix3d(${e.map(value => value.toFixed(6)).join()})`
  }

  private travel(to: THREE.Vector3, toRotation: THREE.Quaternion, toFit: number, done: () => void, duration = 1300) {
    this.mode = 'approach'
    if (this.reduced.matches) {
      this.camera.position.copy(to)
      this.camera.quaternion.copy(toRotation)
      this.stretch(toFit)
      done()
      return
    }
    this.journey = {
      from: this.camera.position.clone(), to: to.clone(),
      fromRotation: this.camera.quaternion.clone(), toRotation: toRotation.clone(),
      fromFit: this.fit, toFit,
      start: performance.now(), duration, done,
    }
  }

  private get locked() { return document.pointerLockElement === this.renderer.domElement }

  /** Give the mouse back for a panel or the computer, and remember to take it again. */
  private unlock() {
    if (!this.locked) return
    this.relock = true
    document.exitPointerLock()
  }

  private bind() {
    const options = { signal: this.abort.signal }
    const canvas = this.renderer.domElement
    window.addEventListener('keydown', event => {
      if (this.mode !== 'explore' && this.mode !== 'reach') return
      if (['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ShiftLeft', 'ShiftRight', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.code)) {
        event.preventDefault()
        this.keys.add(event.code)
      }
      if (event.code === 'KeyE' && !event.repeat) this.interact()
    }, options)
    window.addEventListener('keyup', event => this.keys.delete(event.code), options)
    window.addEventListener('blur', () => this.halt(), options)
    document.addEventListener('visibilitychange', () => this.halt(), options)
    document.addEventListener('pointerlockchange', () => {
      this.callbacks.lock(this.locked)
    }, options)
    const point = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect()
      this.pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, -(event.clientY - rect.top) / rect.height * 2 + 1)
    }
    canvas.addEventListener('pointerdown', event => {
      if (this.mode === 'paint' && this.pressed === null) {
        point(event)
        this.pressed = event.pointerId
        this.mural?.stopAuto()
        this.spraying = { x: event.clientX, y: event.clientY, at: performance.now(), still: true }
        try { canvas.setPointerCapture(event.pointerId) } catch { this.pressed = this.spraying = null }
        return
      }
      if (this.mode !== 'explore' || this.pressed !== null) return
      point(event)
      this.pressed = event.pointerId
      this.dragged = false
      this.previousPointer = { x: event.clientX, y: event.clientY }
      // The pointer may already be released on a quick tap
      try { if (!this.locked) canvas.setPointerCapture(event.pointerId) } catch { this.pressed = null }
      canvas.focus({ preventScroll: true })
    }, options)
    canvas.addEventListener('pointermove', event => {
      const locked = this.locked
      if (!locked && this.pressed !== null && event.pointerId !== this.pressed) return
      point(event)
      if (this.spraying && Math.hypot(event.clientX - this.spraying.x, event.clientY - this.spraying.y) > 8) this.spraying.still = false
      if (this.mode !== 'explore' || (!locked && this.pressed === null)) return
      const dx = locked ? event.movementX : event.clientX - this.previousPointer.x
      const dy = locked ? event.movementY : event.clientY - this.previousPointer.y
      // Browsers sometimes report one huge jump while the mouse is captured
      if (locked && Math.hypot(dx, dy) > 260) return
      if (!this.dragged && !locked && Math.hypot(dx, dy) < 4) return
      this.previousPointer = { x: event.clientX, y: event.clientY }
      this.dragged = true
      const speed = locked ? .0021 : event.pointerType === 'touch' ? .0058 : .0032
      this.aim.yaw -= dx * speed
      this.aim.pitch = THREE.MathUtils.clamp(this.aim.pitch - dy * speed, -1.25, 1.25)
    }, options)
    canvas.addEventListener('pointerup', event => {
      if (event.pointerId !== this.pressed) return
      this.pressed = null
      if (this.mode === 'paint') {
        // One click without moving: the hand paints the whole logo
        if (this.spraying?.still && performance.now() - this.spraying.at < 260) this.mural?.paintAll()
        this.spraying = null
        return
      }
      if (this.mode !== 'explore' || (this.dragged && !this.locked)) return
      if (this.locked) { this.interact(); return }
      this.detect(this.pointer)
      if (this.current) this.interact()
      else if (event.pointerType === 'mouse') this.start(true) // Like any first-person game
    }, options)
    canvas.addEventListener('pointercancel', () => { this.pressed = this.spraying = null }, options)
    canvas.addEventListener('webglcontextlost', event => {
      event.preventDefault()
      this.pause()
      this.callbacks.error('The 3D view was interrupted. Reload the room or enter the desktop directly.')
    }, options)
  }

  private resize() {
    const width = this.host.clientWidth
    const height = this.host.clientHeight
    if (!width || !height) return
    this.camera.aspect = width / height
    // Portrait screens would see a narrow slice: widen until ~48 degrees fit across
    const wide = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(24)) / this.camera.aspect))
    this.baseFov = this.camera.fov = THREE.MathUtils.clamp(wide, 54, 80)
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(width, height)
    this.composer?.setPixelRatio(this.renderer.getPixelRatio())
    this.composer?.setSize(width, height)
    this.idleFrames = 0
    if (this.mural && this.painting) {
      const { to } = this.muralView()
      if (this.journey) this.journey.to.copy(to)
      else this.camera.position.copy(to)
    }
    if (!this.manifest || !this.opening) return
    this.sizePage()
    const { to, rotation } = this.screenView()
    if (this.journey) this.journey.to.copy(to)
    else {
      this.fit = 0
      this.stretch(1)
      this.camera.position.copy(to)
      this.camera.quaternion.copy(rotation)
    }
  }

  private blocked(x: number, z: number) {
    if (!this.manifest) return true
    const radius = .23
    const bounds = this.manifest.bounds
    if (x < bounds.minX || x > bounds.maxX || z < bounds.minZ || z > bounds.maxZ) return true
    const doors = this.lockers.flatMap(locker => locker.open && locker.door ? [locker.door] : [])
    return [...this.manifest.colliders, ...doors].some(box =>
      x > box.minX - radius && x < box.maxX + radius &&
      z > box.minZ - radius && z < box.maxZ + radius,
    )
  }

  private move(time: number, dt: number) {
    const held = (...codes: string[]) => Number(codes.some(code => this.keys.has(code)))
    this.aim.yaw += (held('ArrowLeft') - held('ArrowRight')) * 1.9 * dt
    const input = new THREE.Vector2(
      held('KeyD') - held('KeyA') + this.stick.x,
      held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') + this.stick.y,
    )
    if (input.length() > 1) input.normalize()
    const running = held('ShiftLeft', 'ShiftRight') && input.y > 0
    // Nobody walks backwards or sideways as fast as forwards
    const speed = (running ? RUN : WALK) * (input.y < 0 ? .72 : 1 - Math.abs(input.x) * .14)
    const sin = Math.sin(this.yaw), cos = Math.cos(this.yaw)
    const moving = input.lengthSq() > 0
    const grip = moving ? 8 : 10
    this.velocity.x = THREE.MathUtils.damp(this.velocity.x, (cos * input.x - sin * input.y) * speed, grip, dt)
    this.velocity.y = THREE.MathUtils.damp(this.velocity.y, (-sin * input.x - cos * input.y) * speed, grip, dt)
    if (!moving && this.velocity.length() < .01) this.velocity.set(0, 0)

    // Each axis collides alone, so the visitor slides along walls and furniture
    const { body, velocity } = this
    const from = { x: body.x, z: body.z }
    const steps = Math.ceil(velocity.length() * dt / .05)
    for (let i = 0; i < steps; i++) {
      const dx = velocity.x * dt / steps, dz = velocity.y * dt / steps
      if (this.blocked(body.x + dx, body.z)) velocity.x = 0
      else body.x += dx
      if (this.blocked(body.x, body.z + dz)) velocity.y = 0
      else body.z += dz
    }

    // Footsteps follow the distance really walked, so they stop against a wall
    const walked = Math.hypot(body.x - from.x, body.z - from.z)
    const pace = dt ? walked / dt : 0
    const { gait } = this
    this.stride(walked, pace, dt)
    gait.lean = THREE.MathUtils.damp(gait.lean, cos * velocity.x - sin * velocity.y, 6, dt)
    gait.rush = THREE.MathUtils.damp(gait.rush, THREE.MathUtils.clamp((pace - WALK) / (RUN - WALK), 0, 1), 5, dt)
    const follow = this.locked ? 34 : 15
    this.yaw = THREE.MathUtils.damp(this.yaw, this.aim.yaw, follow, dt)
    this.pitch = THREE.MathUtils.damp(this.pitch, this.aim.pitch, follow, dt)
    this.poseCamera(time)
  }

  /** Swing of the walk and its footsteps, from the distance really covered. */
  private stride(walked: number, pace: number, dt: number) {
    const { gait } = this
    gait.phase += walked / STEP * Math.PI
    // The foot lands where the camera is at its lowest
    const footfalls = Math.floor(gait.phase / Math.PI + .5)
    if (footfalls !== this.footfalls) {
      this.footfalls = footfalls
      this.sounds.step(footfalls % 2 === 0, THREE.MathUtils.clamp((pace - 1.2) / (RUN - 1.2), 0, 1))
    }
    gait.amount = THREE.MathUtils.damp(gait.amount, Math.min(pace / WALK, 1.45), 7, dt)
  }

  /** Put the eyes on the body: footsteps, a slight lean, breathing, and a wider view when running. */
  private poseCamera(time: number) {
    const still = this.reduced.matches
    const { phase, amount, lean, rush } = this.gait
    const sway = still ? 0 : Math.sin(phase) * .013 * amount
    const bob = still ? 0 : Math.cos(phase * 2) * .017 * amount + Math.sin(time * .0013) * .0035
    this.camera.position.set(this.body.x + Math.cos(this.yaw) * sway, EYE + bob, this.body.z - Math.sin(this.yaw) * sway)
    this.camera.rotation.set(this.pitch, this.yaw, still ? 0 : -lean * .0055 - sway * .16)
    const fov = this.baseFov + (still ? 0 : rush * 5)
    if (Math.abs(fov - this.camera.fov) > .005) {
      this.camera.fov = fov
      this.camera.updateProjectionMatrix()
    }
  }

  /** Find what the visitor points at: the pointer, or the middle of the view when it is captured. */
  private detect(from?: THREE.Vector2) {
    if (!this.manifest) return
    const centered = this.locked || this.pressed !== null || matchMedia('(pointer: coarse)').matches
    this.raycaster.setFromCamera(from ?? (centered ? new THREE.Vector2(0, 0) : this.pointer), this.camera)
    const first = this.raycaster.intersectObjects(this.rayObjects, false)[0]
    const id = first?.object.userData.interaction as InteractionId | undefined
    const found = this.manifest.interactions.find(item => item.id === id)
    const target = found && first && first.distance <= this.manifest.reach ? found : null
    const open = !!(target?.id === 'music' ? this.music !== 'off' : target?.id === 'gate' ? this.gate?.open : target?.id === 'cans' ? this.mural?.complete : target?.id === 'bottle' ? this.bar?.isEmpty : target?.id === 'rack' ? this.rack?.last : this.lockers.find(locker => locker.id === target?.id)?.open)
    if (this.current?.id !== target?.id || open !== this.currentOpen) {
      this.current = target
      this.currentOpen = open
      this.callbacks.target(target && open && target.openLabel ? { ...target, label: target.openLabel } : target)
      this.renderer.domElement.style.cursor = target ? 'pointer' : 'grab'
    }
  }

  /** Drive the room light through keys of [seconds, power]. It starts from the current light. */
  private playPower(keys: [number, number][]) {
    this.power = { keys: keys.map(([at, value], i) => [at, i ? value : roomUniforms.uPower.value]), start: performance.now() }
  }

  private runPower(time: number) {
    if (!this.power) return
    const { keys, start } = this.power
    const at = Math.max(0, time - start) / 1000
    const next = keys.findIndex(key => key[0] > at)
    if (next === -1) {
      roomUniforms.uPower.value = keys[keys.length - 1]![1]
      this.power = null
      return
    }
    const a = keys[Math.max(0, next - 1)]!, b = keys[next]!
    roomUniforms.uPower.value = THREE.MathUtils.lerp(a[1], b[1], THREE.MathUtils.smoothstep(at, a[0], b[0]))
  }

  /**
   * Loose contact behind the L: long steady stretches, then a stutter and sometimes a dead second.
   * Each [seconds, level] is held in turn. Stutters never pass three flashes per second.
   */
  private flickerNeon(dt: number) {
    if (this.reduced.matches) { roomUniforms.uNeon.value = 1; return }
    if (!this.neon.length) {
      const random = THREE.MathUtils.randFloat
      this.neon.push([random(1.2, 4.2), 1])
      const dips = THREE.MathUtils.randInt(1, 3)
      for (let i = 0; i < dips; i++) this.neon.push([random(.05, .13), random(0, .35)], [random(.28, .42), random(.75, 1.12)])
      if (Math.random() < .5) this.neon.push([random(.5, 1.5), .04], [.07, .6], [.34, .12], [.09, 1.25])
    }
    const step = this.neon[0]!
    step[0] -= dt
    // The dying tube hums a little instead of holding a perfect level
    roomUniforms.uNeon.value = THREE.MathUtils.damp(roomUniforms.uNeon.value, step[1] * THREE.MathUtils.randFloat(.96, 1.02), 55, dt)
    if (step[0] <= 0) this.neon.shift()
  }

  toggleGate() {
    if (!this.gate) return
    this.gate.open = !this.gate.open
    if (this.gate.open) this.playPower(this.reduced.matches ? [[0, 1], [1.6, 0]] : powerDown)
    this.current = null // Refresh its label
    // The recording lasts as long as the whole way
    const { open, amount } = this.gate
    this.rolling?.stop(.08)
    this.rolling = this.reduced.matches ? null : this.sounds.play('gate', { at: GATE, gain: .85, rate: open ? 1 : .94, from: (open ? amount : 1 - amount) * GATE_SECONDS })
  }

  private animateGate(time: number, dt: number) {
    const { gate } = this
    if (!gate) return
    const target = Number(gate.open)
    const still = this.reduced.matches
    if (gate.amount !== target) {
      const step = still ? 1 : dt / GATE_SECONDS
      gate.amount = THREE.MathUtils.clamp(gate.amount + Math.sign(target - gate.amount) * step, 0, 1)
      // The light returns once the shutter touches the floor
      if (gate.amount === 0) this.playPower(still ? [[0, 0], [1.6, 1]] : powerUp)
      if (gate.amount === target) {
        this.sounds.play('gate-slam', target ? { at: GATE, gain: .3, rate: 1.3 } : { at: GATE, gain: .95 })
        this.rolling?.stop(.12)
        this.rolling = null
      }
      const eased = THREE.MathUtils.smoothstep(gate.amount, 0, 1)
      const moving = gate.amount > 0 && gate.amount < 1 && !still
      gate.slats.position.set(moving ? Math.sin(time * .09) * .0016 : 0, eased * GATE_TRAVEL, 0)
      gate.outside.visible = gate.amount > 0
      roomUniforms.uGate.value = eased
    }
    if (gate.outside.visible && !still) gate.time.value += dt
  }

  private animateParts(time: number, dt: number) {
    const still = this.reduced.matches
    for (const locker of this.lockers) {
      if (still) {
        if (locker.amount && !locker.open) this.sounds.play('locker-close', { at: this.handle(locker), gain: .8 })
        locker.amount = Number(locker.open)
        locker.speed = 0
      } else if (locker.open || locker.amount) {
        // The door has weight: it starts slowly, and closing it ends in a slam against the frame
        const goal = locker.open ? 1 : -.08
        locker.speed += ((goal - locker.amount) * 30 - locker.speed * 10.5) * dt
        locker.amount += locker.speed * dt
        if (locker.amount <= 0 && !locker.open) {
          if (locker.speed < -.05) this.sounds.play('locker-close', { at: this.handle(locker), gain: .85 })
          locker.amount = locker.speed = 0
        }
      }
      locker.rattle = Math.max(0, locker.rattle - dt * 2.4)
      locker.pivot.rotation.y = locker.angle * locker.amount - (still ? 0 : Math.abs(Math.sin(locker.rattle * 16)) * .022 * locker.rattle)
    }
    for (const bar of this.bars) {
      const wave = .5 + .28 * Math.sin(time * .0052 + bar.phase) + .22 * Math.sin(time * .0091 + bar.phase * 2.3)
      bar.level = THREE.MathUtils.damp(bar.level, this.playing ? (still ? .6 : .2 + wave) : .12, 9, dt)
      bar.node.scale.y = bar.level
    }
    this.drawDisplay(time)
    if (this.record && this.playing && !still) this.record.rotation.y -= dt * 3.49 // 33 rpm
    if (this.stepBack !== null) {
      const position = this.body
      position.x = still ? this.stepBack : THREE.MathUtils.damp(position.x, this.stepBack - .02, 5, dt)
      if (position.x <= this.stepBack) this.stepBack = null
    }
  }

  private tick = (time: number) => {
    if (this.disposed) return
    const dt = this.previousTime ? Math.min((time - this.previousTime) / 1000, .05) : 0
    this.previousTime = time
    this.runPower(time)
    this.animateGate(time, dt)
    this.flickerNeon(dt)
    if (!this.reduced.matches) roomUniforms.uTime.value += dt
    roomUniforms.uFace.value = THREE.MathUtils.clamp(roomUniforms.uFace.value + (this.opening ? -dt / .7 : dt / 1.2), 0, 1)
    this.animateParts(time, dt)
    if (this.mode === 'explore') { this.move(time, dt); this.detect() }
    if (this.mode === 'reach') this.animateReach(time, dt)
    if (this.mode === 'paint') this.animatePaint(time, dt)
    if (this.journey) {
      const journey = this.journey
      const t = Math.min((time - journey.start) / journey.duration, 1)
      const ease = t < .5 ? 4 * t ** 3 : 1 - (2 - 2 * t) ** 3 / 2
      this.camera.position.lerpVectors(journey.from, journey.to, ease)
      this.camera.quaternion.slerpQuaternions(journey.fromRotation, journey.toRotation, ease)
      this.stretch(THREE.MathUtils.lerp(journey.fromFit, journey.toFit, ease))
      this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, this.baseFov, ease)
      this.camera.updateProjectionMatrix()
      if (t === 1) { this.journey = null; journey.done() }
    }
    this.hand.update(dt, this.camera)
    this.bar?.update(dt, this.camera)
    this.rack?.update(dt)
    this.trip.update(dt)
    roomUniforms.uLamp.value = THREE.MathUtils.lerp(.6, 1, roomUniforms.uPower.value)
    const { amount, time: seconds } = this.trip
    this.tripPass.set(amount, seconds, dt, this.reduced.matches)
    // The faces surface once the room is already moving
    this.faces?.update(THREE.MathUtils.smoothstep(amount, .45, 1), seconds, this.camera, this.reduced.matches)
    this.sounds.dream(amount)
    if (this.trip.leaving) {
      this.laughs = []
      this.laughing?.stop(.3)
      this.laughing = null
    } else if (this.laughs[0] && seconds > this.laughs[0].at) {
      const { name } = this.laughs.shift()!
      this.laughing = this.sounds.play(name, { at: this.faces?.somewhere(this.camera), gain: .8, rate: THREE.MathUtils.randFloat(.95, 1.05) })
    }
    this.sounds.listen(this.camera)
    // Nothing moves behind the open computer: keep the last picture and leave the GPU to the page
    this.idleFrames = this.mode === 'screen' && !this.power && !amount ? this.idleFrames + 1 : 0
    if (this.idleFrames < 3) {
      if (this.composer && (!this.lite || amount)) this.composer.render(dt)
      else this.renderer.render(this.scene, this.camera)
      this.placePage()
    }
    this.animation = requestAnimationFrame(this.tick)
  }

  private disposeObject(root: THREE.Object3D) {
    const materials = new Set<THREE.Material>()
    const geometries = new Set<THREE.BufferGeometry>()
    root.traverse(object => {
      if (object instanceof THREE.Mesh) {
        geometries.add(object.geometry)
        const list: THREE.Material[] = Array.isArray(object.material) ? object.material : [object.material]
        list.forEach(material => materials.add(material))
      }
    })
    geometries.forEach(geometry => geometry.dispose())
    materials.forEach(material => {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose()
      if (material instanceof THREE.ShaderMaterial) for (const uniform of Object.values(material.uniforms)) if (uniform.value instanceof THREE.Texture) uniform.value.dispose()
      material.dispose()
    })
  }

  dispose() {
    this.sounds.dispose()
    this.disposed = true
    cancelAnimationFrame(this.animation)
    this.unlock()
    this.abort.abort()
    this.observer.disconnect()
    this.reduced.removeEventListener('change', this.onReducedMotion)
    this.disposeObject(this.scene)
    this.floor?.dispose()
    this.composer?.passes.forEach(pass => pass.dispose())
    this.composer?.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
    clearTimeout(this.bootTimer)
    this.pageLayer.remove()
    this.page = this.frame = null
  }
}
