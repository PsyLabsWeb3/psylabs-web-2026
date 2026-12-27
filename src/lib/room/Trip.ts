import * as THREE from 'three'
import { FullScreenQuad, Pass } from 'three/addons/postprocessing/Pass.js'
import { PALETTE } from './shaders'

const SECONDS = 10
const RISE = 1.6
const FALL = 2.4

/**
 * What the bottle does to the eyes: the picture breathes, takes the brand colors and leaves trails.
 * Everything changes slowly; nothing flashes.
 */
export class TripPass extends Pass {
  private material = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: null }, tPast: { value: null }, uAmount: { value: 0 }, uTime: { value: 0 },
      uStill: { value: 0 }, uAspect: { value: 1 }, uKeep: { value: 0 }, uDrift: { value: 1 },
    },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: /* glsl */`
      uniform sampler2D tDiffuse, tPast; uniform float uAmount, uTime, uStill, uAspect, uKeep, uDrift; varying vec2 vUv;
      ${PALETTE}
      void main() {
        vec2 p = (vUv - .5) * vec2(uAspect, 1.);
        float far = length(p), move = uAmount * (1. - uStill);
        // Breathing walls: slow waves that grow towards the edges, always inside the picture
        vec2 wave = vec2(sin(p.y * 7. + uTime * 1.3) + .5 * sin(p.y * 13. - uTime * .9 + p.x * 4.), cos(p.x * 6. - uTime * 1.1) + .5 * sin(p.x * 11. + uTime * .8 + p.y * 5.));
        float breath = .035 + .025 * sin(uTime * 1.25) + .018 * sin(far * 9. - uTime * 2.2);
        vec2 uv = vUv + (-(vUv - .5) * breath * 1.6 + wave * .0085 * (.35 + far)) * move;
        vec2 split = normalize(p + 1e-4) * far * .016 * move;
        vec3 c = vec3(texture2D(tDiffuse, uv + split).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - split).b);
        // The light keeps its shape and drifts through the three brand colors
        float luma = dot(c, vec3(.2126, .7152, .0722)), level = sqrt(luma);
        float phase = level * 1.5 + far * .9 + atan(p.y, p.x) / 6.28319 + .10 * (wave.x + wave.y) - uTime * .24;
        vec3 tint = brand(phase);
        vec3 dyed = tint * (.012 + pow(luma, .66) * .92) / (dot(tint, vec3(.2126, .7152, .0722)) * .3 + .46);
        c = mix(c, max(dyed, c * .3), uAmount * .80);
        // Trails: the past fades while it drifts outwards
        vec2 back = .5 + (vUv - .5) * uDrift;
        vec3 past = texture2D(tPast, back).rgb;
        c = mix(c, max(c, past * uKeep), move * .85);
        gl_FragColor = vec4(min(c, vec3(4.)), 1.);
      }`,
  })
  private quad = new FullScreenQuad(this.material)
  private copy = new FullScreenQuad(new THREE.MeshBasicMaterial({ toneMapped: false }))
  private past: THREE.WebGLRenderTarget[] = []
  private size = new THREE.Vector2(1, 1)

  constructor() { super(); this.enabled = false }

  set(amount: number, time: number, dt: number, still: boolean) {
    const { uniforms } = this.material
    uniforms.uAmount!.value = amount
    uniforms.uTime!.value = time
    uniforms.uStill!.value = Number(still)
    // Same length of trail at any frame rate
    uniforms.uKeep!.value = Math.exp(-dt * 9)
    uniforms.uDrift!.value = Math.exp(-dt * .16)
    this.enabled = amount > 0
    if (!this.enabled) this.release()
  }

  override setSize(width: number, height: number) {
    this.size.set(width, height)
    this.material.uniforms.uAspect!.value = width / height
    for (const target of this.past) target.setSize(width, height)
  }

  override render(renderer: THREE.WebGLRenderer, writeBuffer: THREE.WebGLRenderTarget, readBuffer: THREE.WebGLRenderTarget) {
    if (!this.past.length) {
      this.past = [0, 1].map(() => new THREE.WebGLRenderTarget(this.size.x, this.size.y, { type: THREE.HalfFloatType, depthBuffer: false }))
      for (const target of this.past) { renderer.setRenderTarget(target); renderer.clear() }
    }
    const [from, to] = this.past as [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget]
    this.material.uniforms.tDiffuse!.value = readBuffer.texture
    this.material.uniforms.tPast!.value = from.texture
    renderer.setRenderTarget(to)
    this.quad.render(renderer)
    ;(this.copy.material as THREE.MeshBasicMaterial).map = to.texture
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)
    this.copy.render(renderer)
    this.past.reverse()
  }

  private release() {
    for (const target of this.past) target.dispose()
    this.past = []
  }

  override dispose() {
    this.release()
    this.material.dispose()
    ;(this.copy.material as THREE.Material).dispose()
    this.quad.dispose()
    this.copy.dispose()
  }
}

/** Where a face can appear: position, direction its wall looks at, width in metres. */
const SPOTS: [number, number, number, number, number, number, number][] = [
  [-4.40, 2.10, .75, 1, 0, 0, 1.15], [-4.40, 2.35, 3.65, 1, 0, 0, .95], [-4.40, 2.75, 2.15, 1, 0, 0, .62], [-4.40, .62, .9, 1, 0, 0, .60], [-4.40, 2.55, -1.1, 1, 0, 0, .95], [-4.40, 1.9, -2.7, 1, 0, 0, .85],
  [4.40, 2.75, -1.1, -1, 0, 0, .95], [4.40, 1.75, 1.05, -1, 0, 0, 1.05], [4.40, 2.55, 2.55, -1, 0, 0, .80], [4.40, 1.35, 3.6, -1, 0, 0, .95], [4.40, 1.7, -3.2, -1, 0, 0, .90],
  [-2.35, 1.35, -4.38, 0, 0, 1, 1.00], [2.05, 1.30, -4.38, 0, 0, 1, 1.00], [3.35, 1.15, -4.38, 0, 0, 1, .60], [0, 3.05, -4.30, 0, 0, 1, .70], [-1.55, .72, -4.38, 0, 0, 1, .52],
  [-2.75, 1.75, 4.38, 0, 0, -1, 1.15], [2.80, 1.75, 4.38, 0, 0, -1, 1.15], [0, 1.55, 4.30, 0, 0, -1, 1.45],
  [-1.6, 3.10, -.4, 0, -1, 0, 1.2], [1.7, 3.10, 1.0, 0, -1, 0, 1.2],
]

/** Official faces that surface from the concrete and keep looking at the visitor. */
export class Faces {
  private mesh: THREE.InstancedMesh<THREE.PlaneGeometry, THREE.ShaderMaterial>

  constructor(scene: THREE.Scene, symbol: THREE.Texture) {
    const image = symbol.image as HTMLImageElement
    const geometry = new THREE.PlaneGeometry(1.5, 1.5)
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(Float32Array.from(SPOTS, (_, i) => (i * .618034) % 1), 1))
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { uSymbol: { value: symbol }, uTime: { value: 0 }, uAmount: { value: 0 }, uRatio: { value: image.width / image.height } },
      vertexShader: /* glsl */`
        attribute float aSeed; varying vec2 vAt; varying float vSeed;
        void main() { vAt = position.xy; vSeed = aSeed; gl_Position = projectionMatrix * viewMatrix * instanceMatrix * vec4(position, 1.); }`,
      fragmentShader: /* glsl */`
        uniform sampler2D uSymbol; uniform float uTime, uAmount, uRatio; varying vec2 vAt; varying float vSeed;
        ${PALETTE}
        // The texture is stored upside down for the Macintosh
        vec4 face(vec2 p) {
          vec2 uv = vec2(p.x + .5, .5 - p.y * uRatio);
          vec2 inside = step(vec2(0.), uv) * step(uv, vec2(1.));
          return texture2D(uSymbol, uv) * inside.x * inside.y;
        }
        void main() {
          float show = smoothstep(vSeed * .55, vSeed * .55 + .45, uAmount);
          if (show <= 0.) discard;
          float beat = uTime * .55 + vSeed * 6.;
          vec4 c = vec4(0.);
          // Echoes of the silhouette spread behind the face like rings in water
          for (int i = 4; i >= 1; i--) {
            float age = (float(i) - 1. + fract(beat)) / 4.;
            vec2 q = vAt / (1. + age * .48);
            q += vec2(sin(q.y * 15. + uTime * 1.7), cos(q.x * 13. - uTime * 1.4)) * .020 * age;
            float ring = face(q).a * (1. - age) * .78;
            vec3 ink = brand(vSeed * 3. + float(i) * .333 - floor(beat) * .333 + age * .3);
            c = vec4(mix(c.rgb, ink * .62, ring), max(c.a, ring));
          }
          // The drawing itself is never bent: only its violet flows through the brand colors
          vec4 art = face(vAt);
          vec3 color = art.rgb / max(art.a, .001);
          float hair = smoothstep(.25, .6, color.b - color.g);
          vec3 flow = brand(vAt.y * 1.6 + sin(vAt.x * 5. + uTime) * .22 + uTime * .32 + vSeed * 3.);
          color = mix(color * .74, flow * .85, hair);
          c = vec4(mix(c.rgb, color, art.a), max(c.a, art.a));
          gl_FragColor = vec4(c.rgb, c.a * show * .94);
          #include <colorspace_fragment>
        }`,
    })
    this.mesh = new THREE.InstancedMesh(geometry, material, SPOTS.length)
    this.mesh.frustumCulled = false
    this.mesh.visible = false
    this.mesh.renderOrder = 3
    scene.add(this.mesh)
  }

  /** Any face that is not right next to the visitor, to laugh from there. */
  somewhere(camera: THREE.Camera) {
    const eye = camera.getWorldPosition(new THREE.Vector3())
    const near = SPOTS.map(([x, y, z]) => new THREE.Vector3(x, y, z)).filter(spot => spot.distanceTo(eye) > 1.5)
    return near[Math.floor(Math.random() * near.length)]!
  }

  update(amount: number, time: number, camera: THREE.Camera, still: boolean) {
    this.mesh.visible = amount > 0
    if (!this.mesh.visible) return
    const { uniforms } = this.mesh.material
    uniforms.uAmount!.value = amount
    uniforms.uTime!.value = still ? 0 : time
    const eye = camera.getWorldPosition(new THREE.Vector3())
    const ahead = camera.getWorldDirection(new THREE.Vector3())
    const pose = new THREE.Object3D()
    SPOTS.forEach(([x, y, z, nx, ny, nz, width], i) => {
      const seed = (i * .618034) % 1
      const wall = new THREE.Vector3(nx, ny, nz)
      pose.position.set(x, y, z)
      const flat = pose.position.clone().add(wall)
      const toEye = eye.clone().sub(pose.position).normalize()
      // On the ceiling, upright for whoever looks up at it
      if (ny) pose.up.set(-ahead.x, 0, -ahead.z).normalize()
      else pose.up.set(0, 1, 0)
      pose.lookAt(flat)
      const resting = pose.quaternion.clone()
      pose.lookAt(eye)
      // Turned to the visitor, but still coming out of its wall
      const facing = Math.max(0, toEye.dot(wall))
      pose.quaternion.copy(resting.slerp(pose.quaternion, .30 + .25 * facing))
      const wave = still ? 0 : Math.sin(time * .9 + seed * 9)
      // Leaning edges must not sink into the concrete
      pose.position.addScaledVector(wall, .05 + width * .24 * (1 - facing) + wave * .02)
      pose.scale.setScalar(width * (1 + wave * .05) * THREE.MathUtils.lerp(.7, 1, amount))
      pose.updateMatrix()
      this.mesh.setMatrixAt(i, pose.matrix)
    })
    this.mesh.instanceMatrix.needsUpdate = true
  }
}

/** Clock of the effect: comes in slowly, stays and leaves, ten seconds in all. */
export class Trip {
  amount = 0
  time = 0
  private left = 0
  private cut = false

  start() { this.left = SECONDS; this.time = 0; this.cut = false }
  /** Leave early, for example when the computer opens. */
  stop() { this.cut = true }
  get leaving() { return this.cut }

  update(dt: number) {
    if (this.left <= 0 && !this.amount) return
    this.left = Math.max(0, this.left - dt)
    this.time += dt
    const passed = SECONDS - this.left
    const goal = this.cut ? 0 : Math.min(THREE.MathUtils.smoothstep(passed, 0, RISE), THREE.MathUtils.smoothstep(this.left, 0, FALL))
    this.amount = this.cut ? Math.max(0, this.amount - dt / .5) : goal
    if (this.cut && !this.amount) this.left = 0
  }
}
