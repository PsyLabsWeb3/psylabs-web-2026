import * as THREE from 'three'

/** Official colors, in linear light. */
export const BRAND = { yellow: new THREE.Color('#FDE53B'), violet: new THREE.Color('#843BFD'), blue: new THREE.Color('#3BB4FD') }
const vec = ({ r, g, b }: THREE.Color) => `vec3(${[r, g, b].map(value => value.toFixed(4)).join()})`
/** GLSL: the three colors, and `brand(t)` that walks through them and starts over at every whole number. */
export const PALETTE = /* glsl */`
  const vec3 BRAND_Y = ${vec(BRAND.yellow)}, BRAND_V = ${vec(BRAND.violet)}, BRAND_B = ${vec(BRAND.blue)};
  vec3 brand(float t) {
    t = fract(t) * 3.;
    vec3 a = t < 1. ? BRAND_V : t < 2. ? BRAND_B : BRAND_Y;
    vec3 b = t < 1. ? BRAND_B : t < 2. ? BRAND_Y : BRAND_V;
    // Short passages: a long mix of blue and yellow would turn gray
    return mix(a, b, smoothstep(.55, 1., fract(t)));
  }
`

/** Values shared by every room material, so a power cut reaches the whole scene at once. */
export const roomUniforms = {
  uPower: { value: 1 },
  uDetail: { value: null as THREE.Texture | null },
  /** How far the shutter is open, 0 to 1. */
  uGate: { value: 0 },
  /** Color the servers give to the room, and how much of it. */
  uTint: { value: new THREE.Vector4(1, 1, 1, 0) },
  /** Lava lamp on the bar table. */
  uLamp: { value: 1 },
  /** Seconds of ambient motion; stands still with reduced motion. */
  uTime: { value: 0 },
  /** The face on the idle Macintosh: it fades before Psy_OS starts. */
  uFace: { value: 1 },
  /** Violet tube behind the L of the sign: 1 lit, 0 dead. */
  uNeon: { value: 1 },
  /** Spray paint on the east wall: mask, artwork and where each one sits (z, y, width, height). */
  uPaint: { value: null as THREE.Texture | null },
  uLogo: { value: null as THREE.Texture | null },
  uWall: { value: new THREE.Vector4(0, 0, 1, 1) },
  uMural: { value: new THREE.Vector4(0, 0, 1, 1) },
}

/** Pixels that stay on during a power cut: rack LEDs, displays or moonlight. */
export type Survivor = 'none' | 'bright' | 'moon'

const survivorCode: Record<Survivor, string> = {
  none: '0.0',
  bright: 'smoothstep(.42, .75, max(c.r, max(c.g, c.b)))',
  moon: 'smoothstep(.035, .16, c.b - c.r)',
}

const powerFunction = (survivor: Survivor) => /* glsl */`
  uniform float uPower;
  uniform sampler2D uDetail;
  uniform float uGate;
  uniform vec4 uTint;
  uniform float uLamp;
  vec3 roomPower(vec3 c) {
    float luma = dot(c, vec3(.2126, .7152, .0722));
    vec3 dark = vec3(.045, .055, .12) * pow(luma, .7);
    c = mix(max(dark, c * ${survivorCode[survivor]}), c, uPower);
    if (uTint.a < .001) return c;
    float light = dot(c, vec3(.2126, .7152, .0722));
    vec3 dyed = mix(vec3(light), c, .22) * uTint.rgb / (dot(uTint.rgb, vec3(.2126, .7152, .0722)) * .6 + .30);
    return mix(c, dyed, uTint.a * .92);
  }
  /** The lava lamp, with the shadow its own table casts on the floor. */
  vec3 lampLight(vec3 baked, vec3 p, vec3 n) {
    vec3 to = vec3(-4.27, 1.10, 2.68) - p;
    float d = length(to);
    float lit = max(dot(n, to / d), 0.) / (.10 + d * d) * .085;
    if (p.y < .87) {
      vec2 at = abs((p + to * (.88 - p.y) / to.y).xz - vec2(-4.25, 2.42)) - vec2(.22, .43);
      lit *= smoothstep(-.05, .07, max(at.x, at.y));
    }
    return pow(baked, vec3(.62)) * vec3(.50, .17, 1.) * lit * uLamp;
  }
  /** Light that enters through the open shutter in the south wall. */
  vec3 gateLight(vec3 baked, vec3 p, vec3 n) {
    if (uGate < .001) return vec3(0.);
    vec3 to = vec3(clamp(p.x, -1.2, 1.2), 1.2 * uGate, 4.5) - p;
    float d = length(to);
    to /= d;
    float shape = max(to.z, 0.) * (.16 + .84 * max(dot(n, to), 0.)) / (1. + d * d * .10);
    // Neon spilling over the frame and the wall around the opening
    vec2 out_ = max(abs(p.xy - vec2(0., 1.31 * uGate)) - vec2(1.36, 1.31 * uGate), 0.);
    shape += exp(-length(out_) * 2.3) * smoothstep(3.9, 4.4, p.z) * .30;
    return pow(baked, vec3(.62)) * vec3(.012, 1., .062) * shape * uGate * 3.6;
  }
`

/** Unlit material: all the light is already in the baked texture. */
export function bakedMaterial(map: THREE.Texture, survivor: Survivor, detail: boolean, { mural = false, neon = false, lamp = true } = {}) {
  const material = new THREE.MeshBasicMaterial({ map, toneMapped: false })
  material.customProgramCacheKey = () => `baked-${survivor}-${detail}-${mural}-${neon}-${lamp}`
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, roomUniforms)
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vRoom;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvRoom = (modelMatrix * vec4(transformed, 1.)).xyz;')
    const grain = detail ? /* glsl */`
      vec3 n = abs(facing);
      vec2 p = n.x > n.y && n.x > n.z ? vRoom.zy : n.y > n.z ? vRoom.xz : vRoom.xy;
      diffuseColor.rgb *= mix(1., texture2D(uDetail, p * 1.3).r * 2., .34);
    ` : ''
    // The paint takes the light already baked on the concrete, so it belongs to the wall
    const paint = mural ? /* glsl */`
      if (vRoom.x > 4.46) {
        float spray = texture2D(uPaint, clamp((vRoom.zy - uWall.xy) / uWall.zw, 0., 1.)).r;
        vec2 at = (vRoom.zy - uMural.xy) / uMural.zw;
        vec4 art = texture2D(uLogo, clamp(at, 0., 1.)) * step(0., at.x) * step(at.x, 1.) * step(0., at.y) * step(at.y, 1.);
        float grit = texture2D(uDetail, vRoom.zy * 2.7).r - .5;
        float cover = smoothstep(.16, .62, spray + grit * .5);
        float lit = pow(dot(diffuseColor.rgb, vec3(.2126, .7152, .0722)) / .17, .8);
        vec3 haze = mix(diffuseColor.rgb, vec3(.23, .045, .98) * lit * .8, spray * .13);
        // White paint stays under the bloom threshold
        diffuseColor.rgb = mix(haze, min(art.rgb / max(art.a, .001) * min(lit, 1.15), vec3(.62, .60, .95)), art.a * cover * .96);
      }
    ` : ''
    // Around the L only: take away or boost the violet part of the baked light
    const tube = neon ? /* glsl */`
      if (vRoom.z < -4. && vRoom.y > 1.5) {
        float slant = (vRoom.y - 2.4) * .22;
        float near = smoothstep(-.42, -.16, vRoom.x - slant) * smoothstep(1.02, .66, vRoom.x - slant) * smoothstep(1.5, 1.8, vRoom.y);
        // Violet barely reaches the green channel, so green tells how the bare concrete is lit
        float bare = min(diffuseColor.g, .16 + diffuseColor.g * .2);
        vec3 dead = min(diffuseColor.rgb, bare * vec3(.98, .94, 1.22) * .82);
        float violet = smoothstep(.02, .16, diffuseColor.b - diffuseColor.g * 1.2);
        diffuseColor.rgb = max(vec3(0.), mix(dead, diffuseColor.rgb, mix(1., uNeon, near * violet)));
      }
    ` : ''
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>\nvarying vec3 vRoom;\n${mural ? 'uniform sampler2D uPaint, uLogo; uniform vec4 uWall, uMural;' : ''}\n${neon ? 'uniform float uNeon;' : ''}\n${powerFunction(survivor)}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
        vec3 facing = normalize(cross(dFdx(vRoom), dFdy(vRoom)));
        ${grain}
        ${paint}
        ${tube}
        diffuseColor.rgb = roomPower(diffuseColor.rgb) + gateLight(diffuseColor.rgb, vRoom, facing)${lamp ? ' + lampLight(diffuseColor.rgb, vRoom, facing)' : ''};`)
  }
  return material
}

/** Polished slab: baked diffuse light plus a blurred mirror image. Used by Reflector. */
export const floorShader = {
  name: 'RoomFloor',
  uniforms: {
    color: { value: null }, tDiffuse: { value: null }, textureMatrix: { value: null },
    uMap: { value: null }, uPower: { value: 1 }, uDetail: { value: null }, uGate: { value: 0 },
    uTint: { value: new THREE.Vector4() }, uLamp: { value: 1 },
  },
  vertexShader: /* glsl */`
    uniform mat4 textureMatrix;
    varying vec4 vMirror; varying vec2 vUv; varying vec3 vRoom;
    void main() {
      vUv = uv; vMirror = textureMatrix * vec4(position, 1.);
      vRoom = (modelMatrix * vec4(position, 1.)).xyz;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
    }`,
  fragmentShader: /* glsl */`
    uniform vec3 color; uniform sampler2D tDiffuse; uniform sampler2D uMap;
    varying vec4 vMirror; varying vec2 vUv; varying vec3 vRoom;
    ${powerFunction('moon')}
    void main() {
      vec3 baked = texture2D(uMap, vec2(vUv.x, 1. - vUv.y)).rgb;
      vec3 base = roomPower(baked) + gateLight(baked, vRoom, vec3(0., 1., 0.)) + lampLight(baked, vRoom, vec3(0., 1., 0.));
      float grain = texture2D(uDetail, vRoom.xz * 1.3).r;
      float patches = texture2D(uDetail, vRoom.xz * .11 + .37).r;
      base *= mix(1., grain * 2., .34);
      vec3 view = normalize(cameraPosition - vRoom);
      float fresnel = .09 + .91 * pow(1. - clamp(view.y, 0., 1.), 3.2);
      vec2 uv = vMirror.xy / vMirror.w;
      float spread = mix(.0035, .015, smoothstep(.35, .62, patches));
      vec3 mirror = vec3(0.); float total = 0.;
      float turn = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) * 6.2832;
      for (int i = 0; i < 14; i++) {
        float f = (float(i) + .5) / 14.; float a = float(i) * 2.39996 + turn;
        vec2 o = vec2(cos(a), sin(a) * 2.2) * sqrt(f) * spread;
        mirror += texture2D(tDiffuse, uv + o).rgb; total += 1.;
      }
      float gloss = mix(.95, .4, smoothstep(.35, .62, patches));
      gl_FragColor = vec4(base + mirror / total * fresnel * gloss, 1.);
      #include <colorspace_fragment>
    }`,
}

/** Macintosh glass: official isotype with faint scanlines. */
export function screenMaterial(symbol: THREE.Texture) {
  return new THREE.ShaderMaterial({
    uniforms: { uSymbol: { value: symbol }, uAspect: { value: 1.143 }, uTime: roomUniforms.uTime, uFace: roomUniforms.uFace },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: /* glsl */`
      uniform sampler2D uSymbol; uniform float uAspect, uTime, uFace; varying vec2 vUv;
      void main() {
        // Idle screen: the face drifts and bounces off the edges. It starts in the middle
        vec2 glass = vec2(uAspect, 1.), face = vec2(1.3, 1.) * .34;
        vec2 bounce = 1. - abs(1. - 2. * fract(uTime * vec2(.083, .1013) + .25));
        vec2 p = (vUv * glass - bounce * (glass - face)) / face;
        vec4 mark = texture2D(uSymbol, p) * step(0., p.x) * step(p.x, 1.) * step(0., p.y) * step(p.y, 1.);
        vec3 c = mix(vec3(.018, .008, .055), mark.rgb, mark.a * .8 * uFace);
        c *= (.84 + .16 * sin(vUv.y * 700.)) * (1. - 1.1 * dot(vUv - .5, vUv - .5));
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  })
}

/** 8 x 8 letters used by the rain outside. */
function glyphTexture() {
  const cell = 128
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = cell * 8
  const context = canvas.getContext('2d')!
  context.fillStyle = '#000'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#fff'
  context.font = `700 ${cell * .82}px "JetBrains Mono", ui-monospace, "Hiragino Sans", "Noto Sans JP", monospace`
  context.textAlign = 'center'
  context.textBaseline = 'middle'
  const glyphs = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789{}<>/$#=アイウエオカキクケコサシスセソタツテナニヌネ']
  for (let i = 0; i < 64; i++) context.fillText(glyphs[i % glyphs.length]!, (i % 8 + .5) * cell, (Math.floor(i / 8) + .54) * cell)
  const texture = new THREE.CanvasTexture(canvas)
  texture.anisotropy = 4
  return texture
}

/**
 * What is behind the shutter: a green digital void where black letters fall.
 * The layers sit at real depths outside the wall, so they shift as the visitor walks.
 */
export function outsideMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uGlyphs: { value: glyphTexture() }, uTime: { value: 0 } },
    vertexShader: 'varying vec3 vRoom; void main() { vec4 p = modelMatrix * vec4(position, 1.); vRoom = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: /* glsl */`
      uniform sampler2D uGlyphs; uniform float uTime; varying vec3 vRoom;
      float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
      float rain(vec2 p, float layer) {
        vec2 q = p / vec2(-.15, .18); // Seen from the room, looking south
        q.x += layer * .37;
        vec2 dx = dFdx(q) / 8., dy = dFdy(q) / 8.;
        float column = floor(q.x);
        float seed = hash(vec3(column + 300., layer, 7.));
        q.y += uTime * mix(2.4, 7.5, seed) + seed * 90.;
        float row = floor(q.y);
        // Each column repeats a string of letters; its lowest letter leads and is the darkest
        float period = floor(mix(16., 34., hash(vec3(column + 300., layer, 3.))));
        float size = period * mix(.45, .8, hash(vec3(column + 300., layer, 5.)));
        float place = mod(row, period);
        float ink = place < size ? 1. - .8 * place / size : 0.;
        float pick = hash(vec3(column + 300., mod(row, 512.), layer + floor(uTime * .8 + seed * 9.)));
        float index = floor(pick * 64.);
        vec2 cell = vec2(mod(index, 8.), 7. - floor(index / 8.));
        return textureGrad(uGlyphs, (cell + fract(q)) / 8., dx, dy).r * ink * step(.22, hash(vec3(column + 300., layer, 11.)));
      }
      void main() {
        vec3 ray = normalize(vRoom - cameraPosition);
        // Fixed to the opening, not to the eyes: a gradient that follows the view looks like a stain
        float haze = smoothstep(.35, 1.9, length(vRoom.xy - vec2(0., 1.31)));
        // #00FF41 falling towards #008F11, always under the bloom threshold: glare would wash the letters out
        vec3 c = mix(vec3(.0, .90, .047), vec3(.0, .275, .0056), haze * .8);
        for (int i = 5; i >= 0; i--) {
          float layer = float(i);
          float depth = .22 + layer * .55 + layer * layer * .24;
          vec3 p = cameraPosition + ray * (4.5 + depth - cameraPosition.z) / max(ray.z, .001);
          c = mix(c, vec3(.0, .004, .001), min(1., rain(p.xy, layer) * 1.35) * exp(-layer * .26));
        }
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  })
}

/** Tileable mid-gray grain that keeps concrete crisp at arm's length. */
export function detailTexture() {
  const size = 256
  const data = new Float32Array(size * size)
  let seed = 7
  const random = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
  for (const [cells, weight] of [[4, .30], [16, .26], [64, .24], [256, .20]] as const) {
    const grid = Float32Array.from({ length: cells * cells }, random)
    const at = (x: number, y: number) => grid[(y % cells) * cells + x % cells]!
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const u = x / size * cells, v = y / size * cells
      const i = Math.floor(u), j = Math.floor(v), a = u - i, b = v - j
      const s = a * a * (3 - 2 * a), t = b * b * (3 - 2 * b)
      data[y * size + x]! += weight * ((at(i, j) * (1 - s) + at(i + 1, j) * s) * (1 - t) + (at(i, j + 1) * (1 - s) + at(i + 1, j + 1) * s) * t)
    }
  }
  const pixels = new Uint8Array(size * size * 4)
  data.forEach((value, index) => pixels.fill(Math.round(value * 255), index * 4, index * 4 + 4))
  const texture = new THREE.DataTexture(pixels, size, size)
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping
  texture.magFilter = THREE.LinearFilter
  texture.minFilter = THREE.LinearMipmapLinearFilter
  texture.generateMipmaps = true
  texture.anisotropy = 4
  texture.needsUpdate = true
  return texture
}

/** Night sky behind the barred window, with the moon that lights the floor. */
export function skyMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: roomUniforms.uTime },
    vertexShader: 'varying vec3 vRoom; void main() { vec4 p = modelMatrix * vec4(position, 1.); vRoom = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    fragmentShader: /* glsl */`
      uniform float uTime; varying vec3 vRoom;
      float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3. - 2. * f);
        return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + 1.), f.x), f.y);
      }
      float fbm(vec2 p) { float v = 0., a = .5; for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + 17.; a *= .5; } return v; }
      void main() {
        vec3 eye = vec3(cameraPosition.x, abs(cameraPosition.y), cameraPosition.z);
        // Where this line of sight goes, per metre outwards: layers at a real distance slide apart
        vec2 way = (vRoom.xy - eye.xy) / max(eye.z - vRoom.z, .2);

        // A real moon would leave the opening after a few steps: it only follows part of the way
        float reach = distance(eye, vec3(3.15, 2.55, -4.7));
        float near = 1. - smoothstep(1.5, 8., reach);
        vec2 center = vec2(3.085 + clamp(eye.x, -4.4, 4.4) * .10, mix(2.75, 2.78, near));
        float radius = .098 * pow(clamp(reach, 1.2, 9.) / 5., .75);
        vec2 p = (vRoom.xy - center) / radius;
        float d = length(p);
        float edge = fwidth(d);

        vec3 sky = mix(vec3(.0050, .0085, .0270), vec3(.0012, .0022, .0085), smoothstep(.05, .55, way.y));
        sky += vec3(.030, .050, .120) * exp(-d * .42) + vec3(.10, .14, .26) * exp(-max(d - 1., 0.) * 3.2);

        vec2 cell = way * 62.;
        vec2 id = floor(cell);
        vec2 seat = vec2(hash(id), hash(id + 40.)) * .6 + .2;
        float size = clamp(fwidth(cell.x) * 1.1, .05, .30);
        float star = step(.93, hash(id + 9.)) * smoothstep(size, 0., length(fract(cell) - seat)) * (.2 + .8 * pow(hash(id + 23.), 3.));
        sky += vec3(.40, .50, .75) * star * smoothstep(1.6, 4., d);

        // Flat like the real one: seas, rays and a barely darker rim
        float seas = smoothstep(.42, .66, fbm(p * 1.25 + vec2(4.2, 7.7)));
        float grain = fbm(p * 6. + 3.);
        vec3 moon = vec3(.80, .87, 1.) * (.72 - .36 * seas + .20 * (grain - .5));
        moon *= .70 + .30 * sqrt(max(0., 1. - d * d));
        vec3 c = mix(sky, moon, smoothstep(1. + edge, 1. - edge, d));

        // Two sheets of cloud, the closer one darker and faster, silvered around the moon
        for (int i = 0; i < 2; i++) {
          float close = float(i);
          vec2 q = way * mix(vec2(5., 15.), vec2(3., 8.), close) + eye.xy * mix(.05, .22, close);
          q.x += uTime * mix(.012, .030, close);
          float body = smoothstep(mix(.50, .54, close), .82, fbm(q + close * 31.));
          vec3 lit = mix(vec3(.0040, .0065, .0190), mix(vec3(.20, .25, .38), vec3(.085, .11, .19), close), exp(-d * .5));
          c = mix(c, lit, body * mix(.55, .80, close));
        }

        // Far rooftops, only in sight from the back of the room
        for (int i = 0; i < 2; i++) {
          float close = float(i);
          float away = mix(150., 60., close);
          float x = eye.x + way.x * away, y = eye.y + way.y * away;
          float block = floor(x / mix(13., 9., close));
          float roof = mix(9., 3.6, close) + mix(9., 4.2, close) * hash(vec2(block, 3. + close * 8.));
          vec2 pane = vec2(x, y) / mix(vec2(1.7, 2.2), vec2(1.2, 1.7), close);
          vec2 inside = step(vec2(.3), fract(pane)) * step(fract(pane), vec2(.72));
          float lamp = inside.x * inside.y * step(.945, hash(floor(pane) + close * 70.)) * step(y, roof - 1.2);
          vec3 wall = mix(vec3(.0030, .0048, .0150), vec3(.0008, .0012, .0045), close);
          c = mix(c, wall + vec3(.34, .20, .07) * lamp, smoothstep(.12, -.12, y - roof));
        }

        // The thickness of the wall shades the edges of the opening
        vec2 rim = min(vRoom.xy - vec2(2.35, 2.15), vec2(3.95, 2.95) - vRoom.xy);
        c *= mix(.35, 1., smoothstep(-.04, .16, min(rim.x, rim.y)));
        gl_FragColor = vec4(c, 1.);
        #include <colorspace_fragment>
      }`,
  })
}
