import * as THREE from 'three'
import type { Playing, RoomSounds } from './RoomSounds'
import { BRAND, roomUniforms } from './shaders'

/** Front of the servers, in metres. */
const FRONT = { x: -3.72, y: 1.12, z: -3.588, width: .90, height: 1.90 }
const CLIMB = 2.6
/** Colors of the room, one per overclock; the last press brings the real light back. */
const THEMES = [null, BRAND.violet, BRAND.blue, BRAND.yellow] as const

/** The servers: their lights climb until they draw the face, and then the room takes their color. */
export class Rack {
  theme = 0
  readonly button = new THREE.Vector3(-3.80, 1.30, -3.60)
  private leds: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>
  private climbing = -1
  private fans: Playing | null = null
  private sounds: RoomSounds

  constructor(scene: THREE.Scene, symbol: THREE.Texture, sounds: RoomSounds) {
    this.sounds = sounds
    const image = symbol.image as HTMLImageElement
    this.leds = new THREE.Mesh(new THREE.PlaneGeometry(FRONT.width, FRONT.height), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, premultipliedAlpha: true, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: {
        uSymbol: { value: symbol }, uTime: roomUniforms.uTime, uRatio: { value: image.width / image.height },
        uRise: { value: 0 }, uOn: { value: 0 }, uColor: { value: BRAND.violet.clone() },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: /* glsl */`
        uniform sampler2D uSymbol; uniform float uTime, uRatio, uRise, uOn; uniform vec3 uColor; varying vec2 vUv;
        float hash(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5453); }
        void main() {
          vec2 grid = vec2(72., 152.), cell = floor(vUv * grid), at = (cell + .5) / grid;
          // Far away the dots are smaller than a pixel: show their average instead of shimmering
          float blur = clamp(max(fwidth(vUv.x) * grid.x, fwidth(vUv.y) * grid.y) * 1.3 - .25, 0., 1.);
          float dot_ = mix(smoothstep(.46, .28, length(fract(vUv * grid) - .5)), .42, blur);
          float height = ${(FRONT.height / FRONT.width).toFixed(4)};
          vec2 p = vec2((at.x - .5) / .94, (at.y - .60) * height / .94 * uRatio);
          vec4 art = textureLod(uSymbol, vec2(p.x + .5, .5 - p.y), 2.5) * step(abs(p.x), .5) * step(abs(p.y), .5);
          vec3 color = art.rgb / max(art.a, .01);
          float hair = smoothstep(.2, .5, color.b - color.g);
          float white = smoothstep(.3, .8, color.g);
          vec3 face = (uColor * hair * 1.35 + mix(vec3(1.), uColor, .18) * white * .52) * art.a;
          // Traffic around the face
          float beat = hash(cell + floor(uTime * 2.2 + hash(cell) * 5.));
          vec3 idle = uColor * step(.86, beat) * .55 * (1. - art.a);
          float lit = smoothstep(0., .012, uRise - at.y);
          float front = smoothstep(.055, 0., uRise - at.y) * lit * step(uRise, 1.02);
          vec3 c = (face + idle) * lit + mix(uColor, vec3(1.), .35) * front;
          // The servers go dark behind the drawing, so it reads over their paint
          gl_FragColor = vec4(c * dot_ * uOn, (art.a * .82 + .12) * lit * uOn);
          #include <colorspace_fragment>
        }`,
    }))
    this.leds.position.set(FRONT.x, FRONT.y, FRONT.z)
    this.leds.visible = false
    scene.add(this.leds)
  }

  /** The next press returns to the real light. */
  get last() { return this.theme === THEMES.length - 1 }

  next(still: boolean) {
    this.theme = (this.theme + 1) % THEMES.length
    this.fans?.stop(.4)
    this.fans = null
    this.sounds.play('switch', { at: this.button, gain: .7 })
    const color = THEMES[this.theme]
    if (color) {
      const { uniforms } = this.leds.material
      uniforms.uColor!.value.copy(color)
      uniforms.uRise!.value = still ? 1.1 : 0
      uniforms.uOn!.value = 1
      this.leds.visible = true
      this.climbing = still ? 1 : 0
      this.fans = this.sounds.play('fans', { at: this.button, gain: 1.2, delay: .05 })
    } else {
      this.climbing = -1
      this.sounds.play('fans-down', { at: this.button, gain: 1 })
    }
  }

  update(dt: number) {
    const { uniforms } = this.leds.material
    if (this.climbing >= 0) {
      this.climbing = Math.min(1, this.climbing + dt / CLIMB)
      uniforms.uRise!.value = Math.max(uniforms.uRise!.value, this.climbing ** 1.5 * 1.1)
    }
    // The room changes when the lights reach the top
    const color = this.climbing >= 1 ? THEMES[this.theme] : null
    const tint = roomUniforms.uTint.value
    if (color) {
      const step = 1 - Math.exp(-2.6 * dt)
      if (tint.w < .02) tint.set(color.r, color.g, color.b, tint.w)
      tint.x += (color.r - tint.x) * step
      tint.y += (color.g - tint.y) * step
      tint.z += (color.b - tint.z) * step
      tint.w += (1 - tint.w) * step
    } else if (!this.theme) {
      tint.w = Math.max(0, THREE.MathUtils.damp(tint.w, -.02, 2.2, dt))
      uniforms.uOn!.value = Math.max(0, uniforms.uOn!.value - dt / 1.2)
      this.leds.visible = uniforms.uOn!.value > 0
    }
  }
}
