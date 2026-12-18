import { supportedAudioUrls } from './playback.js'
import { invoke, isTauri } from '@tauri-apps/api/core'
import { installContinuousPlayback } from './continuous-playback.js'
import { playCount } from './recommendations.js'
import { AndroidPlayer } from './android-player.js'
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
let recommendationRetryAt = 0
async function requestBilibili(url, signal, recommendation = false) {
  const limited = 'B站暂时限制了推荐请求，请约两分钟后重试，现有缓存仍可使用。'
  if (recommendation && Date.now() < recommendationRetryAt) throw new Error(limited)
  const response = native ? await (await import('@tauri-apps/plugin-http')).fetch(url, { headers: apiHeaders, signal }) :
    await fetch('/__listen1-api?url=' + encodeURIComponent(url), { signal })
  if (!response.ok) {
    if (recommendation && [412, 429].includes(response.status)) {
      recommendationRetryAt = Date.now() + 120000
      throw new Error(limited)
    }
    throw new Error(`Bilibili HTTP ${response.status}`)
  }
  const data = await response.json()
  if (data.code !== 0 || !data.data) throw new Error(data.message || `Bilibili ${data.code}`)
  return { data }
}
// Related-video requests have their own signal/error path, independent of the original search adapter.
export async function relatedMusic(bvid, { signal } = {}) {
  if (!/^BV[\da-zA-Z]{10}$/.test(bvid)) throw new Error('Invalid video')
  const { data } = await requestBilibili('https://api.bilibili.com/x/web-interface/archive/related?' + new URLSearchParams({ bvid }), signal, true)
  if (!Array.isArray(data.data)) throw new Error('Invalid recommendations')
  return data.data.slice(0, 40).filter(item => item.bvid && item.title && item.pic && item.owner).map(item => {
    const track = window.listen1Bilibili.bi_convert_song2({ ...item, author: item.owner.name || '', mid: item.owner.mid })
    const seconds = Number(item.duration) || 0
    return { ...track, img_url: coverUrl(track.img_url), bvid: item.bvid, cover: coverUrl(track.img_url), seconds, plays: playCount(item.stat?.view), category: item.tname || item.tnamev2 || '',
      duration: seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : '' }
  })
}
// Independent category discovery requests never replace foreground search's activeSignal.
export async function categoryMusic(keyword, page = 1, { signal } = {}) {
  const { data } = await requestBilibili('https://api.bilibili.com/x/web-interface/search/type?' + new URLSearchParams({ search_type: 'video', keyword, page: String(page), page_size: '42', duration: '1', order: 'click', tids: '3' }), signal, true)
  return (data.data.result || []).filter(item => item.bvid && item.title && item.pic).map(item => {
    const track = window.listen1Bilibili.bi_convert_song2(item)
    return { ...track, bvid: item.bvid, cover: coverUrl(track.img_url), img_url: coverUrl(track.img_url), category: item.typename || '', plays: playCount(item.play),
      seconds: String(item.duration || '').split(':').reduce((seconds, part) => seconds * 60 + Number(part), 0), duration: item.duration || '' }
  })
}
let bootstrapRequest
window.listen1Bootstrap = async (track, success, failure) => {
  bootstrapRequest?.abort()
  const controller = new AbortController()
  bootstrapRequest = controller
  const timer = setTimeout(() => controller.abort(), 15000)
  const token = Array.from(crypto.getRandomValues(new Uint8Array(32)), byte => byte.toString(16).padStart(2, '0')).join('')
  const active = () => bootstrapRequest === controller && window.threadPlayer.currentAudio?.id === track.id
  try {
    if (native) {
      const cached = await invoke('listen1_cached', { key: track.id, token }).catch(() => null)
      if (!active()) return
      if (cached) { success({ url: cached, platform: 'bilibili' }); return }
    }
    const [bvid, pageCid] = track.id.slice('bitrack_v_'.length).split('-')
    const view = await requestBilibili('https://api.bilibili.com/x/web-interface/view?' + new URLSearchParams({ bvid }), controller.signal)
    if (view.data.data.bvid && view.data.data.bvid !== bvid) throw new Error('音频来源与所选歌曲不一致，请重新搜索')
    const pages = view.data.data.pages || []
    const cid = pageCid ? pages.find(page => String(page.cid) === pageCid)?.cid : pages[0]?.cid
    if (!cid) throw new Error('无法读取视频音频信息')
    const result = await requestBilibili('https://api.bilibili.com/x/player/playurl?' + new URLSearchParams({ fnval: '16', bvid, cid: String(cid) }), controller.signal)
    const urls = supportedAudioUrls(result.data.data.dash?.audio?.[0])
    const sound = urls[0]
    if (!sound) throw new Error('该视频没有可用音频')
    if (bootstrapRequest !== controller || window.threadPlayer.currentAudio?.id !== track.id) return
    const url = native ? await invoke('listen1_stream', { url: sound, urls: urls.slice(1), key: track.id, token }) : '/__listen1-media?url=' + encodeURIComponent(sound.replace(/^http:/, 'https:'))
    if (bootstrapRequest === controller && window.threadPlayer.currentAudio?.id === track.id) success({ url, platform: 'bilibili' })
  } catch (error) {
    if (bootstrapRequest !== controller || window.threadPlayer.currentAudio?.id !== track.id) return
    window.dispatchEvent(new CustomEvent('listen1-error', { detail: controller.signal.aborted ? '音频请求超时，请重试' : String(error.message || error) }))
    // Listen1's failure callback silently skips to another queue entry.
    // Keep the selected song and surface the failure so retry remains explicit.
    window.dispatchEvent(new CustomEvent('listen1-player', { detail: { type: 'BG_PLAYER:PLAY_FAILED', data: { stage: 'resolve', id: track.id, error: String(error.message || error) } } }))
  } finally { clearTimeout(timer) }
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
export const androidPlayback = native && /Android/i.test(navigator.userAgent)
export const player = androidPlayback ? new AndroidPlayer() : window.threadPlayer
if (!androidPlayback) {
  player.setMode('front')
  installContinuousPlayback(player)
}
