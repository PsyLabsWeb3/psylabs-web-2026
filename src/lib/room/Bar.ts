import * as THREE from 'three'
import { litHand } from './Hand'
import type { RoomSounds } from './RoomSounds'
import { PALETTE, roomUniforms } from './shaders'

/** Same places as in design/room/build_props.py. */
const TOP = .88
const LAMP = new THREE.Vector3(-4.29, TOP, 2.68)
const BOTTLE = new THREE.Vector3(-4.16, TOP, 2.24)
const HEIGHT = .262
/** Seconds until an empty bottle fills itself again. */
const REFILL = 24

/** Radius and height pairs. */
const GLOBE: [number, number][] = [[.0375, .118], [.0415, .134], [.0445, .155], [.0440, .195], [.0395, .235], [.0335, .280], [.0275, .322]]
const GLASS: [number, number][] = [
  [.0001, .001], [.026, .001], [.0315, .004], [.0335, .010], [.0335, .148], [.0325, .160], [.0280, .174], [.0205, .186],
  [.0155, .197], [.0140, .210], [.0138, .240], [.0165, .243], [.0170, .252], [.0155, .260], [.0118, .262], [.0112, .250],
]
const LIQUID: [number, number][] = [
  [.0001, .008], [.024, .008], [.0295, .011], [.0310, .017], [.0310, .147], [.0300, .158], [.0255, .171], [.0180, .183], [.0130, .194], [.0118, .206], [.0001, .206],
]
/** More rings along the same outline, so its shine has no corners. */
const smoothed = (profile: [number, number][]) =>
  new THREE.SplineCurve(profile.map(([x, y]) => new THREE.Vector2(x, y))).getPoints(40).map(({ x, y }): [number, number] => [x, y])
const lathe = (profile: [number, number][], segments = 48) => new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), segments)

const noise = /* glsl */`
  float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }`

/** Violet liquid with yellow wax rising through it, traced inside the globe. */
function lavaMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: roomUniforms.uTime, uLamp: roomUniforms.uLamp },
    vertexShader: /* glsl */`
      varying vec3 vAt, vEye, vFace;
      void main() {
        vAt = position; vFace = normal; vEye = (inverse(modelMatrix) * vec4(cameraPosition, 1.)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uLamp; varying vec3 vAt, vEye, vFace;
      ${PALETTE}
      // Blobs melt into each other when they meet
      float join(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
      /** Distance to the wax: a pool over the coil and the blobs that leave it. */
      float wax(vec3 p) {
        float swell = sin(uTime * .23) * .0025;
        vec3 q = (p - vec3(0., .112, 0.)) / vec3(.0335, .026 + swell, .0335);
        float d = (length(q) - 1.) * .025;
        for (int i = 0; i < 6; i++) {
          float f = float(i), size = fract(f * .381 + .2);
          float turn = uTime * (.21 + .09 * fract(f * .618)) + f * 2.1;
          float rise = .5 - .5 * cos(turn);
          float r = mix(.0145, .0070, size) * mix(1.08, .86, rise);
          float y = mix(.120, .290 - r, rise);
          // Free to wander where the globe is wide, centered near the cap
          float room = mix(.0385, .0275, smoothstep(.19, .30, y)) - r - .003;
          vec2 drift = vec2(sin(uTime * .16 + f * 2.4), cos(uTime * .13 + f * 1.7)) * room * .8;
          // Stretched while it travels, round when it stops
          float pull = 1. - .24 * abs(sin(turn));
          d = join(d, length((p - vec3(drift.x, y, drift.y)) * vec3(1., pull, 1.)) - r, .014);
        }
        return d;
      }
      void main() {
        vec3 n = normalize(vFace), ray = normalize(vAt - vEye);
        // The full globe works as a lens
        vec3 inside = refract(ray, n, 1. / 1.22);
        float pixel = length(fwidth(vAt)) * .6 + .00004;
        float chord = 2. * length(vAt.xz) * max(-dot(normalize(vec3(inside.x, 0., inside.z) + 1e-5), normalize(vec3(vAt.x, 0., vAt.z))), 0.) / max(length(inside.xz), .2);
        float t = 0., near = 1., at = 0.;
        for (int i = 0; i < 48; i++) {
          float d = wax(vAt + inside * t);
          if (d < near) { near = d; at = t; }
          if (d < .00006 || t > chord) break;
          t += max(d * .85, .00012);
        }
        // Closest approach gives the outline a soft edge instead of steps
        float cover = 1. - smoothstep(0., pixel * 1.6, near);
        vec3 p = vAt + inside * at;

        // Liquid: brightest over the bulb, and around the wax that scatters its light
        float height = clamp((vAt.y - .118) / .204, 0., 1.);
        float deep = smoothstep(0., .075, chord);
        vec3 liquid = mix(BRAND_V * vec3(1.45, 1.6, 1.) + vec3(.08, 0., 0.), BRAND_V * .34 + BRAND_B * .05, pow(height, .75));
        liquid *= mix(.42, 1., deep);
        liquid += (BRAND_V * .30 + vec3(.14, .03, .02)) * exp(-max(near, 0.) * 190.) * (1. - height * .6);

        vec3 c = liquid;
        if (cover > 0.) {
          vec2 e = vec2(.0007, 0.);
          float d = wax(p);
          vec3 m = normalize(vec3(wax(p + e.xyy) - d, wax(p + e.yxy) - d, wax(p + e.yyx) - d));
          float rise = clamp((p.y - .118) / .19, 0., 1.);
          // Lit through from below: hot yellow under, amber on top, with a glowing rim
          float under = .5 - .5 * m.y;
          vec3 lit = mix(vec3(.62, .20, .07), BRAND_Y * vec3(1., 1., 1.3), smoothstep(.05, .85, under * .75 + (1. - rise) * .42));
          lit *= mix(1.04, .70, rise);
          float thin = pow(1. - max(dot(m, -inside), 0.), 2.);
          lit += vec3(.30, .13, .10) * thin;
          // The farther inside, the more violet lies in between
          lit = mix(liquid, lit, exp(-at * 9.));
          c = mix(c, lit, cover);
        }

        // Glass: darker towards its edges, with the two tubes of the ceiling along it
        float facing = max(dot(n, -ray), 0.);
        c *= mix(.45, 1., smoothstep(0., .55, facing));
        vec3 r = reflect(ray, n);
        float along = smoothstep(.12, .2, height) * smoothstep(1., .82, height);
        float turned = atan(r.z, r.x);
        c += vec3(.72, .78, 1.) * (smoothstep(.13, .05, abs(turned + .62)) * .30 + smoothstep(.07, .02, abs(turned - .95)) * .15) * along;
        c += BRAND_V * pow(1. - facing, 4.) * .35;
        gl_FragColor = vec4(c * uLamp, 1.);
        #include <colorspace_fragment>
      }`,
  })
}

/** Liquid metal in the brand colors. World plane `uLevel` is its surface, always level however the bottle turns. */
function liquidMaterial() {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: { uTime: roomUniforms.uTime, uPower: roomUniforms.uPower, uLevel: { value: 9 }, uSlosh: { value: new THREE.Vector2() }, uCenter: { value: new THREE.Vector3() } },
    vertexShader: /* glsl */`
      varying vec3 vAt, vRoom, vFace;
      void main() {
        vAt = position; vFace = normalize(mat3(modelMatrix) * normal);
        vec4 p = modelMatrix * vec4(position, 1.); vRoom = p.xyz;
        gl_Position = projectionMatrix * viewMatrix * p;
      }`,
    fragmentShader: /* glsl */`
      uniform float uTime, uPower, uLevel; uniform vec2 uSlosh; uniform vec3 uCenter; varying vec3 vAt, vRoom, vFace;
      ${PALETTE}
      ${noise}
      void main() {
        if (vRoom.y + dot(vRoom.xz - uCenter.xz, uSlosh) > uLevel) discard;
        vec3 view = normalize(vRoom - cameraPosition);
        vec3 n = gl_FrontFacing ? normalize(vFace) : vec3(0., 1., 0.); // Looking in from above shows the surface
        vec3 q = vAt * vec3(26., 15., 26.);
        vec3 w = vec3(noise(q + uTime * .22), noise(q + 7.3 - uTime * .17), noise(q * 1.3 + 3.1 + uTime * .12));
        float flow = noise(q * .8 + w * 2.6 + vec3(0., -uTime * .35, 0.));
        // Pearly metal: the swirl bends the normal, the normal picks the reflection
        vec3 bent = normalize(n + (w - .5) * .85);
        vec3 r = reflect(view, bent);
        float bands = .5 + .5 * sin(r.y * 5.5 + r.x * 3.1 + flow * 5.);
        float edge = pow(1. - abs(dot(view, n)), 2.5);
        vec3 c = brand(flow * 1.9 + r.y * .32 + edge * .35 + uTime * .05);
        c *= .16 + .78 * bands * bands + edge * .25;
        c += mix(c, vec3(1.), .55) * pow(max(dot(r, normalize(vec3(.62, .70, -.35))), 0.), 22.) * .9;
        c += vec3(.8, .85, 1.) * pow(bands, 14.) * .22;
        gl_FragColor = vec4(c * mix(.55, 1., uPower), 1.);
        #include <colorspace_fragment>
      }`,
  })
}

/** Thin clear glass: only its edges and a few long highlights can be seen. */
function glassMaterial() {
  return new THREE.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: { uPower: roomUniforms.uPower, uLamp: roomUniforms.uLamp },
    vertexShader: /* glsl */`
      varying vec3 vRoom, vFace;
      void main() { vFace = normalize(mat3(modelMatrix) * normal); vec4 p = modelMatrix * vec4(position, 1.); vRoom = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }`,
    fragmentShader: /* glsl */`
      uniform float uPower, uLamp; varying vec3 vRoom, vFace;
      void main() {
        vec3 view = normalize(vRoom - cameraPosition), n = normalize(vFace);
        float rim = pow(1. - abs(dot(view, n)), 2.6);
        vec3 r = reflect(view, n);
        float key = smoothstep(.80, .93, r.x * .82 - r.z * .45) * smoothstep(-.75, -.2, r.y) * smoothstep(.95, .5, r.y);
        float strip = smoothstep(.05, .0, abs(r.z - .72)) * step(0., r.x);
        vec3 c = vec3(.50, .56, .72) * rim * .55 + vec3(.80, .87, 1.) * (key * .34 + strip * .16);
        c *= mix(.25, 1., uPower);
        c += vec3(.42, .16, .95) * smoothstep(.25, .9, r.z) * .16 * uLamp;
        float cover = clamp(rim * .55 + key * .30 + strip * .12 + .035, 0., 1.);
        gl_FragColor = vec4(c / max(cover, .04), cover);
        #include <colorspace_fragment>
      }`,
  })
}

interface Pose { position: THREE.Vector3; rotation: THREE.Quaternion }
const mixPose = (a: Pose, b: Pose, t: number): Pose => ({ position: a.position.clone().lerp(b.position, t), rotation: a.rotation.clone().slerp(b.rotation, t) })
const smooth = (t: number) => { const x = THREE.MathUtils.clamp(t, 0, 1); return x * x * (3 - 2 * x) }
const turn = (x: number, y = 0, z = 0) => new THREE.Quaternion().setFromEuler(new THREE.Euler(x, y, z, 'YXZ'))

// Seconds at which each part of the drink ends
const REACHED = .45, LIFTED = 1.35, DRUNK = 3.35, LOWERED = 4.35, LEFT = 4.8
const GULPS = [1.55, 2.1, 2.65]

/** Table by the west wall: a lava lamp, and a bottle to drink from. */
export class Bar {
  readonly bottle = BOTTLE.clone().add(new THREE.Vector3(0, .10, 0))
  private group = new THREE.Group()
  private hand = new THREE.Group()
  private shade: THREE.Mesh
  private liquid: THREE.Mesh<THREE.LatheGeometry, THREE.ShaderMaterial>
  private fill = 1
  private empty = 0
  private time = -1
  private swallowed = 0
  private table: Pose = { position: BOTTLE.clone(), rotation: new THREE.Quaternion() }
  private ready = false
  private speed = new THREE.Vector2()
  private last = new THREE.Vector3()
  private sounds: RoomSounds
  private drunk: () => void

  constructor(scene: THREE.Scene, sounds: RoomSounds, drunk: () => void) {
    this.sounds = sounds
    this.drunk = drunk
    const globe = new THREE.Mesh(lathe(smoothed(GLOBE), 64), lavaMaterial())
    globe.position.copy(LAMP)
    this.liquid = new THREE.Mesh(lathe(LIQUID), liquidMaterial())
    this.liquid.renderOrder = 1
    const glass = new THREE.Mesh(lathe(GLASS), glassMaterial())
    glass.renderOrder = 2
    this.group.add(this.liquid, glass)
    this.group.position.copy(BOTTLE)
    // The bottle leaves the table, so its contact shadow cannot be baked
    this.shade = new THREE.Mesh(new THREE.PlaneGeometry(.17, .17), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, uniforms: { uAmount: { value: 1 } },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
      fragmentShader: 'uniform float uAmount; varying vec2 vUv; void main() { gl_FragColor = vec4(0., 0., .01, smoothstep(.5, .16, length(vUv - .5)) * .72 * uAmount); }',
    }))
    this.shade.rotation.x = -Math.PI / 2
    this.shade.position.set(BOTTLE.x, TOP + .0015, BOTTLE.z)
    this.hand.visible = false
    scene.add(globe, this.shade, this.group, this.hand)
    this.level()
  }

  setHand(model: THREE.Object3D) { this.hand.add(litHand(model)); this.ready = true }

  get isEmpty() { return this.fill < .97 }
  /** The visitor can move again once the bottle is back on the table. */
  get active() { return this.time >= 0 && this.time < LOWERED + .15 }
  /** The head tips back with the bottle. */
  get tilt() { return smooth((this.time - REACHED - .3) / .8) * (1 - smooth((this.time - DRUNK) / .7)) }

  start(eye: THREE.Vector3) {
    this.table.rotation = turn(0, Math.atan2(eye.x - BOTTLE.x, eye.z - BOTTLE.z))
    this.time = 0
    this.swallowed = 0
    this.last.copy(BOTTLE)
  }

  /** Without the gesture, for reduced motion. */
  drinkNow() {
    this.fill = .05
    this.empty = REFILL
    this.sounds.play('gulp', { gain: .6 })
    this.drunk()
  }

  cancel() {
    if (this.time < 0) return
    this.time = -1
    this.hand.visible = false
    this.place(this.table)
  }

  update(dt: number, camera: THREE.Camera) {
    if (this.time < 0) {
      if (this.empty > 0) this.empty = Math.max(0, this.empty - dt)
      else if (this.fill < 1) this.fill = Math.min(1, this.fill + dt / 3)
      this.settle(dt)
      return
    }
    const before = this.time
    const time = this.time += dt
    const passed = (at: number) => before < at && time >= at
    camera.updateMatrixWorld()
    const inView = (x: number, y: number, z: number, rotation: THREE.Quaternion): Pose => ({
      position: camera.localToWorld(new THREE.Vector3(x, y, z)),
      rotation: camera.getWorldQuaternion(new THREE.Quaternion()).multiply(rotation),
    })
    // The neck stays at the mouth while the bottle tips up
    const pour = THREE.MathUtils.lerp(1.42, 2.02, smooth((time - LIFTED) / (DRUNK - LIFTED - .3)))
      + Math.sin(Math.max(0, time - LIFTED) * 11.4) * .018 * Number(time > LIFTED && time < DRUNK)
    const mouth = inView(.012, -.105 - Math.cos(pour) * HEIGHT, -.085 - Math.sin(pour) * HEIGHT, turn(pour, .05))
    const lift = smooth((time - REACHED - .08) / (LIFTED - REACHED - .08))
    const lower = smooth((time - DRUNK) / (LOWERED - DRUNK))
    const pose = mixPose(this.table, mouth, lift * (1 - lower))
    pose.position.y += Math.sin(Math.PI * (lift < 1 ? lift : lower)) * .05
    this.place(pose)

    if (passed(REACHED)) this.sounds.play('glass', { at: BOTTLE, gain: .35, rate: 1.12 })
    for (const at of GULPS) if (passed(at)) { this.sounds.play('gulp', { gain: .62, rate: THREE.MathUtils.randFloat(.92, 1.08) }); this.swallowed++ }
    this.fill = THREE.MathUtils.damp(this.fill, 1 - this.swallowed * .317, 4.5, dt)
    if (passed(LOWERED)) this.sounds.play('glass', { at: BOTTLE, gain: .6 })
    if (passed(DRUNK)) this.drunk()

    // The hand is part of the bottle while it holds it
    const rest = inView(.34, -.72, -.14, turn(-.35, -.35))
    const arrive = 1 - (1 - Math.min(time / REACHED, 1)) ** 3
    const leave = smooth((time - LOWERED - .06) / (LEFT - LOWERED - .06))
    const hold = mixPose(rest, pose, arrive * (1 - leave))
    this.hand.position.copy(hold.position)
    this.hand.quaternion.copy(hold.rotation)
    this.hand.visible = this.ready
    this.settle(dt)
    if (time >= LEFT) {
      this.time = -1
      this.empty = REFILL
      this.hand.visible = false
      this.place(this.table)
    }
  }

  private place({ position, rotation }: Pose) {
    this.group.position.copy(position)
    this.group.quaternion.copy(rotation)
    const shade = (this.shade.material as THREE.ShaderMaterial).uniforms.uAmount!
    shade.value = Math.max(0, 1 - position.distanceTo(BOTTLE) * 9)
  }

  /** The surface leans against the movement and comes back. */
  private settle(dt: number) {
    if (dt) {
      const x = THREE.MathUtils.clamp((this.group.position.x - this.last.x) / dt, -1.5, 1.5)
      const z = THREE.MathUtils.clamp((this.group.position.z - this.last.z) / dt, -1.5, 1.5)
      this.speed.x = THREE.MathUtils.damp(this.speed.x, x * .28, 7, dt)
      this.speed.y = THREE.MathUtils.damp(this.speed.y, z * .28, 7, dt)
      this.last.copy(this.group.position)
    }
    this.level()
  }

  private level() {
    const { uLevel, uSlosh, uCenter } = this.liquid.material.uniforms
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(this.group.quaternion)
    const lean = Math.sqrt(Math.max(0, 1 - up.y * up.y))
    // Lowest and highest point of the inside, turned as the bottle is
    const ends = [.008, .16].map(y => ({ y: this.group.position.y + up.y * y, r: .031 * lean }))
    const low = Math.min(...ends.map(({ y, r }) => y - r)), high = Math.max(...ends.map(({ y, r }) => y + r))
    uSlosh!.value.copy(this.speed)
    uCenter!.value.copy(this.group.position)
    uLevel!.value = this.fill < .03 ? -9 : THREE.MathUtils.lerp(low, high, this.fill)
  }
}
