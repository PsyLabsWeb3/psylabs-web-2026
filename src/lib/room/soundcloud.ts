/**
 * Minimal client for the SoundCloud widget postMessage protocol.
 * It avoids loading SoundCloud's remote script in this page.
 */
import type { Playlist } from '../../data/playlists'

const ORIGIN = 'https://w.soundcloud.com'

export function widgetUrl({ url }: Playlist, { autoPlay = false }: { autoPlay?: boolean } = {}) {
  const query = new URLSearchParams({
    url, color: '#843BFD', auto_play: String(autoPlay), hide_related: 'true', show_comments: 'false',
    show_user: 'true', show_reposts: 'false', show_teaser: 'false', visual: 'false', buying: 'false',
    sharing: 'false', download: 'false', show_playcount: 'false', show_artwork: 'false',
  })
  return `${ORIGIN}/player/?${query}`
}

export interface WidgetEvents {
  ready: () => void
  playRequested?: () => void
  play: () => void
  pause: () => void
  finish: () => void
  title: (value: string) => void
}

export class SoundCloudWidget {
  private abort = new AbortController()
  private volume = -1
  private frame: () => HTMLIFrameElement | null
  private playing = false

  constructor(frame: () => HTMLIFrameElement | null, events: WidgetEvents) {
    this.frame = frame
    window.addEventListener('message', event => {
      if (event.origin !== ORIGIN || event.source !== this.frame()?.contentWindow) return
      let data: { method?: string; value?: { title?: string; currentPosition?: number } | null } | null = null
      try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      switch (data?.method) {
        case 'ready':
          this.volume = -1
          this.playing = false
          for (const name of ['play', 'pause', 'finish', 'playProgress']) this.send('addEventListener', name)
          events.ready()
          break
        case 'play':
          this.send('getCurrentSound')
          events.playRequested?.()
          break
        case 'playProgress':
          // iOS can report play at position zero and immediately reject playback.
          if (!this.playing && (data.value?.currentPosition ?? 0) > 0) {
            this.playing = true
            events.play()
          }
          break
        case 'pause': this.playing = false; events.pause(); break
        case 'finish': this.playing = false; events.finish(); break
        case 'getCurrentSound': if (data.value?.title) events.title(data.value.title)
      }
    }, { signal: this.abort.signal })
  }

  private send(method: string, value: unknown = null) {
    this.frame()?.contentWindow?.postMessage(JSON.stringify({ method, value }), ORIGIN)
  }

  play() { this.send('play') }
  pause() { this.send('pause') }
  /** Back to the first song. */
  restart() {
    this.send('skip', 0)
    this.send('seekTo', 0)
    this.send('play')
  }

  setVolume(value: number) {
    const next = Math.round(value)
    if (next === this.volume) return
    this.volume = next
    this.send('setVolume', next)
  }

  dispose() { this.abort.abort() }
}
