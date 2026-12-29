<script setup lang="ts">
import { computed, ref, onMounted, onBeforeUnmount, nextTick } from 'vue'
import { playlists } from '../data/playlists'
import { SoundCloudWidget, widgetUrl } from '../lib/room/soundcloud'
import type { RoomEngine, InteractionId, MusicState } from '../lib/room/RoomEngine'

const host = ref<HTMLElement | null>(null)
const loading = ref(true)
const progress = ref(0)
// index.html already shows the same symbol spinning: continue its turn instead of starting over
const firstPaint = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? performance.now()
const splashDelay = `${Math.round(firstPaint - performance.now())}ms`
const error = ref('')
const locked = ref(false)
const target = ref<{ id: InteractionId; label: string } | null>(null)
const screenOpen = ref(false)
const paint = ref<'off' | 'on' | 'done'>('off')
const panel = ref(false)
const music = ref<MusicState>('off')
const noSignal = ref(false)
const muted = ref(false)
const player = ref<HTMLIFrameElement | null>(null)
// Mobile prepares the silent widget when looking at the stereo so its real Play can receive the first tap.
const playerUrl = ref('')
const isMobile = ref(false)
const playerReady = ref(false)
const musicUnlocked = ref(false)
const nativeMusicStart = computed(() => isMobile.value && !musicUnlocked.value && music.value === 'off'
  && !noSignal.value && target.value?.id === 'music' && !loading.value && !error.value && !screenOpen.value && !panel.value && paint.value === 'off')
const interactionButton = ref<HTMLButtonElement | null>(null)
const dialog = ref<HTMLElement | null>(null)
const dialogClose = ref<HTMLButtonElement | null>(null)
let engine: RoomEngine | null = null
let widget: SoundCloudWidget | null = null
let volumeTimer: ReturnType<typeof setInterval> | undefined
let tuneTimer: ReturnType<typeof setTimeout> | undefined
let signalTimer: ReturnType<typeof setTimeout> | undefined
let pauseTimer: ReturnType<typeof setTimeout> | undefined
let finishTimer: ReturnType<typeof setTimeout> | undefined
let tuned = false
let songTitle = ''
let disposed = false
const controller = new AbortController()
const knob = ref({ x: 0, y: 0 })
let stickPointer: number | null = null

function setMobile() { isMobile.value = matchMedia('(max-width: 767px), (pointer: coarse)').matches }
function reloadRoom() { window.location.reload() }
function triggerInteraction() { engine?.interact() }
function interact(id: InteractionId) {
  if (id === 'computer') {
    if (music.value !== 'off') musicOff()
    engine?.openComputer()
  } else if (id === 'cans') engine?.paint()
  else if (id === 'music') toggleMusic()
  else if (id === 'gate') engine?.toggleGate()
  else engine?.toggleLocker(id)
}
function showCredits() {
  engine?.pause()
  panel.value = true
  void nextTick(() => dialogClose.value?.focus())
}
function setMusic(state: MusicState) {
  music.value = state
  engine?.setMusic(state, songTitle)
}
function toggleMusic() {
  if (isMobile.value && !musicUnlocked.value && music.value === 'off') return
  if (music.value === 'off') tuneIn()
  else musicOff()
}
function tuneIn() {
  const source = playlists[0]
  if (!source) return
  noSignal.value = false
  tuned = false
  setMusic('tuning')
  // Created only after the visitor turns the stereo on; entering the room stays silent.
  if (!playerUrl.value) playerUrl.value = widgetUrl(source, { autoPlay: true })
  // Retry through the API if the widget has not already started itself.
  tuneTimer = setTimeout(() => { tuned = true; startSong() }, 1400)
  signalTimer = setTimeout(() => {
    musicOff()
    noSignal.value = true
    signalTimer = setTimeout(() => { noSignal.value = false }, 3000)
  }, 12000)
}
function startSong() {
  if (music.value !== 'tuning' || !tuned || !playerReady.value) return
  widget?.setVolume((engine?.musicLevel() ?? 1) * 100)
  widget?.play()
}
function musicOff() {
  clearTimeout(tuneTimer)
  clearTimeout(signalTimer)
  clearTimeout(pauseTimer)
  clearTimeout(finishTimer)
  if (music.value === 'tuning') musicUnlocked.value = false
  widget?.pause()
  setMusic('off')
}
function closePanel() {
  panel.value = false
  engine?.resume()
  void nextTick(() => interactionButton.value?.focus())
}
function closeScreen() { engine?.closeComputer() }
function toggleMute() {
  if (!engine) return
  muted.value = engine.sounds.muted = !engine.sounds.muted
}
function putCanDown() { engine?.putCanDown() }
function reset() {
  panel.value = false
  screenOpen.value = false
  engine?.reset()
}
/** Analog stick: a light push walks slowly, a full push walks at normal pace. */
function moveStick(event: PointerEvent) {
  const pad = event.currentTarget as HTMLElement
  if (event.type === 'pointerdown') {
    if (stickPointer !== null) return
    stickPointer = event.pointerId
    pad.setPointerCapture(event.pointerId)
  }
  if (event.pointerId !== stickPointer) return
  const rect = pad.getBoundingClientRect()
  const reach = rect.width / 2 - 14
  let x = (event.clientX - rect.left - rect.width / 2) / reach
  let y = (event.clientY - rect.top - rect.height / 2) / reach
  const length = Math.hypot(x, y)
  if (length > 1) { x /= length; y /= length }
  knob.value = { x: x * reach, y: y * reach }
  engine?.setStick(length < .12 ? 0 : x, length < .12 ? 0 : -y)
}
function releaseStick(event: PointerEvent) {
  if (event.pointerId !== stickPointer) return
  stickPointer = null
  knob.value = { x: 0, y: 0 }
  engine?.setStick(0, 0)
}
function onKey(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (panel.value) closePanel()
    else if (paint.value !== 'off') putCanDown()
    else closeScreen()
  }
  if (event.key === 'Tab' && panel.value) {
    // Keep keyboard focus in the open panel.
    const nodes = dialog.value?.querySelectorAll<HTMLElement>('button, a[href], iframe')
    if (!nodes?.length) return
    const first = nodes[0]!
    const last = nodes[nodes.length - 1]!
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus() }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus() }
  }
}
onMounted(async () => {
  setMobile()
  widget = new SoundCloudWidget(() => player.value, {
    ready: () => { playerReady.value = true; startSong() },
    playRequested: () => {
      if (!nativeMusicStart.value) return
      // The tap lands on SoundCloud's own Play. Pause the priming attempt while the hand
      // reaches the knob; the same media element can then resume at the point of contact.
      widget?.pause()
      musicUnlocked.value = true
      engine?.interact()
    },
    play: () => {
      clearTimeout(pauseTimer)
      clearTimeout(finishTimer)
      if (music.value === 'off') { widget?.pause(); return }
      clearTimeout(signalTimer)
      setMusic('on')
    },
    // Paused from outside the room, for example with the keyboard media keys
    pause: () => {
      clearTimeout(pauseTimer)
      pauseTimer = setTimeout(() => {
        if (music.value === 'on') musicOff()
      }, 1500)
    },
    finish: () => { finishTimer = setTimeout(() => { if (music.value === 'on') widget?.restart() }, 1000) },
    title: value => {
      songTitle = value
      if (music.value === 'on') setMusic('on')
    },
  })
  volumeTimer = setInterval(() => { if (music.value === 'on' && engine) widget?.setVolume(engine.musicLevel() * 100) }, 250)
  window.addEventListener('resize', setMobile, { signal: controller.signal })
  window.addEventListener('keydown', onKey, { signal: controller.signal })
  try {
    const { RoomEngine: Engine } = await import('../lib/room/RoomEngine')
    if (disposed || !host.value) return
    engine = new Engine(host.value, {
      progress: value => { progress.value = value },
      target: value => {
        target.value = value
        const source = playlists[0]
        if (isMobile.value && value?.id === 'music' && source && !playerUrl.value) {
          playerUrl.value = widgetUrl(source)
        }
      },
      interact,
      screen: open => { screenOpen.value = open },
      paint: state => { paint.value = state },
      lock: value => { locked.value = value },
      error: message => { error.value = message },
    })
    muted.value = engine.sounds.muted
    await engine.load()
    if (disposed) return
    loading.value = false
    engine.enter()
  } catch (cause) {
    if (!disposed) error.value = 'The room could not be loaded. You can still explore Psy Labs OS.'
    console.error('Room initialization failed:', cause)
  }
})
onBeforeUnmount(() => {
  disposed = true
  clearInterval(volumeTimer)
  for (const timer of [tuneTimer, signalTimer, pauseTimer, finishTimer]) clearTimeout(timer)
  widget?.dispose()
  controller.abort()
  engine?.dispose()
})
</script>

<template>
  <main class="lab-room">
    <div ref="host" class="room-viewport" />
    <div v-show="!screenOpen" class="room-vignette" aria-hidden="true" />

    <section v-if="error" class="room-overlay" aria-live="assertive">
      <div class="entry-card">
        <img class="entry-logo" src="/brand/psy-wordmark-yellow.png" alt="Psy Labs" />
        <p>{{ error }}</p>
        <a class="room-primary" href="/desktop">Go to desktop</a>
        <button class="room-secondary" @click="reloadRoom">Reload room</button>
      </div>
    </section>

    <Transition name="reveal">
      <div v-if="!error && loading" class="room-loader">
        <div role="progressbar" :aria-valuenow="progress" aria-valuemin="0" aria-valuemax="100" aria-label="Loading the room">
          <img class="splash-symbol" src="/isotipo_violeta.svg" alt="" :style="{ animationDelay: splashDelay }" />
        </div>
      </div>
    </Transition>

    <template v-if="!loading && !error && !screenOpen && !panel && paint === 'off'">
      <div v-if="locked || isMobile" class="room-reticle" :class="{ 'has-target': target }" aria-hidden="true"><span /></div>
      <button v-if="target && !nativeMusicStart" ref="interactionButton" class="interaction-prompt" aria-live="polite" @click="triggerInteraction">
        <template v-if="target.id === 'music' && music === 'tuning'">Tuning in...</template>
        <template v-else-if="target.id === 'music' && noSignal">No signal</template>
        <template v-else><kbd v-if="!isMobile">E</kbd>{{ target.label }}</template>
      </button>
      <footer class="room-footer">
        <p>{{ locked ? 'WASD to walk. Shift to run. E to interact. Esc to free the mouse.' : 'Click to look around. WASD to walk. Shift to run. E to interact.' }}</p>
        <div>
          <button v-if="music !== 'off'" @click="musicOff">Turn music off</button>
          <button :aria-pressed="muted" @click="toggleMute">{{ muted ? 'Sounds off' : 'Sounds on' }}</button>
          <button @click="reset">Back to entrance</button>
          <a href="/desktop">Desktop</a>
          <button @click="showCredits">Credits</button>
        </div>
      </footer>
      <div v-if="isMobile" class="walk-stick" role="application" aria-label="Walk: drag in any direction" @pointerdown.prevent="moveStick" @pointermove="moveStick" @pointerup="releaseStick" @pointercancel="releaseStick" @lostpointercapture="releaseStick">
        <span :style="{ transform: `translate(${knob.x}px, ${knob.y}px)` }" />
      </div>
    </template>

    <div v-if="paint !== 'off'" class="paint-hint">
      <p v-if="paint === 'on'" role="status">{{ isMobile ? 'Drag to paint. Tap once to paint it all.' : 'Hold and drag to paint. Click once to paint it all.' }}</p>
      <button @click="putCanDown"><kbd v-if="!isMobile">Esc</kbd>Put the can down</button>
    </div>

    <button v-if="screenOpen" class="screen-exit" aria-label="Back to the room" @click="closeScreen"><kbd>Esc</kbd></button>

    <div v-if="panel" class="discovery-backdrop" @click.self="closePanel">
      <section ref="dialog" class="discovery-card" role="dialog" aria-modal="true" aria-labelledby="panel-title">
        <button ref="dialogClose" class="discovery-close" aria-label="Return to the room" @click="closePanel">×</button>
        <h2 id="panel-title">Credits</h2>
        <p class="room-credit">
          Macintosh: <a href="https://sketchfab.com/3d-models/cortland-256k-personal-computer-system-bef3849d10404471bba927679c0540e1" target="_blank" rel="noopener">Cortland 256k Personal Computer System</a> by MJGOODWINART,
          <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>, modified.<br />
          Music: played from <a href="https://soundcloud.com/super_robin" target="_blank" rel="noopener">SoundCloud</a>.
        </p>
      </section>
    </div>
    <!-- The first mobile tap reaches the real widget control, not an API message. -->
    <span v-if="nativeMusicStart" class="native-music-label" aria-live="polite">{{ playerReady ? target?.label : 'Tuning in...' }}</span>
    <div v-if="playerUrl" class="sound-source" :class="{ 'is-control': nativeMusicStart && playerReady }">
      <iframe ref="player" :src="playerUrl" title="Sound system" allow="autoplay; encrypted-media" scrolling="no" :aria-hidden="!(nativeMusicStart && playerReady)" :tabindex="nativeMusicStart && playerReady ? 0 : -1" />
    </div>
  </main>
</template>

<style scoped>
.lab-room { position:fixed; inset:0; overflow:hidden; background:#0b0b16; color:#f3f2ee; font-family:var(--font-body); user-select:none; -webkit-user-select:none; }
.room-viewport { position:absolute; inset:0; touch-action:none; }
.room-viewport :deep(canvas) { display:block; width:100%; height:100%; outline:none; }
.room-vignette { position:absolute; inset:0; pointer-events:none; box-shadow:inset 0 0 20vw #05050c88; }
.room-overlay { position:absolute; inset:0; z-index:4; display:flex; align-items:center; padding:8vw; background:#07070dfa; }
.room-loader { position:absolute; inset:0; z-index:4; display:grid; place-items:center; background:#05050a; }
.reveal-leave-active { transition:opacity .9s ease; pointer-events:none; }
.reveal-leave-to { opacity:0; }
.entry-card { max-width:470px; }
.entry-logo { display:block; width:min(400px,76vw); height:auto; margin:0 0 34px; }
.entry-card>p { font-size:14px; line-height:1.6; color:#c5bfd4; }
.room-primary { display:flex; align-items:center; justify-content:space-between; gap:30px; width:100%; max-width:290px; min-height:49px; padding:14px 18px; background:var(--color-psy-yellow); color:#111018; font-size:12px; font-weight:700; text-decoration:none; border:0; cursor:pointer; transition:background .2s; }
.room-primary:hover { background:#fff083; }
.room-secondary { display:block; margin-top:18px; padding:4px 0; background:none; border:0; color:#c5bfd4; font-size:13px; text-decoration:none; cursor:pointer; }
.room-secondary:hover { color:white; }
.room-credit { font-size:14px; line-height:1.6; color:#c5bfd4; }
.room-credit a { color:inherit; text-decoration:underline; text-underline-offset:2px; }

.room-reticle { position:absolute; top:50%; left:50%; width:14px; height:14px; transform:translate(-50%,-50%); border:1px solid #ffffff33; border-radius:50%; pointer-events:none; display:grid; place-items:center; }
.room-reticle span { width:2px; height:2px; background:#ffffffaa; border-radius:50%; }
.room-reticle.has-target { border-color:var(--color-psy-yellow); }
.interaction-prompt { position:absolute; bottom:11%; left:50%; transform:translateX(-50%); padding:12px 18px; color:#f3f2ee; background:none; border:0; font-size:18px; font-weight:500; text-shadow:0 0 2px #05050a,0 0 4px #05050a,0 1px 8px #05050a,0 0 18px #05050a,0 0 30px #05050a; white-space:nowrap; cursor:pointer; z-index:3; }
.interaction-prompt kbd { margin-right:10px; color:var(--color-psy-yellow); font-family:inherit; font-weight:700; }
/* At the top: the hand fills the lower half */
.paint-hint { position:absolute; top:26px; left:36px; right:36px; z-index:3; display:flex; justify-content:space-between; align-items:baseline; gap:20px; pointer-events:none; color:#f3f2ee; font-size:15px; text-shadow:0 0 3px #05050a,0 0 12px #05050a; }
.paint-hint button { margin-left:auto; padding:6px 0; color:inherit; background:none; border:0; font-size:inherit; text-shadow:inherit; white-space:nowrap; cursor:pointer; pointer-events:auto; }
.paint-hint kbd { margin-right:10px; color:var(--color-psy-yellow); font-family:inherit; font-weight:700; }
.room-footer { position:absolute; left:36px; right:36px; bottom:25px; display:flex; justify-content:space-between; align-items:center; gap:16px; z-index:3; }
.room-footer p { font-size:12px; color:#b9b3c7; }
.room-footer>div { display:flex; gap:18px; }
.room-footer button,.room-footer a { background:none; border:0; padding:5px 0; color:#cfcadb; font-size:12px; text-decoration:none; cursor:pointer; }
.room-footer button:hover,.room-footer a:hover { color:var(--color-psy-yellow); }
/* Psy_OS on the Macintosh glass, built by RoomEngine */
.room-viewport :deep(.os-page) { position:absolute; left:50%; top:50%; container-type:size; overflow:hidden; border-radius:14px; background:#25173f; opacity:0; pointer-events:none; transition:opacity .25s; }
.room-viewport :deep(.os-page.is-on) { opacity:1; }
.room-viewport :deep(.os-page.is-ready) { pointer-events:auto; }
.room-viewport :deep(.os-page iframe) { display:block; width:100%; height:100%; border:0; background:#050505; }
.room-viewport :deep(.os-boot) { position:absolute; inset:0; display:flex; flex-direction:column; align-items:center; justify-content:center; color:#f3f2ee; background:repeating-linear-gradient(#0000 0 2px,#0000002e 2px 4px),radial-gradient(#25173f,#160d29); pointer-events:none; transition:opacity .35s; }
.room-viewport :deep(.is-ready .os-boot) { opacity:0; }
.room-viewport :deep(.os-boot img) { width:auto; height:96px; }
.room-viewport :deep(.os-boot p) { margin:22px 0 20px; font-family:var(--font-system); font-weight:800; font-size:30px; line-height:1; }
.room-viewport :deep(.os-boot-bar) { width:min(240px,64cqw); height:16px; padding:2px; border:2px solid #f3f2ee; }
.room-viewport :deep(.os-boot-bar span) { display:block; width:0; height:100%; background:repeating-linear-gradient(90deg,var(--color-psy-yellow) 0 8px,#0000 8px 10px); }
.room-viewport :deep(.os-boot-label) { margin-top:14px; font-family:var(--font-code); font-size:12px; color:#cfc6e4; }
.room-viewport :deep(.is-booting .os-boot img) { animation:boot-symbol .7s .15s cubic-bezier(.6,0,.2,1) backwards; }
.room-viewport :deep(.is-booting .os-boot > :not(img)) { animation:boot-in .3s .7s backwards; }
.room-viewport :deep(.is-booting .os-boot-bar span) { animation:boot-bar calc(var(--boot) - 1s) .8s steps(12) forwards; }
.room-viewport :deep(.is-ready .os-boot-bar span) { width:100%; }
/* Sits on the Macintosh casing, under the glass */
.screen-exit { position:absolute; z-index:8; left:50%; bottom:0; transform:translateX(-50%); min-width:88px; height:48px; padding:0; background:none; border:0; cursor:pointer; }
.screen-exit kbd { padding:4px 10px; color:#2b2823; background:#d8cfb6; border:1px solid #6f6753; border-bottom-width:3px; border-radius:5px; font-family:var(--font-code); font-size:12px; }
.screen-exit:hover kbd { background:var(--color-psy-yellow); }
.screen-exit:active kbd { border-bottom-width:1px; }
.discovery-backdrop { position:absolute; inset:0; z-index:9; background:#090811b8; backdrop-filter:blur(9px); display:grid; place-items:center; padding:24px; }
.discovery-card { position:relative; width:min(100%,460px); max-height:85dvh; overflow-y:auto; padding:42px; }
.discovery-close { position:absolute; right:16px; top:12px; padding:6px; background:none; border:0; font-size:24px; color:#c6bed9; cursor:pointer; }
.discovery-card h2 { font-size:28px; line-height:1.15; text-transform:none; letter-spacing:-.03em; margin:0 0 16px; }
.sound-source { position:absolute; left:0; bottom:0; width:320px; height:166px; border:0; opacity:0; pointer-events:none; z-index:-1; }
.sound-source iframe { position:absolute; left:0; top:0; display:block; width:320px; height:166px; border:0; }
/* Classic widget, without artwork: expose only its 43px native Play at (8,11). */
.sound-source.is-control { left:auto; right:24px; bottom:80px; width:43px; height:43px; border-radius:50%; overflow:hidden; opacity:1; pointer-events:auto; z-index:3; }
.sound-source.is-control iframe { left:-8px; top:-11px; }
.native-music-label { position:absolute; right:80px; bottom:91px; z-index:3; font-size:18px; text-shadow:0 1px 8px #05050a; pointer-events:none; }
.walk-stick { position:absolute; left:24px; bottom:74px; z-index:4; width:116px; height:116px; display:grid; place-items:center; background:#15122280; border:1px solid #ffffff30; border-radius:50%; touch-action:none; user-select:none; -webkit-user-select:none; }
.walk-stick span { width:48px; height:48px; background:#f3f2eed9; border-radius:50%; pointer-events:none; }
button:focus-visible,a:focus-visible { outline:2px solid var(--color-psy-yellow); outline-offset:4px; }
@media(max-width:767px) {
 .room-overlay { padding:28px; }
 .room-footer { left:20px;right:20px;bottom:18px;align-items:end; }.room-footer p { display:none; }.room-footer>div { flex-wrap:wrap;gap:0 14px; }.room-footer button,.room-footer a { white-space:nowrap; }.room-footer button,.room-footer a { font-size:12px; }
 .paint-hint { top:20px;left:20px;right:20px;flex-direction:column;gap:6px; }.paint-hint button { margin-left:0;color:var(--color-psy-yellow); }
 .interaction-prompt { right:20px;bottom:78px;left:auto;transform:none;padding:14px 4px; }
 .discovery-card { padding:32px 26px; }.discovery-card h2 { font-size:25px; }
}
@media(prefers-reduced-motion:reduce) { *,*::before,*::after { transition:none!important;animation:none!important; } }
@media(prefers-reduced-motion:reduce) { .room-viewport :deep(.os-boot img),.room-viewport :deep(.os-boot > :not(img)) { animation:none!important; } }
</style>

<style>
/* Unscoped: these names are used from :deep() rules. The symbol starts at the size it has on the 3D glass. */
@keyframes boot-symbol { from { height:min(50cqh,38.5cqw); transform:translateY(58px); } }
@keyframes boot-in { from { opacity:0; } }
@keyframes boot-bar { to { width:100%; } }
</style>
