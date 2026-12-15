import { parseLyrics, hasWordTimings } from './playback.js'
import YAML from 'yaml'

const client = 'Qiyin/0.3.9 (https://github.com/ziqiangwei-lyf/bili-music-player)'
const noise = /(?:hi[ -]?res|无损(?:音质)?|高音质|超高清|超清|高清|\b[248]k\b|\b\d{3,4}p\b|\b\d{2,3}fps\b|\bMV\b|官方|修复版?|完整版|动态歌词|歌词版|纯享版|杜比音效|原版伴奏|原版|\b(?:feat|ft)\.?)/gi
export const fold = text => String(text || '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
export const lyricsCacheMatchesDuration = (entry, duration) => !entry?.duration || !Number.isFinite(duration) || duration <= 0 || Math.abs(entry.duration - duration) <= 1.5
export function wordTimedLines(record) {
  if (!record.hasWordSync || typeof record.lyricsfile !== 'string' || record.lyricsfile.length > 128000) return []
  try {
    const file = YAML.parse(record.lyricsfile)
    if (!Array.isArray(file?.lines)) return []
    return file.lines.slice(0, 1500).flatMap(line => {
      const at = Number(line.start_ms) / 1000
      if (!Number.isFinite(at) || at < 0 || typeof line.text !== 'string') return []
      const words = Array.isArray(line.words) ? line.words.slice(0, 200).flatMap(word => {
        const start = Number(word.start_ms) / 1000
        if (!Number.isFinite(start) || typeof word.text !== 'string') return []
        const end = Number(word.end_ms) / 1000
        return [{ text: word.text, at: start, end: Number.isFinite(end) && end > start ? end : null }]
      }) : []
      const end = Number(line.end_ms) / 1000
      return [{ at, text: line.text, end: Number.isFinite(end) && end > at ? end : null, words }]
    }).sort((a, b) => a.at - b.at)
  } catch { return [] }
}
export function parseYrc(value) {
  if (typeof value !== 'string' || value.length > 256000) return []
  const lines = []
  for (const row of value.split(/\r?\n/).slice(0, 1500)) {
    const header = /^\[(\d+),(\d+)\]/.exec(row)
    if (!header) continue
    const body = row.slice(header[0].length)
    const tags = [...body.matchAll(/\((\d+),(\d+),\d+\)/g)]
    if (!tags.length || tags[0].index !== 0) continue
    const words = tags.map((tag, i) => ({
      text: body.slice(tag.index + tag[0].length, tags[i + 1]?.index),
      at: Number(tag[1]) / 1000, end: (Number(tag[1]) + Number(tag[2])) / 1000,
    }))
    lines.push({ at: Number(header[1]) / 1000, end: (Number(header[1]) + Number(header[2])) / 1000,
      words, text: words.map(word => word.text).join('') })
  }
  return lines.sort((a, b) => a.at - b.at)
}
export function songHints(track) {
  const original = String(track.title || '').normalize('NFKC')
  const quoted = [...original.matchAll(/[《「『]([^》」』]{1,35})[》」』]/g)].map(match => match[1]).filter(text => !/\s/.test(text) || text.length < 28)
  const clean = original.replace(/[【\[]([^】\]]*)[】\]]/g, (_, text) => text.replace(noise, '').replace(/[\s·|｜-]/g, '') ? text + ' ' : ' ')
    .replace(noise, ' ').replace(/[“”"‘’].*$/, '').replace(/[《》「」『』]/g, ' ').replace(/\s+/g, ' ').trim()
  const parts = clean.split(/\s+[-—–]\s+|[|｜丨]/).map(text => text.trim()).filter(Boolean)
  const titles = [...new Set([...quoted, ...parts, clean])].filter(text => text.length > 0 && text.length <= 80)
  const queries = [...new Set([quoted.length ? [quoted[0], clean.replace(quoted[0], '')].join(' ').trim() : clean, quoted[0]])].filter(Boolean).map(text => text.replace(/[-—–|｜丨]/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean).slice(0, 2)
  return { titles, queries, context: original, instrumental: /伴奏|纯音乐|instrumental|off vocal/i.test(original) }
}
export function chooseLyrics(records, track, duration) {
  const hints = songHints(track)
  const context = fold(hints.context)
  const ranked = records.filter(record => record && typeof record.trackName === 'string').map(record => {
    const title = fold(record.trackName), artist = fold(record.artistName)
    const exact = hints.titles.some(hint => fold(hint) === title)
    const included = title.length >= 2 && context.includes(title)
    if (!exact && !included) return null
    const artistMatch = artist.length >= 2 && context.includes(artist)
    const difference = Math.abs(Number(record.duration) - duration)
    const timed = Number.isFinite(difference) && difference <= 4.5
    const timedLines = record.source === '网易云' ? parseYrc(record.yrc) : wordTimedLines(record)
    const lines = (timedLines.length ? timedLines :
      typeof record.syncedLyrics === 'string' && record.syncedLyrics.length <= 128000 ? parseLyrics(record.syncedLyrics).slice(0, 1500) : [])
      .filter(line => line.at <= duration + 1.5)
    const version = [/live|现场|演唱会/i, /remix|混音|DJ版/i, /cover|翻唱/i, /sped up|slowed|加速|慢速/i].every(tag => tag.test(track.title) === tag.test(record.trackName + ' ' + record.albumName))
    const synced = timed && version && lines.length > 1 && lines.at(-1).at <= duration + 1.5
    const wordCoverage = lines.filter(hasWordTimings).length / Math.max(1, lines.filter(line => line.text.trim()).length)
    return { record, lines, synced, score: (exact ? 50 : 35) + (artistMatch ? 30 : 0) + (timed ? 25 : 0) + (version ? 6 : -20) + (synced ? 8 + (difference <= 1.5 ? 30 * wordCoverage : 0) : 0) - Math.min(20, difference / 5 || 0) }
  }).filter(Boolean).sort((a, b) => b.score - a.score || Number(a.record.id) - Number(b.record.id))
  const best = ranked[0]
  if (!best || best.score < 55) return null
  const { record, lines, synced } = best
  const matchingLines = Math.abs(Number(record.duration) - duration) <= 1.5 ? lines : lines.map(line => ({ ...line, words: [] }))
  return { id: record.id, title: record.trackName, artist: record.artistName, duration,
    source: record.source || 'LRCLIB', instrumental: hints.instrumental || !!record.instrumental, lines: hints.instrumental ? [] : synced ? matchingLines : [], wordTimingChecked: true, timingVersion: 4,
    plain: hints.instrumental ? '' : String(record.plainLyrics || '').slice(0, 64000) }
}

let retryAt = 0
function createLrclibLookup(fetcher) {
  return async (track, duration, signal) => {
    if (Date.now() < retryAt) throw new Error('歌词服务繁忙，请稍后重试')
    const records = new Map()
    for (const [index, query] of songHints(track).queries.entries()) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (index) await new Promise((resolve, reject) => {
        const timer = setTimeout(done, 250)
        function done() { signal?.removeEventListener('abort', abort); resolve() }
        function abort() { clearTimeout(timer); reject(new DOMException('Aborted', 'AbortError')) }
        signal?.addEventListener('abort', abort, { once: true })
      })
      const response = await fetcher('https://lrclib.net/api/search?' + new URLSearchParams({ q: query }), { signal, headers: { 'Lrclib-Client': client } })
      if (response.status === 429) {
        const value = response.headers.get('retry-after'), seconds = Number(value)
        const delay = value && Number.isFinite(seconds) ? seconds * 1000 : Date.parse(value) - Date.now()
        retryAt = Date.now() + Math.max(60000, delay || 0) * (1 + Math.random() * .3)
        throw new Error('歌词服务繁忙，请稍后重试')
      }
      if (!response.ok) throw new Error('歌词服务暂时不可用')
      const found = await response.json()
      if (!Array.isArray(found)) throw new Error('歌词数据格式异常')
      for (const record of found.slice(0, 100)) records.set(record.id, record)
      const selected = chooseLyrics([...records.values()], track, duration)
      if (selected?.lines.length || selected?.instrumental) return selected
    }
    return chooseLyrics([...records.values()], track, duration)
  }
}

let neteaseRetryAt = 0
async function neteaseLyrics(track, duration, fetcher, signal) {
  if (Date.now() < neteaseRetryAt) throw new Error('备用歌词服务繁忙，请稍后重试')
  const headers = { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' }
  const query = songHints(track).queries[0]
  if (!query) return null
  const response = await fetcher('https://music.163.com/api/search/get/web?' + new URLSearchParams({ s: query, type: '1', offset: '0', limit: '10' }), { headers, signal })
  if (response.status === 429) { neteaseRetryAt = Date.now() + 60000; throw new Error('备用歌词服务繁忙，请稍后重试') }
  if (!response.ok) throw new Error('备用歌词搜索暂不可用')
  const body = await response.json()
  if (body.code !== 200) throw new Error('备用歌词搜索暂不可用')
  const candidates = (body.result?.songs || []).filter(song => Number.isSafeInteger(song.id)).map(song => ({
    id: song.id, source: '网易云', trackName: song.name, artistName: (song.artists || []).map(artist => artist.name).join(' / '),
    albumName: song.album?.name || '', duration: Number(song.duration) / 1000,
  })).filter(song => Math.abs(song.duration - duration) <= 4.5 && chooseLyrics([song], track, duration))
    .sort((a, b) => Math.abs(a.duration - duration) - Math.abs(b.duration - duration)).slice(0, 2)
  for (const song of candidates) {
    const response = await fetcher('https://music.163.com/api/song/lyric/v1?' + new URLSearchParams({ id: String(song.id), lv: '0', kv: '0', tv: '0', yv: '0', rv: '0', ytv: '0', yrv: '0', cp: 'false' }), { headers, signal })
    if (response.status === 429) { neteaseRetryAt = Date.now() + 60000; throw new Error('备用歌词服务繁忙，请稍后重试') }
    if (!response.ok) continue
    const body = await response.json()
    const selected = chooseLyrics([{ ...song, yrc: body.yrc?.lyric, syncedLyrics: body.lrc?.lyric || '' }], track, duration)
    if (selected?.lines.length) return selected
  }
  return null
}

export function createLyricsLookup(fetcher = fetch) {
  const primary = createLrclibLookup(fetcher)
  return async (track, duration, signal) => {
    let found, failure
    try { found = await primary(track, duration, signal) }
    catch (error) { if (signal?.aborted || error.name === 'AbortError') throw error; failure = error }
    if (found?.lines.some(hasWordTimings) || found?.instrumental) return found
    try {
      const backup = await neteaseLyrics(track, duration, fetcher, signal)
      if (backup?.lines.some(hasWordTimings) || (!found?.lines.length && backup?.lines.length)) return backup
    } catch (error) { if (found?.lines.length) return found; if (signal?.aborted || error.name === 'AbortError') throw error; failure ||= error }
    if (found) return found
    if (failure) throw failure
    return null
  }
}
