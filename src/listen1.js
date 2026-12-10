import { invoke, isTauri } from '@tauri-apps/api/core'
const native = isTauri()
// Match the extension request instead of sending the app's tauri:// Origin.
const apiHeaders = { 'User-Agent': 'Mozilla/5.0', Referer: 'https://www.bilibili.com/', Cookie: 'buvid3=0', Origin: '' }
let activeSignal
window.listen1Api = async input => {
  const url = new URL(input)
  url.protocol = 'https:'
  const signal = url.pathname.includes('/search/') ? activeSignal : undefined
  try { return await requestBilibili(url.href, signal) }
  catch (error) { error.listen1Url = url.href; throw error }
}
async function requestBilibili(url, signal) {
  const response = native ? await (await import('@tauri-apps/plugin-http')).fetch(url, { headers: apiHeaders, signal }) :
    await fetch('/__listen1-api?url=' + encodeURIComponent(url), { signal })
  if (!response.ok) throw new Error(`Bilibili HTTP ${response.status}`)
  const data = await response.json()
  if (data.code !== 0 || !data.data) throw new Error(data.message || `Bilibili ${data.code}`)
  return { data }
}
// Related-video requests have their own signal/error path, independent of the original search adapter.
export async function relatedMusic(bvid, { signal } = {}) {
  if (!/^BV[\da-zA-Z]{10}$/.test(bvid)) throw new Error('Invalid video')
  const { data } = await requestBilibili('https://api.bilibili.com/x/web-interface/archive/related?' + new URLSearchParams({ bvid }), signal)
  if (!Array.isArray(data.data)) throw new Error('Invalid recommendations')
  return data.data.slice(0, 40).filter(item => item.bvid && item.title && item.pic && item.owner).map(item => {
    const track = window.listen1Bilibili.bi_convert_song2({ ...item, author: item.owner.name || '', mid: item.owner.mid })
    const seconds = Number(item.duration) || 0
    return { ...track, img_url: coverUrl(track.img_url), bvid: item.bvid, cover: coverUrl(track.img_url), seconds, category: item.tname || item.tnamev2 || '',
      duration: seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '' }
  })
}
window.listen1Bootstrap = (track, success, failure) => {
  // The original provider starts a second asynchronous request without returning it.
  // Scope transport errors to the currently selected track and report them to the UI.
  const onError = event => {
    if (!String(event.reason?.listen1Url).includes('bvid=' + track.id.slice('bitrack_v_'.length))) return
    event.preventDefault()
    window.removeEventListener('unhandledrejection', onError)
    window.dispatchEvent(new CustomEvent('listen1-error', { detail: String(event.reason?.message || event.reason) }))
  }
  window.addEventListener('unhandledrejection', onError)
  Promise.resolve(window.listen1Bilibili.bootstrap_track(track, async sound => {
    window.removeEventListener('unhandledrejection', onError)
    if (window.threadPlayer.currentAudio?.id !== track.id) return
    try {
      const url = native ? await invoke('listen1_stream', { url: sound.url, token: Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('') }) : '/__listen1-media?url=' + encodeURIComponent(sound.url.replace(/^http:/, 'https:'))
      success({ ...sound, url })
    } catch (error) {
      window.dispatchEvent(new CustomEvent('listen1-error', { detail: String(error.message || error) }))
      failure()
    }
  }, () => { window.removeEventListener('unhandledrejection', onError); failure() })).catch(error => {
    window.removeEventListener('unhandledrejection', onError)
    window.dispatchEvent(new CustomEvent('listen1-error', { detail: String(error.message || error) }))
    failure()
  })
}
export function searchMusic(keyword, page = 1, { signal } = {}) {
  if (!keyword.trim() || keyword.length > 100 || !Number.isInteger(page) || page < 1) return Promise.reject(new Error('Invalid search'))
  activeSignal = signal
  // Keep provider error handling local even though its success API has no error callback.
  return new Promise((resolve, reject) => {
    const onAbort = () => finish(null, new Error('Search cancelled or timed out'))
    let settled = false
    const onError = event => {
      if (!String(event.reason?.listen1Url).includes('/search/type')) return
      event.preventDefault()
      finish(null, event.reason instanceof Error ? event.reason : new Error(String(event.reason)))
    }
    const finish = (value, error) => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', onAbort)
      window.removeEventListener('unhandledrejection', onError)
      if (activeSignal === signal) activeSignal = undefined
      if (error) reject(error); else resolve(value)
    }
    if (signal?.aborted) { onAbort(); return }
    signal?.addEventListener('abort', onAbort, { once: true })
    window.addEventListener('unhandledrejection', onError)
    window.listen1Bilibili.search('https://local/?' + new URLSearchParams({ keywords: keyword.trim(), curpage: String(page) })).success(found => {
      finish({ tracks: found.result.map(track => ({ ...track, bvid: track.id.slice('bitrack_v_'.length),
        title: track.title, artist: track.artist, cover: coverUrl(track.img_url), img_url: coverUrl(track.img_url), duration: '' })), pages: Math.max(1, Math.ceil(found.total / 42)) })
    })
  })
}
export function toListen1(track) {
  return { ...track, id: track.id || 'bitrack_v_' + track.bvid, img_url: coverUrl(track.img_url || track.cover),
    source: 'bilibili', source_url: track.source_url || 'https://www.bilibili.com/video/' + track.bvid }
}
export function coverUrl(value) {
  return typeof value === 'string' ? value.replace(/^http:\/\//i, 'https://') : ''
}
export const player = window.threadPlayer
player.setMode('front')
