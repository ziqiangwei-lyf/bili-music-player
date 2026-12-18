import { invoke } from '@tauri-apps/api/core'

export class AndroidPlayer {
  playlist = []
  index = -1
  playing = false
  #state = null
  #receivedAt = 0
  #mode = 0
  #volume = 1
  #pendingQueue = false
  #commands = Promise.resolve()
  #generation = 0
  #busy = 0

  constructor() {
    const refresh = () => {
      if (!document.hidden && !this.#busy && this.currentAudio && !this.#pendingQueue) {
        this.#send('status')
      }
    }
    setInterval(refresh, 250)
    document.addEventListener('visibilitychange', refresh)
  }

  get currentAudio() { return this.playlist[this.index] }
  get currentHowl() {
    if (!this.#state?.id) return null
    return {
      state: () => this.#state?.ready ? 'loaded' : 'loading',
      playing: () => this.playing,
      seek: () => {
        const position = this.#state?.position || 0
        const elapsed = this.playing ? Math.min(500, performance.now() - this.#receivedAt) : 0
        return Math.min(position + elapsed, this.#state?.duration || Infinity) / 1000
      },
      duration: () => (this.#state?.duration || 0) / 1000,
    }
  }
  set loop_mode(value) {
    if (value === this.#mode) return
    this.#mode = value
    if (this.currentAudio && !this.#pendingQueue) this.#send('mode', { mode: value })
  }
  get volume() { return this.#volume }
  set volume(value) {
    this.#volume = value
    if (this.currentAudio && !this.#pendingQueue) this.#send('volume', { volume: value })
  }

  setNewPlaylist(tracks) {
    this.#generation++
    this.playlist = tracks
    this.index = -1
    this.#state = null
    this.playing = false
    this.#pendingQueue = true
  }
  play(index) {
    if (!this.#pendingQueue) {
      this.#send('play', index == null ? {} : { index })
      return
    }
    const tracks = this.playlist.map(({ id, title, artist }) => ({
      id, title, artist, token: Array.from(crypto.getRandomValues(new Uint8Array(32)),
        byte => byte.toString(16).padStart(2, '0')).join(''),
    }))
    this.index = index
    this.#pendingQueue = false
    this.#emit('BG_PLAYER:LOAD', { currentPlaying: this.currentAudio })
    this.#send('queue', { tracks, index, mode: this.#mode, volume: this.#volume })
  }
  pause() { if (this.currentAudio) this.#send('pause') }
  skip(direction) { if (this.currentAudio) this.#send(direction === 'prev' ? 'prev' : 'next') }
  seekTime(seconds) { this.#send('seek', { position: Math.round(seconds * 1000) }) }
  stopAll() {
    this.#generation++
    this.#state = null
    this.playing = false
    this.#pendingQueue = false
    this.#send('stop')
  }

  #emit(type, data) {
    window.dispatchEvent(new CustomEvent('listen1-player', { detail: { type, data } }))
  }
  #send(action, params = {}) {
    const generation = this.#generation
    this.#busy++
    this.#commands = this.#commands.then(async () => {
      if (generation !== this.#generation && action !== 'stop') return
      const state = await invoke('android_playback', { request: { action, ...params } })
      if (generation !== this.#generation || !state.id || this.playlist[state.index]?.id !== state.id) return
      const previous = this.#state
      const changed = this.index !== state.index
      this.#state = state
      this.#receivedAt = performance.now()
      this.index = state.index
      this.playing = state.playing
      if (changed) this.#emit('BG_PLAYER:LOAD', { currentPlaying: this.currentAudio })
      if (state.error && (state.error !== previous?.error || changed)) {
        this.#emit('BG_PLAYER:PLAY_FAILED', { stage: 'load', error: state.error })
      } else if (state.playing && (changed || !previous?.playing)) {
        this.#emit('BG_PLAYER:PLAY_STATE', { reason: 'Playing' })
      } else {
        this.#emit('BG_PLAYER:FRAME_UPDATE')
      }
    }).catch(error => {
      if (generation !== this.#generation || action === 'status') return
      if (action === 'queue') this.#pendingQueue = true
      this.#emit('BG_PLAYER:PLAY_FAILED', { stage: 'play', error: String(error) })
    }).finally(() => { this.#busy-- })
  }
}
