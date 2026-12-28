import * as THREE from 'three'

const FILES = [
  'step-1', 'step-2', 'step-3', 'step-4', 'step-5', 'step-6',
  'key', 'boot', 'screen-off', 'switch', 'tuning', 'locker-open', 'locker-close', 'locker-locked',
  'spray', 'shake', 'gate', 'gate-slam', 'glass', 'gulp', 'fans', 'fans-down',
  'laugh-1', 'laugh-2', 'laugh-3',
] as const
export type SoundName = typeof FILES[number]
interface PlayOptions {
  at?: THREE.Vector3; gain?: number; rate?: number; pan?: number; delay?: number
  /** Seconds to skip at the start. */
  from?: number
  /** Repeats its middle part until stopped. */
  loop?: boolean
}
export interface Playing { stop(fade?: number): void }

const SILENT: Playing = { stop() {} }
const STORAGE_KEY = 'room-muted'

/** Room sound effects. Everything is optional: a missing file or a blocked context is just silence. */
export class RoomSounds {
  private context: AudioContext | null = null
  private master: GainNode | null = null
  private echo: ConvolverNode | null = null
  private data = new Map<SoundName, ArrayBuffer>()
  private buffers = new Map<SoundName, AudioBuffer>()
  private haze: GainNode | null = null
  private lastStep = 0
  private abort = new AbortController()
  private silenced = false
  private audioSession = (navigator as Navigator & { audioSession?: { type: string } }).audioSession
  private previousSessionType: string | null = null

  constructor() {
    try { this.silenced = localStorage.getItem(STORAGE_KEY) === 'true' } catch { /* Private mode */ }
    const options = { signal: this.abort.signal, capture: true }
    // Browsers keep audio locked until the visitor does something
    for (const type of ['pointerdown', 'pointerup', 'keydown', 'touchend']) window.addEventListener(type, () => this.unlock(), options)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) void this.context?.suspend()
      else void this.context?.resume().catch(() => {})
    }, options)
  }

  get muted() { return this.silenced }
  set muted(value: boolean) {
    this.silenced = value
    try { localStorage.setItem(STORAGE_KEY, String(value)) } catch { /* Private mode */ }
    if (this.context) this.master?.gain.setTargetAtTime(value ? 0 : 1, this.context.currentTime, .03)
    if (!value) this.unlock()
  }

  async load() {
    // Decode while the room loads; the first gesture only needs to resume the context.
    this.prepare()
    await Promise.all(FILES.map(async name => {
      try {
        const response = await fetch(`/sounds/${name}.mp3`, { signal: this.abort.signal })
        if (!response.ok) throw new Error(String(response.status))
        this.data.set(name, await response.arrayBuffer())
        if (this.context) await this.decode(name)
      } catch (cause) {
        if (!this.abort.signal.aborted) console.warn(`Sound "${name}" is not available:`, cause)
      }
    }))
  }

  private async decode(name: SoundName) {
    const data = this.data.get(name)
    if (!data || !this.context) return
    this.data.delete(name)
    const buffer = await this.context.decodeAudioData(data)
    if (!this.abort.signal.aborted) this.buffers.set(name, buffer)
  }

  private unlock() {
    if (this.abort.signal.aborted || document.hidden) return
    // iOS defaults Web Audio to ambient, which follows the ringer's silent switch.
    // Declare the room as media playback without changing the device's mute or volume.
    if (!this.silenced && this.audioSession && this.previousSessionType === null) {
      try {
        const previous = this.audioSession.type
        this.audioSession.type = 'playback'
        this.previousSessionType = previous
      } catch { /* Audio Session is optional; keep the normal Web Audio path. */ }
    }
    this.prepare()
    if (this.context && this.context.state !== 'running') void this.context.resume().catch(() => {})
  }

  /** Preparing and decoding does not start playback or unlock browser audio. */
  private prepare() {
    if (this.abort.signal.aborted) return
    if (!this.context) {
      try { this.context = new AudioContext() } catch { return }
      const { context } = this
      this.master = context.createGain()
      this.master.gain.value = this.silenced ? 0 : 1
      this.master.connect(context.destination)
      // Bare concrete room: a short tail of decaying noise, darker as it fades
      const length = Math.floor(context.sampleRate * .9)
      const impulse = context.createBuffer(2, length, context.sampleRate)
      for (let channel = 0; channel < 2; channel++) {
        const samples = impulse.getChannelData(channel)
        let smooth = 0
        for (let i = 0; i < length; i++) {
          const t = i / length
          smooth += (Math.random() * 2 - 1 - smooth) * (.75 - .6 * t)
          samples[i] = smooth * Math.exp(-t * 6.5)
        }
      }
      this.echo = context.createConvolver()
      this.echo.buffer = impulse
      const wet = context.createGain()
      wet.gain.value = .32
      this.echo.connect(wet).connect(this.master)
      // Repeats that only open after drinking from the bottle
      this.haze = context.createGain()
      this.haze.gain.value = 0
      const repeat = context.createDelay(1), again = context.createGain(), dull = context.createBiquadFilter()
      repeat.delayTime.value = .31
      again.gain.value = .56
      dull.type = 'lowpass'
      dull.frequency.value = 1900
      this.haze.connect(repeat).connect(dull).connect(this.master)
      dull.connect(again).connect(repeat)
      for (const name of [...this.data.keys()]) void this.decode(name).catch(() => {})
    }
  }

  /** The ears travel with the camera. */
  listen(camera: THREE.Camera) {
    const { context } = this
    if (!context) return
    const { listener } = context
    const position = camera.getWorldPosition(new THREE.Vector3())
    const forward = camera.getWorldDirection(new THREE.Vector3())
    if (listener.positionX) {
      listener.positionX.value = position.x
      listener.positionY.value = position.y
      listener.positionZ.value = position.z
      listener.forwardX.value = forward.x
      listener.forwardY.value = forward.y
      listener.forwardZ.value = forward.z
    } else { // Older Firefox and Safari
      listener.setPosition(position.x, position.y, position.z)
      listener.setOrientation(forward.x, forward.y, forward.z, 0, 1, 0)
    }
  }

  play(name: SoundName, { at, gain = 1, rate = 1, pan = 0, delay = 0, from = 0, loop = false }: PlayOptions = {}): Playing {
    const { context, master, echo } = this
    const buffer = this.buffers.get(name)
    if (!context || !master || !echo || !buffer || context.state !== 'running') return SILENT
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    if (loop) { source.loop = true; source.loopStart = .3; source.loopEnd = buffer.duration - .2 }
    const volume = context.createGain()
    volume.gain.value = gain
    let output: AudioNode = source.connect(volume)
    if (at) {
      const panner = new PannerNode(context, { panningModel: 'equalpower', refDistance: 1, rolloffFactor: .7, positionX: at.x, positionY: at.y, positionZ: at.z })
      output = output.connect(panner)
    } else if (pan && context.createStereoPanner) {
      const panner = context.createStereoPanner()
      panner.pan.value = pan
      output = output.connect(panner)
    }
    output.connect(master)
    output.connect(echo)
    if (this.haze) output.connect(this.haze)
    source.onended = () => { volume.disconnect(); output.disconnect() }
    source.start(context.currentTime + delay, from)
    return {
      stop(fade = .1) {
        volume.gain.setTargetAtTime(0, context.currentTime, fade / 3)
        try { source.stop(context.currentTime + fade * 1.4) } catch { /* Already over */ }
      },
    }
  }

  /** How much every sound repeats and trails off, 0 to 1. */
  dream(amount: number) { if (this.haze) this.haze.gain.value = amount * .8 }

  /** One footfall. Never the same recording twice in a row; `effort` goes from a stroll (0) to a run (1). */
  step(left: boolean, effort: number, delay = 0) {
    this.lastStep = (this.lastStep + 1 + Math.floor(Math.random() * 5)) % 6
    this.play(FILES[this.lastStep]!, {
      gain: (.30 + .34 * effort) * THREE.MathUtils.randFloat(.85, 1.1),
      rate: THREE.MathUtils.randFloat(.90, 1.02) + effort * .05,
      pan: left ? -.16 : .16,
      delay,
    })
  }

  dispose() {
    this.abort.abort()
    void this.context?.close().catch(() => {})
    if (this.audioSession && this.previousSessionType !== null) {
      try {
        if (this.audioSession.type === 'playback') this.audioSession.type = this.previousSessionType
      } catch { /* The platform may have already ended the audio session. */ }
    }
    this.context = null
    this.buffers.clear()
    this.data.clear()
  }
}
