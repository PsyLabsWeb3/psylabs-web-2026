/**
 * Minimal client for the SoundCloud widget postMessage protocol.
 * It avoids loading SoundCloud's remote script in this page.
 */
import type { Playlist } from '../../data/playlists'

const ORIGIN = 'https://w.soundcloud.com'

export function widgetUrl({ url, secretToken }: Playlist) {
  const query = new URLSearchParams({
    url, color: '#843BFD', auto_play: 'false', hide_related: 'true', show_comments: 'false',
    show_user: 'true', show_reposts: 'false', show_teaser: 'false', visual: 'false', buying: 'false',
    sharing: 'false', download: 'false', show_playcount: 'false', show_artwork: 'false',
  })
  if (secretToken) query.set('secret_token', secretToken)
  return `${ORIGIN}/player/?${query}`
}

export interface WidgetEvents {
  ready: () => void
  play: () => void
  pause: () => void
  finish: () => void
  title: (value: string) => void
}

export class SoundCloudWidget {
  private abort = new AbortController()
  private volume = -1
  private frame: () => HTMLIFrameElement | null

  constructor(frame: () => HTMLIFrameElement | null, events: WidgetEvents) {
    this.frame = frame
    window.addEventListener('message', event => {
      if (event.origin !== ORIGIN || event.source !== this.frame()?.contentWindow) return
      let data: { method?: string; value?: { title?: string } | null } | null = null
      try { data = typeof event.data === 'string' ? JSON.parse(event.data) : event.data } catch { return }
      switch (data?.method) {
        case 'ready':
          this.volume = -1
          for (const name of ['play', 'pause', 'finish']) this.send('addEventListener', name)
          events.ready()
          break
        case 'play':
          this.send('getCurrentSound')
          events.play()
          break
        case 'pause': events.pause(); break
        case 'finish': events.finish(); break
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
