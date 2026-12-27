import * as THREE from 'three'
import { bakedMaterial, roomUniforms } from './shaders'

/** The free part of the east wall, in metres: z runs to the visitor's right. */
const WALL = { x: 4.5, z: .08, y: .15, width: 4.34, height: 3.2 }
const LOGO = { z: 2.25, y: 1.8, width: 3.7 }
const RADIUS = .17
const AUTO_SECONDS = 6.5
const PARTICLES = 170

/** Paint on the wall, the hand that sprays it and the mist in between. */
export class Mural {
  readonly center = new THREE.Vector3(WALL.x, LOGO.y, LOGO.z)
  readonly width = LOGO.width
  complete = false
  private readonly height: number
  private readonly context: CanvasRenderingContext2D
  private readonly texture: THREE.CanvasTexture
  private readonly dab: HTMLCanvasElement
  private readonly scale: number
  private readonly cells: { z: number; y: number; done: boolean }[] = []
  private readonly hand = new THREE.Group()
  private readonly nozzle = new THREE.Object3D()
  private readonly mist: THREE.Points
  private readonly drops: { from: THREE.Vector3; to: THREE.Vector3; age: number; life: number }[] = []
  private nextDrop = 0
  private last: THREE.Vector2 | null = null
  private auto = -1
  private finish = -1
  private raise = 0
  private since = 0
  private recoil = 0

  constructor(logo: THREE.Texture, lite: boolean) {
    const image = logo.image as HTMLImageElement
    this.height = LOGO.width * image.height / image.width
    const canvas = document.createElement('canvas')
    canvas.width = lite ? 512 : 768
    canvas.height = Math.round(canvas.width * WALL.height / WALL.width)
    this.scale = canvas.width / WALL.width
    // Kept in main memory: it is uploaded on every frame of painting
    this.context = canvas.getContext('2d', { willReadFrequently: true })!
    this.texture = new THREE.CanvasTexture(canvas)
    this.texture.generateMipmaps = false
    this.texture.minFilter = THREE.LinearFilter
    this.dab = this.makeDab()
    this.clean()

    logo.colorSpace = THREE.SRGBColorSpace
    logo.anisotropy = 8
    roomUniforms.uLogo.value = logo
    roomUniforms.uPaint.value = this.texture
    roomUniforms.uWall.value.set(WALL.z, WALL.y, WALL.width, WALL.height)
    roomUniforms.uMural.value.set(LOGO.z - LOGO.width / 2, LOGO.y - this.height / 2, LOGO.width, this.height)
    this.findCells(image)

    this.nozzle.position.set(0, .179, -.012)
    this.hand.add(this.nozzle)
    this.hand.visible = false
    this.mist = this.makeMist()
  }

  attach(camera: THREE.Camera, scene: THREE.Scene) {
    camera.add(this.hand)
    scene.add(this.mist)
  }

  setHand(model: THREE.Object3D) {
    model.traverse(object => {
      if (!(object instanceof THREE.Mesh)) return
      const source = object.material as THREE.MeshStandardMaterial
      if (source.map) object.material = bakedMaterial(source.map, 'none', false)
      object.frustumCulled = false
      source.dispose()
    })
    this.hand.add(model)
  }

  /** Soft disc with a grainy edge, the footprint of one short burst. */
  private makeDab() {
    const size = Math.ceil(RADIUS * 2.6 * this.scale)
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = size
    const context = canvas.getContext('2d')!
    const middle = size / 2
    const soft = context.createRadialGradient(middle, middle, 0, middle, middle, middle * .8)
    soft.addColorStop(0, 'rgba(255,255,255,.30)')
    soft.addColorStop(.5, 'rgba(255,255,255,.18)')
    soft.addColorStop(1, 'rgba(255,255,255,0)')
    context.fillStyle = soft
    context.fillRect(0, 0, size, size)
    context.fillStyle = 'rgba(255,255,255,.5)'
    for (let i = 0; i < 46; i++) {
      const angle = Math.random() * Math.PI * 2, reach = Math.sqrt(Math.random()) * middle * .96
      context.beginPath()
      context.arc(middle + Math.cos(angle) * reach, middle + Math.sin(angle) * reach, .4 + Math.random() * .9, 0, 7)
      context.fill()
    }
    return canvas
  }

  /** The parts of the wall that belong to the logo, to know when it is finished. */
  private findCells(image: HTMLImageElement) {
    const columns = 74, rows = 16
    const canvas = document.createElement('canvas')
    canvas.width = columns
    canvas.height = rows
    const context = canvas.getContext('2d', { willReadFrequently: true })!
    context.drawImage(image, 0, 0, columns, rows)
    const { data } = context.getImageData(0, 0, columns, rows)
    for (let y = 0; y < rows; y++) for (let x = 0; x < columns; x++) {
      if (data[(y * columns + x) * 4 + 3]! < 90) continue
      this.cells.push({
        z: LOGO.z + ((x + .5) / columns - .5) * LOGO.width,
        y: LOGO.y + (.5 - (y + .5) / rows) * this.height,
        done: false,
      })
    }
  }

  clean() {
    this.context.globalCompositeOperation = 'source-over'
    this.context.fillStyle = '#000'
    this.context.fillRect(0, 0, this.context.canvas.width, this.context.canvas.height)
    this.context.globalCompositeOperation = 'lighter'
    this.texture.needsUpdate = true
    for (const cell of this.cells) cell.done = false
    this.complete = false
    this.auto = this.finish = -1
  }

  /** The hand paints the whole logo by itself. */
  paintAll() { if (!this.complete) this.auto = 0 }
  get painting() { return this.auto >= 0 }
  stopAuto() { this.auto = -1 }

  show(visible: boolean) {
    this.hand.visible = visible
    this.raise = 0
    this.since = 0
    this.last = null
    this.auto = -1
    for (const drop of this.drops) drop.age = drop.life
  }

  private spray(z: number, y: number, dt: number) {
    const to = new THREE.Vector2(z, y)
    const from = this.last ?? to
    const steps = Math.max(1, Math.ceil(from.distanceTo(to) / (RADIUS * .3)))
    const size = this.dab.width
    this.context.globalAlpha = steps > 1 ? .9 : Math.min(1, dt * 26)
    for (let i = 1; i <= steps; i++) {
      const at = from.clone().lerp(to, i / steps)
      const x = (at.x - WALL.z) * this.scale, top = (WALL.y + WALL.height - at.y) * this.scale
      this.context.save()
      this.context.translate(x, top)
      this.context.rotate(Math.random() * 6.28)
      this.context.drawImage(this.dab, -size / 2, -size / 2)
      this.context.restore()
      for (const cell of this.cells) if (!cell.done && Math.hypot(cell.z - at.x, cell.y - at.y) < RADIUS * .72) cell.done = true
    }
    this.last = to
    this.texture.needsUpdate = true
    if (this.finish < 0 && this.cells.filter(cell => cell.done).length > this.cells.length * .93) this.finish = 0
  }

  /**
   * One frame of painting. The aim is where the pointer meets the wall.
   * Returns true when the logo has just been finished.
   */
  update(time: number, dt: number, aim: THREE.Vector3, pressed: boolean, camera: THREE.PerspectiveCamera, still: boolean) {
    let finished = false
    this.since += dt
    let spraying = pressed && this.raise > .6
    if (this.auto >= 0 && this.raise > .6) {
      this.auto += dt / AUTO_SECONDS
      const t = Math.min(this.auto, 1)
      aim.set(WALL.x, LOGO.y + Math.sin(t * Math.PI * 27) * this.height * .47, LOGO.z + (t - .5) * LOGO.width)
      spraying = true
      if (this.auto >= 1) {
        this.auto = -1
        if (this.finish < 0 && !this.complete) this.finish = 0
      }
    }
    if (spraying) this.spray(aim.z, aim.y, dt)
    else this.last = null

    // Close the last gaps with a final mist over the logo
    if (this.finish >= 0) {
      this.finish += dt
      const { x: z, y, z: width, w: height } = roomUniforms.uMural.value
      this.context.globalAlpha = Math.min(1, dt * 1.6)
      this.context.fillStyle = '#fff'
      this.context.fillRect((z - WALL.z) * this.scale, (WALL.y + WALL.height - y - height) * this.scale, width * this.scale, height * this.scale)
      this.texture.needsUpdate = true
      if (this.finish > 1.1) {
        this.finish = -1
        this.complete = finished = true
      }
    }

    this.poseHand(time, dt, aim, spraying, camera, still)
    this.moveMist(dt, aim, spraying, camera)
    return finished
  }

  private poseHand(time: number, dt: number, aim: THREE.Vector3, spraying: boolean, camera: THREE.PerspectiveCamera, still: boolean) {
    const { hand } = this
    this.raise = still ? 1 : THREE.MathUtils.damp(this.raise, 1, 5, dt)
    this.recoil = THREE.MathUtils.damp(this.recoil, Number(spraying), 18, dt)
    const distance = .5
    const tall = distance * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)), wide = tall * camera.aspect
    const seen = aim.clone().project(camera)
    const x = THREE.MathUtils.clamp(seen.x, -1, 1), y = THREE.MathUtils.clamp(seen.y, -1, 1)
    // A quick shake before the first stroke, as anyone does with a can
    const shake = still ? 0 : Math.sin(this.since * 34) * Math.max(0, 1 - Math.abs(this.since - .55) / .4)
    const tremble = still ? 0 : this.recoil * Math.sin(time * .11) * .0006
    const target = new THREE.Vector3(
      Math.min(wide * .30, .15) + x * wide * .42 + tremble,
      -tall * 1.02 + y * tall * .42 - (1 - this.raise) * .34 + shake * .012,
      -distance - this.recoil * .012,
    )
    if (still) hand.position.copy(target)
    else hand.position.lerp(target, 1 - Math.exp(-14 * dt))
    const local = camera.worldToLocal(aim.clone()).sub(hand.position)
    hand.rotation.set(
      Math.atan2(local.y - .18, -local.z) * .55 - .05 + shake * .10,
      -Math.atan2(local.x, -local.z) * .85,
      -x * .10 + shake * .07,
      'YXZ',
    )
  }

  private makeMist() {
    const geometry = new THREE.BufferGeometry()
    geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PARTICLES * 3), 3))
    geometry.setAttribute('age', new THREE.BufferAttribute(new Float32Array(PARTICLES).fill(1), 1))
    for (let i = 0; i < PARTICLES; i++) this.drops.push({ from: new THREE.Vector3(), to: new THREE.Vector3(), age: 1, life: 1 })
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: { uPower: roomUniforms.uPower, uSize: { value: 700 } },
      vertexShader: /* glsl */`
        attribute float age; varying float vAge; uniform float uSize;
        void main() {
          vAge = age;
          vec4 p = modelViewMatrix * vec4(position, 1.);
          gl_Position = projectionMatrix * p;
          gl_PointSize = age >= 1. ? 0. : mix(.016, .25, age) * uSize / -p.z;
        }`,
      fragmentShader: /* glsl */`
        varying float vAge; uniform float uPower;
        void main() {
          float d = length(gl_PointCoord - .5) * 2.;
          float a = smoothstep(1., .1, d) * mix(.42, .05, vAge) * smoothstep(1., .8, vAge);
          gl_FragColor = vec4(vec3(.30, .09, .95) * mix(.3, 1., uPower), a);
          #include <colorspace_fragment>
        }`,
    })
    const points = new THREE.Points(geometry, material)
    points.frustumCulled = false
    points.visible = false
    return points
  }

  private moveMist(dt: number, aim: THREE.Vector3, spraying: boolean, camera: THREE.PerspectiveCamera) {
    if (spraying) {
      const from = this.nozzle.getWorldPosition(new THREE.Vector3())
      this.nextDrop += dt * 480
      while (this.nextDrop >= 1) {
        this.nextDrop--
        const drop = this.drops.find(item => item.age >= item.life)
        if (!drop) { this.nextDrop = 0; break }
        const angle = Math.random() * 6.28, reach = Math.sqrt(Math.random()) * RADIUS * .7
        drop.from.copy(from)
        drop.to.set(aim.x - .02, aim.y + Math.sin(angle) * reach, aim.z + Math.cos(angle) * reach)
        drop.age = -Math.random() * dt // Spread within the frame, or the jet breaks into puffs
        drop.life = .22 + Math.random() * .16
      }
    }
    const position = this.mist.geometry.getAttribute('position') as THREE.BufferAttribute
    const ages = this.mist.geometry.getAttribute('age') as THREE.BufferAttribute
    const at = new THREE.Vector3()
    let alive = false
    this.drops.forEach((drop, i) => {
      drop.age = Math.min(drop.life, drop.age + dt)
      const t = Math.max(0, drop.age / drop.life)
      alive ||= t < 1
      at.lerpVectors(drop.from, drop.to, t * (1.35 - .35 * t))
      position.setXYZ(i, at.x, at.y, at.z)
      ages.setX(i, t)
    })
    position.needsUpdate = ages.needsUpdate = true
    this.mist.visible = alive
    ;(this.mist.material as THREE.ShaderMaterial).uniforms.uSize!.value = innerHeight * Math.min(devicePixelRatio, 1.75) / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)))
  }
}
