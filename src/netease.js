import { isTauri } from '@tauri-apps/api/core'

export function playlistIdFromLink(input) {
  let url
  try { url = new URL(input.trim()) } catch { return null }
  if (url.protocol !== 'https:' || !['music.163.com', 'y.music.163.com'].includes(url.hostname) ||
      !url.pathname.includes('playlist')) return null
  const id = url.searchParams.get('id') || new URLSearchParams(url.hash.split('?')[1] || '').get('id')
  return /^\d{1,20}$/.test(id || '') ? id : null
}

async function getJson(url, signal) {
  const response = isTauri() ? await (await import('@tauri-apps/plugin-http')).fetch(url, {
    signal, headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://music.163.com/', Origin: '' },
  }) : await fetch('/__netease-api?url=' + encodeURIComponent(url), { signal })
  if (!response.ok) throw new Error(`网易云返回 HTTP ${response.status}`)
  const body = await response.json()
  if (body.code !== 200) throw new Error(body.message || '网易云未返回歌单信息。')
  return body
}

export async function loadNeteasePlaylist(link, { signal, get = getJson } = {}) {
  const id = playlistIdFromLink(link)
  if (!id) throw new Error('请输入网易云歌单分享链接。')
  const detail = await get(`https://music.163.com/api/v6/playlist/detail?id=${id}`, signal)
  const playlist = detail.playlist
  if (!playlist || !Array.isArray(playlist.trackIds)) throw new Error('歌单无法公开读取，请导入导出文件。')
  if (playlist.trackIds.length > 3000) throw new Error('歌单超过 3000 首，请用导出文件分批导入。')
  const ids = playlist.trackIds.map(item => item.id).filter(value => Number.isSafeInteger(value) && value > 0)
  const known = new Map((playlist.tracks || []).map(song => [song.id, song]))
  for (let start = 0; start < ids.length; start += 100) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const missing = ids.slice(start, start + 100).filter(songId => !known.has(songId))
    if (!missing.length) continue
    const batch = await get(`https://music.163.com/api/song/detail?ids=${encodeURIComponent(JSON.stringify(missing))}`, signal)
    for (const song of batch.songs || []) known.set(song.id, song)
  }
  const songs = [], skipped = []
  for (const [index, songId] of ids.entries()) {
    const song = known.get(songId)
    if (!song?.name) { skipped.push(index + 1); continue }
    songs.push({ title: String(song.name).slice(0, 200),
      artist: (song.ar || song.artists || []).map(item => item.name).filter(Boolean).join(' / ').slice(0, 160) })
  }
  if (!songs.length) throw new Error('公开歌单里没有可读取的歌曲。')
  return { name: String(playlist.name || '网易云歌单').slice(0, 80), songs, skipped, native: false }
}
