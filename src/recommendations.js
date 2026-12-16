import { songHints, fold } from './lyrics.js'

export function playCount(value) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value >= 0 ? value : 0
  const match = String(value ?? '').replace(/,/g, '').trim().match(/^(\d+(?:\.\d+)?)\s*(万|亿)?$/)
  const count = match ? Math.floor(Number(match[1]) * (match[2] === '亿' ? 1e8 : match[2] === '万' ? 1e4 : 1)) : 0
  return Number.isSafeInteger(count) ? count : 0
}
export function popularRecommendations(tracks) {
  return tracks.map(track => ({ ...track, plays: playCount(track.plays) }))
    .filter(track => track.plays >= 100000).sort((a, b) => b.plays - a.plays)
}
export function formatPlayCount(value) {
  const count = playCount(value)
  return count >= 1e8 ? `${Number((count / 1e8).toFixed(1))}亿` : count >= 1e4 ? `${Number((count / 1e4).toFixed(1))}万` : String(count)
}

function identity(track, metadata = {}) {
  const hints = songHints(track)
  const clean = (hints.titles.at(-1) || track.title || '').replace(/\([^)]*\)|（[^）]*）/g, '').replace(/\b(?:live|remix|cover|lyrics?|official|audio|video)\b|现场版?|翻唱版?|音乐现场|完整版|高音质|无损音质/gi, '')
  const tokens = clean.split(/[-—–|｜丨]+/).map(fold).filter(Boolean)
  const quoted = String(track.title || '').normalize('NFKC').match(/[《「『]([^》」』]{2,35})[》」』]/)?.[1]
  const beforeMV = String(track.title || '').normalize('NFKC').match(/[-—–]\s*([^—|《》]{2,40}?)\s*MV/i)?.[1]
  return { key: tokens.sort().join(':'), tokens, song: fold(metadata[track.bvid]?.title || quoted || beforeMV || '') }
}
export function recommendationSeeds(library, offset = 0) {
  const all = new Map()
  const add = (track, weight, source) => {
    if (!/^BV[\da-zA-Z]{10}$/.test(track?.bvid || '')) return
    const entry = all.get(track.bvid) || { track, weight: 0, sources: [] }
    entry.weight += weight
    if (!entry.sources.includes(source)) entry.sources.push(source)
    all.set(track.bvid, entry)
  }
  library.favorites.forEach(track => add(track, 5, '收藏'))
  library.playlists.forEach(list => list.tracks.forEach(track => add(track, 3, '歌单')))
  library.history.slice(0, 30).forEach((track, index) => add(track, 3 - index / 30, '最近播放'))
  const ranked = [...all.values()].sort((a,b) => b.weight - a.weight)
  const rotated = ranked.length ? [...ranked.slice(offset % ranked.length), ...ranked.slice(0, offset % ranked.length)] : []
  const selected = []
  const alreadySelected = seed => selected.some(old => {
    if (old.track.bvid === seed.track.bvid) return true
    const a = identity(old.track), b = identity(seed.track)
    return a.key === b.key || (a.song && (a.song === b.song || b.tokens.includes(a.song))) || (b.song && a.tokens.includes(b.song))
  })
  for (const source of ['收藏', '歌单', '最近播放']) {
    const candidate = rotated.find(seed => seed.sources.includes(source) && !alreadySelected(seed))
    if (candidate) selected.push({ ...candidate, reason: source })
  }
  for (const seed of rotated) {
    if (selected.length >= 4) break
    if (!alreadySelected(seed)) selected.push({ ...seed, reason: seed.sources[0] })
  }
  return selected
}
export function librarySignature(library) {
  // Only the bounded seed profile controls network refresh; all tracks still participate in exclusion.
  return recommendationSeeds(library).map(seed => `${seed.track.bvid}:${seed.reason}:${seed.weight.toFixed(2)}`).join('|')
}
export function filterRecommendations(candidates, library, metadata = {}, limit = 160, excluded = []) {
  const videos = new Set(), keys = new Set(), songs = new Set(), tokens = new Set()
  const add = track => {
    videos.add(track.bvid)
    const item = identity(track, metadata)
    if (item.key) keys.add(item.key)
    if (item.song) songs.add(item.song)
    item.tokens.forEach(token => tokens.add(token))
  }
  for (const track of [...library.favorites, ...library.playlists.flatMap(list => list.tracks), ...library.history, ...excluded]) add(track)
  const result = [], owners = new Map()
  for (const track of candidates) {
    if (!/^BV[\da-zA-Z]{10}$/.test(track?.bvid || '') || !track.title || videos.has(track.bvid)) continue
    const item = identity(track, metadata)
    if (keys.has(item.key) || (item.song && (songs.has(item.song) || tokens.has(item.song))) || item.tokens.some(token => songs.has(token))) continue
    if (/乐评|盘点|电台/.test(track.category || '')) continue
    if (track.category && !/音乐|MV|翻唱|演奏|VOCALOID|UTAU|原创|电音|人力/i.test(track.category)) continue
    if (/教程|教学|解说|测评|reaction|采访|盘点|合集|串烧|歌单|热歌推荐|歌曲推荐|片段|高潮版|假唱|什么梗|科普|创作故事|你可能不认识|一定听过他的歌|仅用.{0,8}分钟|成名曲|你都知道|你最喜欢哪|(?:[二三四五六七八九十百两]+)大|(?:[2-9]\d*|1\d+|[二三四五六七八九十百两]+)首/i.test(track.title)) continue
    const seconds = Number(track.seconds)
    if (seconds && (seconds < 45 || seconds > 900)) continue
    // Keep one uploader from occupying the entire first page.
    if ((owners.get(track.artist) || 0) >= 4) continue
    owners.set(track.artist, (owners.get(track.artist) || 0) + 1)
    result.push(track); add(track)
    if (result.length >= limit) break
  }
  return result
}
export function interleaveRecommendations(groups) {
  const result = []
  for (let index = 0; index < Math.max(0, ...groups.map(group => group.tracks.length)); index++) {
    for (const group of groups) {
      const track = group.tracks[index]
      if (track) result.push({ ...track, recommendation: { source: group.seed.reason, title: group.seed.track.title, bvid: group.seed.track.bvid } })
    }
  }
  return result
}

export async function recommendationBatch(seeds, fetchRelated, { signal, onPartial = () => {} } = {}) {
  const groups = []
  let failed = 0, failure
  for (const seed of seeds) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    try {
      const tracks = await fetchRelated(seed.track.bvid, { signal })
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      groups.push({ seed, tracks })
      onPartial(interleaveRecommendations(groups))
    } catch (error) {
      if (signal?.aborted) throw error
      failed++
      failure = error
    }
  }
  if (!groups.length && failed) throw failure || new Error('推荐暂时无法加载，请稍后重试')
  return { tracks: interleaveRecommendations(groups), failed }
}

export const recommendationCategories = {
  personal: { label: '为你推荐', query: '' },
  chinese: { label: '华语', query: ['华语 MV', '华语 经典', '华语 歌曲'] },
  japanese: { label: '日语', query: ['日语 歌曲', '日语 MV', 'JPOP'] },
  english: { label: '欧美', query: ['英文 歌曲', '欧美 MV', '英文 经典'] },
  korean: { label: '韩语', query: ['韩语 歌曲', 'KPOP MV', '韩语 经典'] },
  douyin: { label: '抖音热歌', query: ['抖音 热歌', '抖音 神曲', '抖音 歌曲'] },
}
export async function categoryBatch(query, page, fetchCategory, select, { signal, onPartial = () => {}, minimum = 12 } = {}) {
  const tracks = []
  const queries = Array.isArray(query) ? query : [query]
  let nextPage = page
  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const found = await fetchCategory(queries[nextPage % queries.length], Math.floor(nextPage / queries.length) + 1, { signal })
    if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    nextPage++
    tracks.push(...found)
    onPartial(tracks.slice())
    if (select(tracks).length >= minimum || (!found.length && queries.length === 1)) break
  }
  return { tracks, nextPage, failed: 0 }
}
export function recentRecommendationTracks(records, now = Date.now()) {
  const unique = new Map()
  for (const item of records) {
    if (!item?.track?.bvid || !Number.isFinite(item.at) || now - item.at >= 14 * 86400000) continue
    unique.delete(item.track.bvid); unique.set(item.track.bvid, item)
  }
  return [...unique.values()].slice(-600)
}
