import { invoke, isTauri } from '@tauri-apps/api/core'
import { songTitle } from './track-title.js'
import { videoPage } from './bilibili.js'
import { searchMusic, relatedMusic, categoryMusic, toListen1, coverUrl, androidPlayback, player } from './listen1.js'
import { lyricFill, lyricIndex, seekWithoutRestart, hasWordTimings, audioTime } from './playback.js'
import { createLyricsLookup, lyricsCacheMatchesDuration } from './lyrics.js'
import { hasJapaneseLyrics, prepareSimplifiedLyrics, simplifiedLyricsReady, displayLyricText } from './lyric-display.js'
import { recommendationSeeds, librarySignature, popularRecommendations, formatPlayCount, filterRecommendations, recommendationBatch, categoryBatch, recommendationCategories, recentRecommendationTracks } from './recommendations.js'
import { parsePlaylistFile, matchBilibiliSong, exportPlaylistCsv, exportPlaylistJson } from './playlist-transfer.js'
import { loadNeteasePlaylist } from './netease.js'
import { updateEndpoint, updatePlatform, availableUpdate, updateErrorMessage } from './updates.js'
import { mergePlaylistTracks } from './playlist-actions.js'
import { changedSongCount } from './sync-summary.js'
import { version as bundledVersion } from '../package.json'
import './style.css'

const $ = id => document.getElementById(id)
const native = isTauri()
const platform = native ? updatePlatform(navigator.userAgent) : null
const fetchNative = async (...args) => (await import('@tauri-apps/plugin-http')).fetch(...args)
const legacyStorageKey = 'bili-music-library-v1'
const guestStorageKey = `${legacyStorageKey}:guest`
const accountStorageKey = username => username.toLowerCase() === 'robin' ? legacyStorageKey : `${legacyStorageKey}:account:${username.toLowerCase()}`
const blankLibrary = () => ({ favorites: [], playlists: [], history: [] })
const storedSession = localStorage.getItem('bili-music-session') || ''
const accountHint = localStorage.getItem('bili-music-account-user') || ''
const storedUsername = storedSession ? accountHint : ''
if (!storedSession && accountHint) {
  localStorage.removeItem('bili-music-account-user')
  if (!localStorage.getItem(guestStorageKey)) localStorage.setItem(guestStorageKey, JSON.stringify({ library: blankLibrary(), revision: 0, dirty: false }))
}
let storageKey = storedUsername ? accountStorageKey(storedUsername) : localStorage.getItem(guestStorageKey) ? guestStorageKey : legacyStorageKey
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback }
}
let { library, revision, dirty } = readStorage(storageKey, { library: blankLibrary(), revision: 0, dirty: false })
function persist() { localStorage.setItem(storageKey, JSON.stringify({ library, revision, dirty })) }
let lyricCache = Object.fromEntries(Object.entries(readStorage('bili-music-auto-lyrics-v1', {})).filter(([, entry]) =>
  typeof entry?.title === 'string' && (!entry.plain || typeof entry.plain === 'string') &&
  Array.isArray(entry.lines) && entry.lines.every(line => typeof line?.text === 'string' && Number.isFinite(line.at) &&
    (!line.words || (Array.isArray(line.words) && line.words.every(word => typeof word?.text === 'string'))))))
const lyricOffsets = readStorage('bili-music-lyric-offsets-v1', {})
const lyricOffset = () => Number(lyricOffsets[current()?.bvid]) || 0
let lyricTrackId, lyricEntry = null, lyricRequest = null, lyricAttempted = false
let lyricMessage = '播放歌曲后自动匹配歌词', lyricScrollUntil = 0
const lookupLyrics = createLyricsLookup((url, options) => native ? fetchNative(url, options) :
  url.startsWith('https://music.163.com/') ? fetch('/__netease-api?url=' + encodeURIComponent(url), { ...options, headers: { Accept: 'application/json' } }) : fetch(url, options))
let tab = 'discover'
let selectedPlaylist = null
let targetTrack = null
let results = []
let page = 0, pages = 0, query = '', request = null
let queue = [], index = -1
let media = null, activeLyric = -1, seeking = false
const modes = ['loop', 'shuffle', 'single']
const modeLabel = { order: '顺序', shuffle: '随机', loop: '列表循环', single: '单曲循环' }
let mode = modes.includes(localStorage.getItem('bili-music-mode')) ? localStorage.getItem('bili-music-mode') : 'loop'
let recommendationCategory = 'personal'
const recommendationKey = () => `${storageKey}:recommendations:popular-v1${recommendationCategory === 'personal' ? '' : ':category-v2:' + recommendationCategory}`
let recommendationStorageKey = recommendationKey()
const recommendationCache = readStorage(recommendationStorageKey, {})
let recommendationSeen = recentRecommendationTracks(readStorage(`${storageKey}:recommendation-seen`, []))
let recommendationCategoryPage = recommendationCache.page || 0
let recommendationPool = Array.isArray(recommendationCache.tracks) ? recommendationCache.tracks.slice(0, 160) : []
let recommendationSignature = recommendationCache.signature || '', recommendationUpdated = recommendationCache.updated || 0
let recommendationDisplayed = Array.isArray(recommendationCache.displayed) ? recommendationCache.displayed.slice(0, 12) : []
let recommendationWaiting = false, recommendationPrefetchPaused = false
let recommendationRequest = null, recommendationTimer, recommendationSeedOffset = recommendationCache.seedOffset || 0
let recommendationLastAttempt = 0, recommendationNote = ''
let recommendationAttempts = {}
const savedVolume = Number(localStorage.getItem('bili-music-volume') ?? 1)
let chosenVolume = Number.isFinite(savedVolume) ? Math.max(0, Math.min(1, savedVolume)) : 1
const current = () => queue[index]
const displayTitle = track => songTitle(track, lyricCache[track?.bvid])
const icons = {
  compass: '<circle cx="12" cy="12" r="9"/><path d="m12 5 1.6 5.4L19 12l-5.4 1.6L12 19l-1.6-5.4L5 12l5.4-1.6z"/><circle cx="12" cy="12" r="1" fill="currentColor"/>',
  playlist: '<rect x="3" y="4" width="18" height="16" rx="4"/><path d="M7 9h8M7 13h6m5-5v7"/><circle cx="16" cy="16" r="2"/>',
  history: '<path d="M4 10a8 8 0 1 1 1.6 7M4 5v5h5m3-4v6l4 2"/><path d="m19 3 .5 1.5L21 5l-1.5.5L19 7l-.5-1.5L17 5l1.5-.5z"/>',
  cloud: '<path d="M6 18a4 4 0 0 1-.4-8A6.7 6.7 0 0 1 18 8a5 5 0 0 1 .1 10H18M12 21V11m-3 3 3-3 3 3"/><path d="m18 3 .4 1.1 1.1.4-1.1.4L18 6l-.4-1.1-1.1-.4 1.1-.4z"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  music: '<path d="M9 18V6l11-2v12M9 9l11-2"/><ellipse cx="6" cy="18" rx="3" ry="2"/><ellipse cx="17" cy="16" rx="3" ry="2"/><path d="m4 4 .5 1.5L6 6l-1.5.5L4 8l-.5-1.5L2 6l1.5-.5z"/>',
  headphones: '<path d="M4 14v-3a8 8 0 0 1 16 0v3M4 12H3v7h4v-7zm16 0h1v7h-4v-7z"/>',
  wave: '<path d="M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4"/>',
  volume: '<path d="m3 9 4 0 5-4v14l-5-4H3zM16 8a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
  'chevron-down': '<path d="m5 9 7 7 7-7"/>',
  'chevron-left': '<path d="m15 5-7 7 7 7"/>',

  play: '<path d="m8 5 12 7-12 7z" fill="currentColor"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  previous: '<path d="M5 5v14m14-14L8 12l11 7z"/>',
  next: '<path d="M19 5v14M5 5l11 7-11 7z"/>',
  heart: '<path d="M20.8 5.8c-2-2-5.1-1.8-7 .2L12 7.7 10.2 6C8.3 4 5.2 3.8 3.2 5.8c-2.1 2-1.9 5.2.1 7.2l8.7 8 8.7-8c2-2 2.2-5.2.1-7.2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  remove: '<path d="M5 12h14"/>',
  trash: '<path d="M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7"/>',
}
function icon(name) { return `<svg viewBox="0 0 24 24" aria-hidden="true">${icons[name]}</svg>` }
function node(tag, cls, text) {
  const item = document.createElement(tag)
  if (cls) item.className = cls
  if (text !== undefined) item.textContent = text
  return item
}
function button(label, onClick, glyph) {
  const item = node('button', glyph ? 'icon' : '', glyph ? undefined : label)
  item.type = 'button'
  if (glyph) { item.innerHTML = icon(glyph); item.setAttribute('aria-label', label); item.title = label }
  item.onclick = onClick
  return item
}
const navigationStack = []
let restoringNavigation = false
const tabs = { discover: '搜索结果', favorites: '我的收藏', playlists: '我的歌单', history: '最近播放' }
function chooseTab(key, keepSearch = false) {
  if (tab === 'discover' && key !== 'discover') rememberRecommendations()
  if (!restoringNavigation && key !== tab) { navigationStack.push({ tab, selectedPlaylist }); if (navigationStack.length > 30) navigationStack.shift() }
  if (key === 'discover' && !keepSearch) {
    request?.abort(); request = null
    query = ''; results = []; page = 0; pages = 0
    $('keyword').value = ''
    $('collection-status').textContent = '搜一首喜欢的歌，开始今天的音乐。'
  }
  tab = key
  $('view-title').textContent = { discover: '发现音乐', favorites: '我喜欢的音乐', playlists: '我的歌单', history: '最近播放' }[key]
  for (const nav of document.querySelectorAll('[data-tab]')) {
    if (nav.dataset.tab === key) nav.setAttribute('aria-current', 'page')
    else nav.removeAttribute('aria-current')
  }
  renderCollection()
  scheduleRecommendations()
}
function visibleTracks() {
  if (tab === 'discover') return results
  if (tab === 'favorites' || tab === 'history') return library[tab]
  return library.playlists.find(list => list.id === selectedPlaylist)?.tracks ?? []
}
function renderCollection() {
  renderRecommendations()
  const searching = tab === 'discover' && !!query
  $('discovery').hidden = tab !== 'discover' || searching
  $('search-back').hidden = !searching
  document.querySelector('.topbar').classList.toggle('has-search', searching)
  if (searching) $('view-title').textContent = '搜索音乐'
  $('collection-title').textContent = tabs[tab]
  $('playlist-new').hidden = tab !== 'playlists'
  $('playlist-import').hidden = $('playlist-export').hidden = tab !== 'playlists'
  $('playlist-export').disabled = !library.playlists.some(list => list.id === selectedPlaylist)
  $('more').hidden = tab !== 'discover' || page >= pages
  $('more').disabled = !!request
  const playlists = $('playlist-list')
  playlists.replaceChildren()
  playlists.hidden = tab !== 'playlists'
  if (tab === 'playlists') {
    for (const playlist of library.playlists) {
      const entry = node('li', 'playlist-entry')
      const control = button(`${playlist.name} · ${playlist.tracks.length} 首`, () => {
        selectedPlaylist = playlist.id
        renderCollection()
      })
      control.className = 'playlist'
      control.setAttribute('aria-pressed', String(playlist.id === selectedPlaylist))
      const remove = button('删除', () => confirmDeletePlaylist(playlist))
      remove.className = 'playlist-delete'
      remove.setAttribute('aria-label', `删除歌单：${playlist.name}`)
      entry.append(control, remove)
      playlists.append(entry)
    }
  }
  const selected = tab === 'playlists' && library.playlists.find(list => list.id === selectedPlaylist)
  $('playlist-tools').hidden = !selected
  $('playlist-selected-name').textContent = selected ? `${selected.name} · ${selected.tracks.length} 首` : ''
  $('playlist-like-all').disabled = $('playlist-copy-all').disabled = !selected || selected.tracks.length === 0
  const tracks = visibleTracks()
  $('playlist-playback').hidden = tab !== 'favorites' && !selected
  $('playlist-play-all').disabled = tracks.length === 0
  $('collection-empty').hidden = tracks.length > 0 || !!request || tab === 'discover'
  $('list-heading').hidden = tracks.length === 0
  if (tab !== 'discover') $('collection-status').textContent = tracks.length ? `${tracks.length} 首` :
    tab === 'playlists' ? '选择歌单查看曲目，或新建一个歌单。' : '这里还没有曲目。'
  $('tracks').replaceChildren(...tracks.map((track, position) => {
    const item = node('li', tab === 'playlists' ? 'track in-playlist' : 'track')
    const art = track.cover ? node('img') : node('span', 'art-placeholder')
    if (track.cover) {
      art.alt = ''; art.loading = 'lazy'; art.referrerPolicy = 'no-referrer'; art.src = coverUrl(track.cover)
      art.onerror = () => art.replaceWith(node('span', 'art-placeholder'))
    }
    const name = button(`播放：${track.title}`, () => {
      playTracks(tracks, position)
    })
    name.className = 'track-title'
    name.title = track.title
    if (track.bvid === current()?.bvid) item.classList.add('is-current')
    name.setAttribute('aria-label', `播放 ${track.title}`)
    name.replaceChildren(node('strong', '', displayTitle(track)), node('small', '', track.artist))
    const liked = library.favorites.some(item => item.bvid === track.bvid)
    const favorite = tab === 'favorites' ? button('从我喜欢移除', () => toggleFavorite(track), 'trash') :
      button(liked ? '取消收藏' : '收藏', () => toggleFavorite(track), 'heart')
    if (tab !== 'favorites') favorite.setAttribute('aria-pressed', String(liked))
    const add = button('加入歌单', () => playlistDialog(track), 'plus')
    add.classList.add('track-add')
    const remove = tab === 'playlists' ? button('从歌单移除', () => {
        const list = library.playlists.find(list => list.id === selectedPlaylist)
        if (!list) return
        list.tracks = list.tracks.filter(item => item.bvid !== track.bvid)
        changedLibrary()
      }, 'remove') : null
    item.append(art, name, node('small', 'track-duration', track.duration), favorite, add)
    if (remove) item.append(remove)
    return item
  }))
}

async function runSearch(value, nextPage = 1) {
  pauseRecommendations()
  request?.abort()
  const controller = new AbortController()
  request = controller
  query = value.trim()
  if (nextPage === 1) { results = []; page = 0; pages = 0 }
  chooseTab('discover', true)
  $('keyword').value = query
  $('collection-status').textContent = '正在搜索 B 站…'
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const found = await searchMusic(query, nextPage, { signal: controller.signal })
    if (request !== controller) return
    page = nextPage
    pages = found.pages
    results = [...new Map([...results, ...found.tracks].map(track => [track.bvid, track])).values()]
    $('collection-status').textContent = results.length ? `「${query}」 · 已显示 ${results.length} 条` : '没有找到，试试其他关键词。'
  } catch (error) {
    if (request === controller) $('collection-status').textContent = `搜索失败：${error.message}`
  } finally {
    clearTimeout(timeout)
    if (request === controller) { request = null; renderCollection() }
  }
}

function command(kind, value) {
  if (!current()) return
  if (kind === 'play') player.play()
  if (kind === 'pause') player.pause()
  if (kind === 'seek') seekWithoutRestart(player, value)
  if (kind === 'volume') player.volume = value
}
function seekTo(seconds) {
  command('seek', seconds)
  if (media?.ready) { media.currentTime = seconds; renderTransport(); updateLyrics(seconds, true) }
}
function formatTime(seconds) {
  const secs = Math.floor(seconds || 0)
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}
function renderCurrentFavorite() {
  const track = current(), liked = !!track && library.favorites.some(item => item.bvid === track.bvid)
  $('current-favorite').disabled = !track
  $('current-add').disabled = !track
  $('current-favorite').setAttribute('aria-pressed', String(liked))
  $('current-favorite').setAttribute('aria-label', liked ? '从我喜欢移除' : '添加到我喜欢')
  $('current-favorite').title = liked ? '从我喜欢移除' : '添加到我喜欢'
}
function toggleFavorite(track) {
  const liked = library.favorites.some(item => item.bvid === track.bvid)
  library.favorites = liked ? library.favorites.filter(item => item.bvid !== track.bvid) :
    [track, ...library.favorites].slice(0, 300)
  changedLibrary()
}
function renderTransport() {
  const active = current()
  const ready = !!media?.ready
  $('current-title').textContent = active ? displayTitle(active) : '还没有播放音乐'
  $('current-artist').textContent = active?.artist ?? '从一首喜欢的歌开始'
  renderCurrentFavorite()
  $('previous').disabled = !active
  $('next').disabled = !active
  $('play').disabled = !active
  $('play').title = active && !ready ? '重新加载这首歌' : media?.paused ? '播放' : '暂停'
  const playing = ready && !media.paused && !media.ended
  $('play').innerHTML = icon(playing ? 'pause' : 'play')
  $('play').setAttribute('aria-label', playing ? '暂停' : '播放')
  $('mode').textContent = modeLabel[mode]
  $('mode').setAttribute('aria-label', `全局播放模式：${modeLabel[mode]}`)
  $('seek').disabled = !ready || !media.duration
  $('volume').disabled = !ready
  $('lyric-retry').disabled = !ready || !media.duration || !!lyricRequest
  if (!seeking) {
    $('seek').max = media?.duration || 1
    $('seek').value = media?.currentTime || 0
    $('seek').style.setProperty('--fill', `${Math.min(100, 100 * Number($('seek').value) / Number($('seek').max))}%`)
    $('elapsed').textContent = formatTime(media?.currentTime)
  }
  $('duration').textContent = formatTime(media?.duration)
}
function prepareLyrics(track) {
  if (!track || lyricTrackId === track.bvid) return
  lyricRequest?.abort(); lyricRequest = null
  lyricTrackId = track.bvid
  lyricEntry = lyricCache[track.bvid] || null
  lyricAttempted = lyricEntry?.timingVersion === 4
  lyricScrollUntil = 0
  lyricMessage = '正在读取音频信息以匹配歌词…'
  // A load event also fires before the audio engine starts retrieving its URL.
  // Defer even cached lyric rendering until after the playback call returns.
  setTimeout(() => { if (lyricTrackId === track.bvid) renderLyrics() }, 0)
}
function lyricViewFailed(error) {
  console.warn('Unable to display lyrics', error)
  lyricEntry = null
  lyricAttempted = true
  lyricMessage = '歌词暂时无法显示，可点击重试'
  $('lyrics').textContent = lyricMessage
  $('lyric-status').textContent = ''
  $('lyric-adjust').hidden = true
  $('lyric-retry').hidden = false
}
async function loadLyrics(force = false) {
  const track = current(), duration = media?.duration || Number(current()?.seconds) || 0
  if (!lyricsCacheMatchesDuration(lyricEntry, duration)) {
    lyricEntry = null
    lyricAttempted = false
    renderLyrics()
  }
  if (!track || !Number.isFinite(duration) || duration <= 0 || (!force && lyricAttempted)) return
  lyricRequest?.abort()
  const controller = new AbortController()
  lyricRequest = controller; lyricAttempted = true
  const previous = lyricEntry
  lyricEntry = previous || null; lyricMessage = '正在自动匹配歌词…'
  renderLyrics()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const found = await lookupLyrics(track, duration, controller.signal)
    if (controller !== lyricRequest || current()?.bvid !== track.bvid) return
    lyricEntry = found || previous
    lyricMessage = '未找到这首歌的歌词'
    if (found) {
      lyricCache = Object.fromEntries([[track.bvid, found], ...Object.entries(lyricCache).filter(([id]) => id !== track.bvid)].slice(0, 50))
      try { localStorage.setItem('bili-music-auto-lyrics-v1', JSON.stringify(lyricCache)) } catch { /* Lyrics still work when storage is full. */ }
      renderNowTrack(track)
    }
  } catch (error) {
    if (controller !== lyricRequest || current()?.bvid !== track.bvid) return
    lyricMessage = controller.signal.aborted ? '歌词请求超时，点击重试' : error.message || '歌词加载失败，请重试'
  } finally {
    clearTimeout(timeout)
    if (controller === lyricRequest) { lyricRequest = null; renderLyrics(); updateLyrics(media?.currentTime || 0, true) }
  }
}
function renderLyrics() {
  try { drawLyrics() } catch (error) { lyricViewFailed(error) }
}
function drawLyrics() {
  const lines = lyricEntry?.lines || []
  const preserveJapanese = hasJapaneseLyrics(lyricEntry)
  activeLyric = -1
  $('lyric-retry').hidden = !!lyricRequest || !current()
  $('lyric-retry').textContent = lyricEntry ? '重新匹配' : '重试'
  $('lyric-adjust').hidden = !lines.length
  $('lyric-offset').textContent = lyricOffset() ? `${Math.abs(lyricOffset()).toFixed(1)} 秒${lyricOffset() > 0 ? '提前' : '延后'}` : lyricEntry?.lines?.some(hasWordTimings) ? '逐字时间轴' : '逐字进度（估算）'
  $('lyric-status').textContent = lyricEntry ? lyricEntry.instrumental ? '伴奏 / 纯音乐，无演唱歌词' :
    `${lyricEntry.source || 'LRCLIB'} · ${lyricEntry.title} / ${lyricEntry.artist} · ${lines.some(hasWordTimings) ? '逐字时间轴' : lines.length ? '逐字进度（估算）' : '未找到同版本时间轴'}` : lyricMessage
  if (lyricEntry && !preserveJapanese && (lines.length || lyricEntry.plain) && !simplifiedLyricsReady()) {
    $('lyrics').replaceChildren(node('p', 'muted lyric-empty', '正在整理歌词…'))
    void prepareSimplifiedLyrics().then(() => { renderLyrics(); updateLyrics(media?.currentTime || 0, true) })
    return
  }
  $('lyrics').replaceChildren(...(lines.length ? lines.map(line => {
    const text = displayLyricText(line.text, preserveJapanese)
    if (!text) { const gap = node('span', 'lyric-gap'); gap.setAttribute('aria-hidden', 'true'); return gap }
    const item = button('', () => { lyricScrollUntil = 0; seekTo(Math.max(0, line.at - lyricOffset())) })
    item.className = 'lyric-line'; item.setAttribute('aria-label', `跳转至 ${formatTime(line.at)} ${text}`)
    const ink = node('span', 'lyric-ink')
    ink.setAttribute('aria-hidden', 'true')
    ink.append(...Array.from(text, character => node('span', 'lyric-character', character)))
    item.append(ink)
    return item
  }) : lyricEntry?.plain ? [node('p', 'muted lyric-empty', '未找到这段音源的同步时间轴，以下歌词暂不支持跟唱定位。'), ...lyricEntry.plain.split('\n').map(text => node('p', 'lyric-plain', displayLyricText(text, preserveJapanese)))] :
    [node('p', 'muted lyric-empty', lyricEntry?.instrumental ? '纯音乐，请欣赏' : lyricMessage)]))
  $('lyrics').scrollTop = 0
}
function updateLyrics(seconds, force = false) {
  if (!lyricEntry?.lines?.length) return
  try { positionLyrics(seconds, force) } catch (error) { lyricViewFailed(error) }
}
function positionLyrics(seconds, force) {
  const lines = lyricEntry?.lines || []
  const lyricSeconds = seconds + lyricOffset()
  const next = lyricIndex(lines, lyricSeconds)
  if (next !== activeLyric) {
    $('lyrics').children[activeLyric]?.classList.remove('active')
    $('lyrics').children[activeLyric]?.removeAttribute('aria-current')
    if ($('lyrics').children[next]?.matches('button.lyric-line')) {
      $('lyrics').children[next].classList.add('active')
      $('lyrics').children[next].setAttribute('aria-current', 'true')
    }
  }
  const characters = $('lyrics').children[next]?.querySelectorAll('.lyric-character') || []
  const filled = lyricFill(lines[next], lyricSeconds, lines[next + 1]?.at, media?.duration) * characters.length / 100
  characters.forEach((character, index) => character.style.setProperty('--character-fill', `${Math.max(0, Math.min(1, filled - index)) * 100}%`))
  if (next === activeLyric && !force && (!lyricScrollUntil || Date.now() < lyricScrollUntil)) return
  if (lyricScrollUntil && Date.now() >= lyricScrollUntil) lyricScrollUntil = 0
  activeLyric = next
  const container = $('lyrics'), line = container.children[next]
  if (line && (force || Date.now() >= lyricScrollUntil)) {
    const top = container.scrollTop + line.getBoundingClientRect().top - container.getBoundingClientRect().top - container.clientHeight / 2 + line.clientHeight / 2
    container.scrollTo({ top, behavior: force || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }
}
for (const event of ['wheel', 'touchmove']) $('lyrics').addEventListener(event, () => { lyricScrollUntil = Date.now() + 4000 }, { passive: true })
$('lyric-retry').onclick = () => loadLyrics(true)
for (const [id, step] of [['lyric-earlier', .5], ['lyric-later', -.5]]) $(id).onclick = () => {
  const bvid = current()?.bvid
  if (!bvid) return
  lyricOffsets[bvid] = Math.max(-15, Math.min(15, Math.round((lyricOffset() + step) * 2) / 2))
  localStorage.setItem('bili-music-lyric-offsets-v1', JSON.stringify(lyricOffsets))
  $('lyric-offset').textContent = lyricOffset() ? `${Math.abs(lyricOffset()).toFixed(1)} 秒${lyricOffset() > 0 ? '提前' : '延后'}` : lyricEntry?.lines?.some(hasWordTimings) ? '逐字时间轴' : '逐字进度（估算）'
  updateLyrics(media?.currentTime || 0, true)
}
let coverBvid
function renderNowTrack(track) {
  if (!track) return
  $('now-track-title').textContent = displayTitle(track)
  $('now-track-artist').textContent = track.artist
  if (coverBvid === track.bvid) return
  coverBvid = track.bvid
  for (const id of ['now-cover', 'dock-cover']) {
    const image = $(id)
    image.referrerPolicy = 'no-referrer'
    image.onerror = () => { image.onerror = null; image.src = '/cover-placeholder.svg' }
    image.src = coverUrl(track.cover) || '/cover-placeholder.svg'
  }
  $('now-cover').alt = track.title + ' 封面'
}
const mobileLayout = matchMedia('(max-width: 760px)')
function setNowOpen(open, updateHistory = true) {
  if (open) pauseRecommendations()
  document.body.classList.toggle('show-now-playing', open)
  $('main-content').inert = open
  document.querySelector('.rail').inert = open && mobileLayout.matches
  if (open) {
    if (updateHistory && !history.state?.musicPlayer) history.pushState({ musicPlayer: true }, '')
    $('now-close').focus()
    updateLyrics(media?.currentTime || 0, true)
  } else {
    if (updateHistory && history.state?.musicPlayer) history.back()
    $('now-jump').focus()
    renderRecommendations()
    scheduleRecommendations()
  }
}
function handleAppBack() {
  const dialog = [...document.querySelectorAll('dialog[open]')].at(-1)
  if (dialog) { dialog.close(); return }
  if (document.body.classList.contains('show-now-playing')) { setNowOpen(false); return }
  if (query || $('keyword').value.trim()) { chooseTab('discover'); return }
  const previous = navigationStack.pop()
  if (previous) {
    restoringNavigation = true
    selectedPlaylist = previous.selectedPlaylist
    chooseTab(previous.tab)
    restoringNavigation = false
    return
  }
  if (tab !== 'discover') { chooseTab('discover'); navigationStack.length = 0; return }
  if (platform === 'Android') void invoke('android_update', { action: 'background' })
}
for (const dialog of document.querySelectorAll('dialog')) {
  let outside = false
  const isOutside = event => { const r = dialog.getBoundingClientRect(); return event.target === dialog && (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) }
  dialog.addEventListener('pointerdown', event => { outside = isOutside(event) })
  dialog.addEventListener('pointerup', event => { if (outside && isOutside(event)) dialog.close(); outside = false })
}
if (platform === 'Android') {
  void import('@tauri-apps/api/app').then(({ onBackButtonPress }) => onBackButtonPress(handleAppBack)).catch(error => console.error('Unable to register Android back navigation', error))
}
$('now-close').onclick = () => setNowOpen(false)
function showLyrics(show) {
  document.body.classList.toggle('show-lyrics', show)
  $('cover-tab').setAttribute('aria-selected', String(!show))
  $('lyrics-tab').setAttribute('aria-selected', String(show))
  if (show) updateLyrics(media?.currentTime || 0, true)
}
$('cover-tab').onclick = () => showLyrics(false)
$('lyrics-tab').onclick = () => showLyrics(true)
for (const id of ['cover-tab', 'lyrics-tab']) $(id).onkeydown = event => {
  if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
    event.preventDefault()
    const next = id === 'cover-tab' ? 'lyrics-tab' : 'cover-tab'
    $(next).click(); $(next).focus()
  }
}
window.addEventListener('popstate', () => {
  const open = !!history.state?.musicPlayer
  if (document.body.classList.contains('show-now-playing') !== open) setNowOpen(open, false)
})
mobileLayout.addEventListener('change', () => {
  document.querySelector('.rail').inert = document.body.classList.contains('show-now-playing') && mobileLayout.matches
  updateLyrics(media?.currentTime || 0, true)
})
window.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !document.querySelector('dialog[open]') && document.body.classList.contains('show-now-playing')) setNowOpen(false)
})
let playbackTimer, playbackLoading = false
let playbackRetryId, playbackRetryCount = 0, playbackRetryTimer
function retryPlayback() {
  if (!current()) return false
  const id = toListen1(current()).id
  if (playbackRetryId !== id) { playbackRetryId = id; playbackRetryCount = 0 }
  if (playbackRetryCount >= 1) return false
  playbackRetryCount++
  clearTimeout(playbackRetryTimer)
  const position = media?.currentTime || 0
  const chosenIndex = index
  $('player-status').textContent = '音频连接中断，正在重新连接同一首歌…'
  playbackRetryTimer = setTimeout(() => {
    if (!current() || toListen1(current()).id !== id || index !== chosenIndex) return
    const track = player.currentAudio
    track?.howl?.unload()
    if (track) { track.howl = null; delete player._media_uri_list[track.id] }
    if (position > 0) {
      const resume = event => {
        if (player.currentAudio?.id !== id) { window.removeEventListener('listen1-player', resume); return }
        if (event.detail.type === 'BG_PLAYER:PLAY_STATE' && event.detail.data.reason === 'Playing') {
          window.removeEventListener('listen1-player', resume)
          seekTo(position)
        }
      }
      window.addEventListener('listen1-player', resume)
      setTimeout(() => window.removeEventListener('listen1-player', resume), 20000)
    }
    startTrack(chosenIndex, true)
  }, 750)
  return true
}
function watchPlayback() {
  playbackLoading = true
  clearTimeout(playbackTimer)
  const audio = player.currentAudio
  playbackTimer = setTimeout(() => {
    if (player.currentAudio === audio && !player.playing) {
      playbackLoading = false
      if (retryPlayback()) return
      scheduleRecommendations()
      $('player-status').textContent = '音频加载超时，点击底部播放按钮重试。'
      renderTransport()
    }
  }, 20000)
}
function startTrack(nextIndex, retry = false) {
  clearTimeout(playbackRetryTimer)
  if (!retry) { playbackRetryId = null; playbackRetryCount = 0 }
  if (!queue[nextIndex]) return
  index = nextIndex
  media = null
  const track = current()
  pauseRecommendations()
  $('now-playing').classList.add('has-track')
  renderNowTrack(track)
  $('source-link').href = videoPage(track.bvid)
  $('source-link').hidden = false
  $('player-status').textContent = '正在连接 B 站音频…'
  renderTransport()
  applyPlaybackMode()
  player.play(nextIndex)
}
window.addEventListener('listen1-error', event => { $('player-status').textContent = `播放失败：${event.detail}` })
window.addEventListener('listen1-player', event => {
  const { type, data } = event.detail
  if (type === 'BG_PLAYER:LOAD' && data?.currentPlaying?.id) {
    clearTimeout(playbackRetryTimer)
    if (playbackRetryId !== data.currentPlaying.id) { playbackRetryId = data.currentPlaying.id; playbackRetryCount = 0 }
    applyPlaybackMode()
    pauseRecommendations()
    const found = queue.findIndex(track => toListen1(track).id === data.currentPlaying.id)
    if (found >= 0) index = found
    document.querySelectorAll('.track').forEach((row, position) => row.classList.toggle('is-current', visibleTracks()[position]?.bvid === current()?.bvid))
    media = null
    if (!androidPlayback) watchPlayback()
    else { playbackLoading = !player.playing; $('player-status').textContent = playbackLoading ? '正在连接 B 站音频…' : '' }
    renderNowTrack(current())
    $('source-link').href = videoPage(current()?.bvid || '')
    prepareLyrics(current())
    renderTransport()
  }
  if (type === 'BG_PLAYER:PLAY_FAILED' || type === 'BG_PLAYER:RETRIEVE_URL_FAIL_ALL') {
    playbackLoading = false
    clearTimeout(playbackTimer)
    if (!androidPlayback && retryPlayback()) return
    scheduleRecommendations()
    const reason = { resolve: '无法获取音源', load: '音频加载失败', play: '无法开始播放' }[data?.stage] ?? '暂时无法播放'
    $('player-status').textContent = `${reason}，点击播放重试或查看原视频。`
    renderTransport()
  }
  if (type !== 'BG_PLAYER:PLAY_STATE' && type !== 'BG_PLAYER:FRAME_UPDATE') return
  if (!current() || toListen1(current()).id !== player.currentAudio?.id) return
  const howl = player.currentHowl
  media = { ready: howl?.state() === 'loaded', paused: !player.playing, ended: false,
    currentTime: audioTime(player), duration: howl?.duration() || 0 }
  if (player.playing) { playbackLoading = false; clearTimeout(playbackTimer) }
  if (type === 'BG_PLAYER:PLAY_STATE' && data.reason === 'Playing' && current()) {
    clearTimeout(playbackRetryTimer)
    $('player-status').textContent = ''
    const track = current()
    library.history = [track, ...library.history.filter(item => item.bvid !== track.bvid)].slice(0, 100)
    changedLibrary(false)
  }
  renderTransport()
  if (type === 'BG_PLAYER:PLAY_STATE' && data.reason === 'Playing') scheduleRecommendations()
  if (media.paused && media.ready) updateLyrics(media.currentTime)
})

let lyricFrame = null
function animateLyrics() {
  if (lyricFrame !== null) return
  const tick = () => {
    lyricFrame = null
    if (document.hidden || !current() || !media?.ready || !player.playing) return
    if (!lyricRequest && (!lyricAttempted || !lyricsCacheMatchesDuration(lyricEntry, media.duration))) {
      void loadLyrics().catch(lyricViewFailed)
    }
    updateLyrics(audioTime(player))
    lyricFrame = requestAnimationFrame(tick)
  }
  lyricFrame = requestAnimationFrame(tick)
}
window.addEventListener('listen1-player', animateLyrics)
document.addEventListener('visibilitychange', () => { if (!document.hidden) animateLyrics() })

function recommendationsVisible() {
  return tab === 'discover' && !query && !request && !document.hidden && !document.body.classList.contains('show-now-playing')
}
function pauseRecommendations() {
  clearTimeout(recommendationTimer)
  recommendationRequest?.abort()
  recommendationRequest = null
}
let recommendationFilterDisplayed, recommendationFilterSeen, recommendationFiltered = [], recommendationFilterPool, recommendationFilterLibrary, recommendationFilterMetadata, recommendationFilterChange = -1
function recommendationTracks() {
  if (recommendationFilterDisplayed !== recommendationDisplayed || recommendationFilterSeen !== recommendationSeen || recommendationFilterPool !== recommendationPool || recommendationFilterLibrary !== library || recommendationFilterMetadata !== lyricCache || recommendationFilterChange !== changeNumber) {
    recommendationFiltered = filterRecommendations(popularRecommendations(recommendationPool), library, lyricCache, 160, [...recommendationSeen.map(item => item.track), ...recommendationDisplayed])
    recommendationFilterDisplayed = recommendationDisplayed
    recommendationFilterSeen = recommendationSeen; recommendationFilterPool = recommendationPool; recommendationFilterLibrary = library; recommendationFilterMetadata = lyricCache; recommendationFilterChange = changeNumber
  }
  return recommendationFiltered
}
for (const [key, category] of Object.entries(recommendationCategories)) {
  const control = button(category.label, () => {
    if (recommendationCategory === key) return
    rememberRecommendations()
    pauseRecommendations()
    recommendationCategory = key
    recommendationLastAttempt = recommendationAttempts[key] || 0
    recommendationStorageKey = recommendationKey()
    const cached = readStorage(recommendationStorageKey, {})
    recommendationPool = Array.isArray(cached.tracks) ? cached.tracks : []
    recommendationSignature = cached.signature || ''; recommendationUpdated = cached.updated || 0
    recommendationCategoryPage = cached.page || 0; recommendationSeedOffset = cached.seedOffset || 0
    recommendationDisplayed = Array.isArray(cached.displayed) ? cached.displayed.slice(0, 12) : []
    recommendationWaiting = false; recommendationPrefetchPaused = false; recommendationNote = ''
    for (const item of $('recommendation-categories').children) item.setAttribute('aria-pressed', String(item === control))
    renderRecommendations(); scheduleRecommendations(0)
  })
  control.setAttribute('aria-pressed', String(key === recommendationCategory))
  $('recommendation-categories').append(control)
}
function renderRecommendations() {
  if (tab !== 'discover' || query) return
  const seeds = recommendationSeeds(library)
  if (!recommendationDisplayed.length && recommendationTracks().length >= 12) advanceRecommendations(false)
  const tracks = recommendationDisplayed, pending = recommendationTracks().length
  $('recommendation-play').disabled = !tracks.length
  $('recommendation-refresh').disabled = (recommendationCategory === 'personal' && !seeds.length) || (!pending && !!recommendationRequest)
  $('recommendation-status').textContent = recommendationCategory === 'personal' && !seeds.length ? '收藏歌曲、创建歌单或开始播放，让推荐更懂你。' : recommendationNote ||
    (tracks.length ? `${recommendationCategories[recommendationCategory].label} · 10万+播放 · 后续已缓存 ${Math.floor(pending / 12)} 批${recommendationRequest ? ' · 正在补充' : ''}` : recommendationRequest ? '正在后台寻找新的歌曲…' : '正在准备你的专属推荐…')
  $('recommendation-list').replaceChildren(...tracks.map((track, position) => {
    const item = node('li', 'recommendation-card')
    const control = button(`播放推荐 ${track.title}`, () => playTracks(tracks, position))
    control.className = 'recommendation-cover'
    const image = node('img'); image.alt = ''; image.loading = 'lazy'; image.decoding = 'async'; image.fetchPriority = 'low'; image.referrerPolicy = 'no-referrer'
    const originalCover = coverUrl(track.cover)?.replace(/@.*$/, '')
    image.src = originalCover ? originalCover + '@240w_240h_1c.webp' : '/cover-placeholder.svg'
    image.onerror = () => {
      if (originalCover && image.src !== originalCover) image.src = originalCover
      else { image.onerror = null; image.src = '/cover-placeholder.svg' }
    }
    const playMark = node('span', 'recommendation-play-mark'); playMark.innerHTML = icon('play')
    control.setAttribute('aria-label', `播放推荐 ${track.title}`)
    control.replaceChildren(image, playMark)
    const title = button(displayTitle(track), () => playTracks(tracks, position)); title.className = 'recommendation-name'; title.title = track.title
    const seedTitle = lyricCache[track.recommendation?.bvid]?.title || track.recommendation?.title || ''
    const reason = node('p', 'recommendation-reason', `B站 ${formatPlayCount(track.plays)}播放 · ${track.recommendation?.source || '曲库'}`)
    reason.title = `${reason.textContent} · ${seedTitle}`
    const actions = node('div', 'recommendation-card-actions')
    actions.append(node('span', '', track.artist || 'Bilibili 音乐'), button('收藏推荐歌曲', () => {
      if (!library.favorites.some(old => old.bvid === track.bvid)) library.favorites = [track, ...library.favorites].slice(0, 300)
      changedLibrary()
    }, 'heart'), button('推荐歌曲加入歌单', () => playlistDialog(track), 'plus'))
    item.append(control, title, reason, actions)
    return item
  }))
  if (!tracks.length) {
    const empty = node('li', 'recommendation-empty', recommendationCategory === 'personal' && !seeds.length ? '你的下一首喜欢，从这里开始。' : recommendationRequest ? '正在挑选音乐，搜索和播放可照常使用。' : recommendationNote || '正在寻找没听过的歌曲。')
    $('recommendation-list').append(empty)
  }
}
function playTracks(tracks, position = 0) {
  if (!tracks.length) return
  pauseRecommendations()
  queue = [...tracks]; index = -1
  player.setNewPlaylist(queue.map(toListen1))
  startTrack(position)
}
function cacheRecommendations() {
  try { localStorage.setItem(recommendationStorageKey, JSON.stringify({ signature: recommendationSignature, updated: recommendationUpdated, tracks: recommendationTracks(), displayed: recommendationDisplayed, page: recommendationCategoryPage, seedOffset: recommendationSeedOffset })) } catch { /* Keep the in-memory cache when storage is full. */ }
}
function stageRecommendations(tracks) {
  recommendationPool = filterRecommendations(popularRecommendations([...recommendationPool, ...tracks]), library, lyricCache, 160,
    [...recommendationSeen.map(item => item.track), ...recommendationDisplayed])
}
function advanceRecommendations(remember = true) {
  const next = recommendationTracks().slice(0, 12)
  if (!next.length) return false
  if (remember) rememberRecommendations()
  recommendationDisplayed = next
  recommendationWaiting = false
  recommendationNote = ''
  cacheRecommendations()
  return true
}
function scheduleRecommendations(delay = 1500) {
  clearTimeout(recommendationTimer)
  if (!recommendationsVisible() || $('keyword').value.trim() || recommendationRequest || playbackLoading) return
  if (recommendationCategory === 'personal' && !recommendationSeeds(library).length) return
  if (recommendationDisplayed.length && recommendationTracks().length >= 36) return
  if (recommendationPrefetchPaused && delay !== 0) return
  const wait = delay === 0 ? 0 : Math.max(typeof delay === 'number' ? delay : 1500, 5000 - (Date.now() - recommendationLastAttempt))
  recommendationTimer = setTimeout(() => void loadRecommendations(), wait)
}
async function loadRecommendations() {
  if (!recommendationsVisible() || $('keyword').value.trim() || recommendationRequest || playbackLoading) return
  let seeds = recommendationSeeds(library, recommendationSeedOffset)
  if (recommendationCategory === 'personal' && recommendationSeen.length) {
    const extras = recommendationSeen.slice(-12).reverse().filter(item => !seeds.some(seed => seed.track.bvid === item.track.bvid)).slice(0, 2).map(item => ({ track: item.track, reason: '相似音乐' }))
    seeds = [...seeds.slice(0, 4 - extras.length), ...extras]
  }
  if (recommendationCategory === 'personal' && !seeds.length) { renderRecommendations(); return }
  const controller = new AbortController()
  const before = recommendationDisplayed.length + recommendationTracks().length
  recommendationRequest = controller; recommendationLastAttempt = Date.now(); recommendationAttempts[recommendationCategory] = recommendationLastAttempt; recommendationNote = ''
  renderRecommendations()
  const partial = tracks => {
    if (recommendationRequest !== controller || controller.signal.aborted) return
    stageRecommendations(tracks)
    renderRecommendations()
  }
  const timer = setTimeout(() => controller.abort(), 10000)
  try {
    const found = recommendationCategory === 'personal' ? await recommendationBatch(seeds, relatedMusic, { signal: controller.signal, onPartial: partial }) :
      await categoryBatch(recommendationCategories[recommendationCategory].query, recommendationCategoryPage, categoryMusic,
        tracks => filterRecommendations(popularRecommendations(tracks), library, lyricCache, 160, [...recommendationSeen.map(item => item.track), ...recommendationDisplayed]), {
          signal: controller.signal, minimum: 36,
          onPartial: tracks => partial(tracks.map(track => ({ ...track, recommendation: { source: recommendationCategories[recommendationCategory].label, title: '分类发现' } }))),
        })
    if (recommendationRequest !== controller || controller.signal.aborted) return
    if (recommendationCategory !== 'personal') {
      recommendationCategoryPage = found.nextPage
      found.tracks = found.tracks.map(track => ({ ...track, recommendation: { source: recommendationCategories[recommendationCategory].label, title: '分类发现' } }))
    }
    stageRecommendations(found.tracks)
    recommendationPrefetchPaused = recommendationDisplayed.length + recommendationTracks().length <= before
    if (!recommendationDisplayed.length || recommendationWaiting) advanceRecommendations()
    recommendationSignature = recommendationCategory === 'personal' ? librarySignature(library) : recommendationCategory
    recommendationUpdated = Date.now(); recommendationSeedOffset += seeds.length
    if (recommendationWaiting) recommendationNote = '暂时没有新的10万+播放单曲，当前这一批已保留，可稍后重试或切换分类。'
    if (!recommendationDisplayed.length) recommendationNote = '暂时没有符合10万+播放条件的新单曲，试试其他分类。'
    cacheRecommendations()
  } catch (error) {
    if (recommendationRequest === controller) {
      recommendationPrefetchPaused = true
      if (!recommendationDisplayed.length && recommendationTracks().length) advanceRecommendations()
      recommendationNote = controller.signal.aborted ? '推荐缓存超时，已有歌曲仍可播放，可点击换一批重试。' : error.message
    }
  } finally {
    clearTimeout(timer)
    if (recommendationRequest === controller) {
      recommendationRequest = null; recommendationWaiting = false
      renderRecommendations(); scheduleRecommendations()
    }
  }
}
function rememberRecommendations() {
  if (tab !== 'discover' || query || !recommendationDisplayed.length) return
  recommendationSeen = recentRecommendationTracks([...recommendationSeen, ...recommendationDisplayed.map(track => ({ track, at: Date.now() }))])
  try { localStorage.setItem(`${storageKey}:recommendation-seen`, JSON.stringify(recommendationSeen)) } catch { /* Keep session exclusions if storage is full. */ }
}
window.addEventListener('pagehide', () => { rememberRecommendations(); cacheRecommendations() })
$('recommendation-play').onclick = () => playTracks(recommendationDisplayed)
$('recommendation-refresh').onclick = () => {
  if (!advanceRecommendations()) {
    recommendationWaiting = true
    recommendationPrefetchPaused = false
    recommendationNote = '正在准备下一批不重复的歌曲，当前这一批仍可播放。'
  }
  renderRecommendations(); scheduleRecommendations(0)
}
$('keyword').addEventListener('input', () => { pauseRecommendations(); if (!$('keyword').value.trim()) scheduleRecommendations() })
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseRecommendations(); else scheduleRecommendations() })
window.addEventListener('online', scheduleRecommendations)

function playlistDialog(track = null) {
  targetTrack = track
  $('playlist-dialog-title').textContent = track ? '加入歌单' : '新建歌单'
  $('playlist-choice').replaceChildren(node('option', '', '新建歌单'))
  $('playlist-choice').firstChild.value = ''
  for (const { id, name } of library.playlists) {
    const entry = node('option', '', name); entry.value = id
    $('playlist-choice').append(entry)
  }
  $('playlist-choice').hidden = $('playlist-choice-label').hidden = !track || !library.playlists.length
  $('playlist-choice').value = track ? library.playlists.find(list => tab !== 'playlists' || list.id !== selectedPlaylist)?.id || '' : ''
  $('playlist-name').value = ''
  $('playlist-note').textContent = ''
  updatePlaylistNameField()
  $('playlist-dialog').showModal()
}
function updatePlaylistNameField() {
  $('playlist-name').hidden = $('playlist-name-label').hidden = !!targetTrack && !!$('playlist-choice').value
}
$('playlist-choice').onchange = updatePlaylistNameField
function changedLibrary(render = true) {
  dirty = true
  changeNumber++
  persist()
  renderCurrentFavorite()
  if (render || tab === 'history') renderCollection()
  queueSync()
  renderRecommendations()
  scheduleRecommendations()
}

$('search-back').onclick = () => chooseTab('discover')
$('search-form').onsubmit = event => { event.preventDefault(); void runSearch($('keyword').value) }
$('discovery').onclick = event => {
  const target = event.target.closest('[data-query]')
  if (target) void runSearch(target.dataset.query)
}
$('more').onclick = () => runSearch(query, page + 1)
for (const tabButton of document.querySelectorAll('[data-tab]')) tabButton.onclick = () => {
  const wasPlaying = document.body.classList.contains('show-now-playing')
  if (wasPlaying) setNowOpen(false)
  chooseTab(tabButton.dataset.tab)
  if (wasPlaying) tabButton.focus()
}
const selectedList = () => library.playlists.find(list => list.id === selectedPlaylist)
let copySourceId = null, deleteSourceId = null
function saveBulkLibrary(nextLibrary) {
  if (new TextEncoder().encode(JSON.stringify(nextLibrary)).length > 900000) throw new Error('曲库接近同步服务大小上限，请先整理曲库。')
  library = nextLibrary
  changedLibrary()
}
$('playlist-like-all').onclick = () => {
  const source = selectedList()
  if (!source) return
  try {
    const result = mergePlaylistTracks(library.favorites, source.tracks, 300)
    if (result.added) saveBulkLibrary({ ...library, favorites: result.tracks })
    $('collection-status').textContent = `已添加 ${result.added} 首到喜欢，跳过 ${result.skipped} 首已存在歌曲。`
  } catch (error) { $('collection-status').textContent = error.message }
}
$('playlist-copy-all').onclick = () => {
  const source = selectedList()
  if (!source) return
  copySourceId = source.id
  const targets = library.playlists.filter(list => list.id !== source.id)
  $('playlist-copy-choice').replaceChildren(...targets.map(list => { const option = node('option', '', `${list.name} · ${list.tracks.length} 首`); option.value = list.id; return option }))
  $('playlist-copy-summary').textContent = `将「${source.name}」的 ${source.tracks.length} 首歌曲添加到目标歌单，已存在的歌曲会跳过。`
  $('playlist-copy-status').textContent = targets.length ? '' : '还没有其他歌单，请先新建一个歌单。'
  $('playlist-copy-confirm').disabled = !targets.length
  $('playlist-copy-dialog').showModal()
}
$('playlist-copy-form').onsubmit = event => {
  event.preventDefault()
  const source = library.playlists.find(list => list.id === copySourceId)
  const target = library.playlists.find(list => list.id === $('playlist-copy-choice').value)
  if (!source || !target || source.id === target.id) { $('playlist-copy-status').textContent = '歌单已变化，请关闭后重新选择。'; return }
  try {
    const result = mergePlaylistTracks(target.tracks, source.tracks, 100)
    if (result.added) saveBulkLibrary({ ...library, playlists: library.playlists.map(list => list.id === target.id ? { ...list, tracks: result.tracks } : list) })
    $('playlist-copy-dialog').close()
    $('collection-status').textContent = `已添加 ${result.added} 首到「${target.name}」，跳过 ${result.skipped} 首已存在歌曲。`
  } catch (error) { $('playlist-copy-status').textContent = error.message }
}
function confirmDeletePlaylist(source) {
  if (!source) return
  deleteSourceId = source.id
  $('playlist-delete-summary').textContent = `确定删除「${source.name}」（${source.tracks.length} 首）吗？`
  $('playlist-delete-dialog').showModal()
}
$('playlist-delete').onclick = () => confirmDeletePlaylist(selectedList())
$('playlist-delete-confirm').onclick = () => {
  const source = library.playlists.find(list => list.id === deleteSourceId)
  if (!source) { $('playlist-delete-dialog').close(); return }
  try {
    const nextPlaylists = library.playlists.filter(list => list.id !== source.id)
    if (selectedPlaylist === source.id) selectedPlaylist = nextPlaylists[0]?.id || null
    saveBulkLibrary({ ...library, playlists: nextPlaylists })
    $('playlist-delete-dialog').close()
    $('collection-status').textContent = `已删除歌单「${source.name}」。`
  } catch (error) { $('playlist-delete-summary').textContent = error.message }
}
$('playlist-new').onclick = () => playlistDialog()
let importRun = null, importParsed = null, importMatches = [], importMissing = []
function importStatus(message) { $('import-status').textContent = message }
function showImportReport() {
  const count = importParsed?.songs.length || 0
  $('import-confirm').disabled = !!importRun || !importMatches.length
  importStatus(`读取 ${count} 首 · 匹配 ${importMatches.length} 首 · 未匹配 ${importMissing.length} 首${importParsed?.skipped.length ? ` · 原文件缺少歌名 ${importParsed.skipped.length} 首` : ''}。确认后新建歌单。`)
  $('import-unmatched').replaceChildren(...importMissing.slice(0, 30).map(song => node('li', '', `${song.title}${song.artist ? ` · ${song.artist}` : ''}`)))
  if (importMissing.length > 30) $('import-unmatched').append(node('li', '', `另有 ${importMissing.length - 30} 首未展示`))
}
function stopImport() { importRun?.abort(); importRun = null }
async function matchImport(parsed) {
  stopImport()
  importParsed = parsed; importMatches = []; importMissing = []
  $('import-unmatched').replaceChildren()
  const controller = new AbortController()
  importRun = controller
  $('import-confirm').disabled = true
  const seen = new Set()
  try {
    for (const [position, song] of parsed.songs.entries()) {
      if (controller.signal.aborted) return
      let track = song.track || null
      if (!track) {
        const artist = song.artist.split(/\s*\/\s*/)[0]
        for (const term of [...new Set([`${song.title} ${artist}`.trim(), song.title])]) {
          const requestController = new AbortController()
          const abortRequest = () => requestController.abort()
          controller.signal.addEventListener('abort', abortRequest, { once: true })
          const timeout = setTimeout(abortRequest, 10000)
          try {
            const found = await searchMusic(term, 1, { signal: requestController.signal })
            track = matchBilibiliSong(song, found.tracks)
            if (track) break
          } catch { if (controller.signal.aborted) return }
          finally { clearTimeout(timeout); controller.signal.removeEventListener('abort', abortRequest) }
        }
      }
      if (track && !seen.has(track.bvid)) {
        seen.add(track.bvid)
        importMatches.push({ ...track, cover: coverUrl(track.cover || track.img_url), img_url: coverUrl(track.img_url || track.cover) })
      } else importMissing.push(song)
      importStatus(`正在匹配 ${position + 1}/${parsed.songs.length} 首 · 已找到 ${importMatches.length} 首。搜索与播放时长取决于 B 站响应。`)
      if (!song.track) await new Promise(resolve => setTimeout(resolve, 180))
    }
    showImportReport()
  } finally {
    if (importRun === controller) { importRun = null; $('import-confirm').disabled = !importMatches.length }
  }
}
$('playlist-import').onclick = () => {
  stopImport(); importParsed = null; importMatches = []; importMissing = []
  $('import-link').value = ''; $('import-file').value = ''; $('import-file-name').textContent = '支持 CSV、JSON、TXT'; $('import-unmatched').replaceChildren()
  $('import-confirm').disabled = true
  importStatus('文件和链接都只用于读取歌曲信息；确认前不会修改曲库。')
  $('import-dialog').showModal()
}
$('import-link-start').onclick = async () => {
  stopImport()
  const controller = new AbortController()
  importRun = controller
  $('import-confirm').disabled = true
  importStatus('正在读取网易云公开歌单…')
  try {
    const parsed = await loadNeteasePlaylist($('import-link').value, { signal: controller.signal })
    if (importRun === controller) await matchImport(parsed)
  } catch (error) { if (!controller.signal.aborted) importStatus(error.message || '读取失败，请改用导出文件。') }
  finally { if (importRun === controller) importRun = null }
}
$('import-file').onchange = async () => {
  const file = $('import-file').files?.[0]
  if (!file) return
  $('import-file-name').textContent = file.name
  stopImport()
  try { await matchImport(parsePlaylistFile(await file.text(), file.name)) }
  catch (error) { importStatus(error.message || '文件读取失败。'); $('import-confirm').disabled = true }
}
$('import-file-button').onclick = () => $('import-file').click()
$('import-cancel').onclick = () => { stopImport(); $('import-dialog').close() }
$('import-dialog').addEventListener('close', stopImport)
$('import-confirm').onclick = () => {
  if (importRun || !importParsed || !importMatches.length) return
  const chunks = Math.ceil(importMatches.length / 100)
  if (library.playlists.length + chunks > 30) { importStatus('歌单数量会超过 30 个，请先整理现有歌单。'); return }
  const added = []
  for (let i = 0; i < chunks; i++) added.push({ id: crypto.randomUUID(),
    name: `${importParsed.name}${chunks > 1 ? ` (${i + 1})` : ''}`.slice(0, 80),
    tracks: importMatches.slice(i * 100, (i + 1) * 100) })
  const updated = { ...library, playlists: [...library.playlists, ...added] }
  if (new TextEncoder().encode(JSON.stringify(updated)).length > 900000) {
    importStatus('曲库接近同步服务大小上限，请先减少导入数量。'); return
  }
  library.playlists.push(...added)
  selectedPlaylist = added[0].id
  $('import-dialog').close()
  changedLibrary()
}
async function downloadPlaylist(content, filename, type) {
  if (native) {
    const { save } = await import('@tauri-apps/plugin-dialog')
    const path = await save({ defaultPath: filename })
    if (!path) return false
    await (await import('@tauri-apps/plugin-fs')).writeTextFile(path, content)
    return true
  }
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = node('a')
  link.href = url; link.download = filename
  document.body.append(link); link.click(); link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return true
}
$('playlist-export').onclick = () => { $('export-status').textContent = ''; $('export-dialog').showModal() }
for (const [id, extension, make, type] of [
  ['export-csv', 'csv', exportPlaylistCsv, 'text/csv;charset=utf-8'],
  ['export-json', 'json', exportPlaylistJson, 'application/json;charset=utf-8'],
]) $(id).onclick = async () => {
  const playlist = library.playlists.find(list => list.id === selectedPlaylist)
  if (!playlist) return
  try {
    const saved = await downloadPlaylist(make(playlist), `${playlist.name.replace(/[\\/:*?"<>|]/g, '_')}.${extension}`, type)
    if (saved) $('export-dialog').close()
  } catch (error) { $('export-status').textContent = `保存失败：${error.message || error}` }
}
$('playlist-form').onsubmit = event => {
  event.preventDefault()
  let list = targetTrack && library.playlists.find(entry => entry.id === $('playlist-choice').value)
  if (!list) {
    const name = $('playlist-name').value.trim()
    if (!name || library.playlists.length >= 30) {
      $('playlist-note').textContent = name ? '已达到 30 个歌单的上限。' : '请输入歌单名称。'
      return
    }
    list = { id: crypto.randomUUID(), name, tracks: [] }
    library.playlists.push(list)
  }
  if (targetTrack && !list.tracks.some(item => item.bvid === targetTrack.bvid)) {
    if (list.tracks.length >= 100) { $('playlist-note').textContent = '该歌单已达到 100 首上限。'; return }
    list.tracks.push(targetTrack)
  }
  selectedPlaylist = list.id
  $('playlist-dialog').close()
  changedLibrary()
}
for (const close of document.querySelectorAll('[data-close]')) close.onclick = () => $(close.dataset.close).close()
$('previous').innerHTML = icon('previous')
$('next').innerHTML = icon('next')
$('previous').onclick = () => player.skip('prev')
$('next').onclick = () => player.skip('next')
$('play').onclick = () => {
  if (!androidPlayback && current() && !media?.ready) {
    const track = player.currentAudio
    track?.howl?.unload()
    if (track) { track.howl = null; delete player._media_uri_list[track.id] }
    startTrack(index); return
  }
  clearTimeout(playbackRetryTimer)
  command(media?.paused ? 'play' : 'pause')
}
$('current-favorite').innerHTML = icon('heart')
$('current-favorite').onclick = () => { if (current()) toggleFavorite(current()) }
$('current-add').onclick = () => { if (current()) playlistDialog(current()) }
const playlistModeButtons = document.querySelectorAll('[data-playback-mode]')
function applyPlaybackMode() {
  player.loop_mode = mode === 'shuffle' ? 2 : mode === 'single' ? 1 : 0
  $('mode').textContent = modeLabel[mode]
  $('mode').setAttribute('aria-label', `全局播放模式：${modeLabel[mode]}`)
  for (const control of playlistModeButtons) {
    control.setAttribute('aria-pressed', String(control.dataset.playbackMode === mode))
  }
}
function setPlaybackMode(nextMode) {
  mode = nextMode
  applyPlaybackMode()
  localStorage.setItem('bili-music-mode', mode)
}
applyPlaybackMode()
$('mode').onclick = () => setPlaybackMode(modes[(modes.indexOf(mode) + 1) % modes.length])
for (const control of playlistModeButtons) {
  control.onclick = () => setPlaybackMode(control.dataset.playbackMode)
}
$('playlist-play-all').onclick = () => {
  const tracks = visibleTracks()
  playTracks(tracks, mode === 'shuffle' ? Math.floor(Math.random() * tracks.length) : 0)
}
$('seek').oninput = () => {
  seeking = true
  $('elapsed').textContent = formatTime(Number($('seek').value))
  $('seek').style.setProperty('--fill', `${100 * Number($('seek').value) / Number($('seek').max)}%`)
}
$('seek').onchange = () => { seeking = false; seekTo(Number($('seek').value)) }
$('volume').value = chosenVolume
function renderVolume() {
  $('volume-value').value = `${Math.round(chosenVolume * 100)}%`
  $('volume').style.setProperty('--fill', `${chosenVolume * 100}%`)
  $('volume').setAttribute('aria-valuetext', `${Math.round(chosenVolume * 100)}%`)
}
renderVolume()
$('volume').oninput = () => {
  chosenVolume = Number($('volume').value)
  renderVolume()
  localStorage.setItem('bili-music-volume', String(chosenVolume))
  command('volume', chosenVolume)
}
$('now-jump').onclick = () => {
  if (current()) {
    setNowOpen(true)
  } else { chooseTab('discover'); $('keyword').focus() }
}
$('queue-open').onclick = () => {
  $('queue-list').replaceChildren(...queue.map((track, position) => {
    const entry = node('li')
    const play = button(displayTitle(track), () => { $('queue-dialog').close(); startTrack(position) })
    if (position === index) play.setAttribute('aria-current', 'true')
    entry.append(play)
    return entry
  }))
  if (!queue.length) $('queue-list').append(node('li', '', '队列为空'))
  $('queue-dialog').showModal()
}
$('source-link').onclick = async event => {
  if (!native || !current()) return
  event.preventDefault()
  const { openUrl } = await import('@tauri-apps/plugin-opener')
  try { await openUrl(videoPage(current().bvid)) }
  catch { $('player-status').textContent = '系统无法打开原视频链接。' }
}
const syncUrl = `${(import.meta.env.VITE_SYNC_URL || 'https://bili-music-sync.plaud-academy.workers.dev').replace(/\/$/, '')}/api/library`
const accountUrl = syncUrl.replace(/\/api\/library$/, '/api/account')
let session = storedSession
let key = session || localStorage.getItem('bili-music-sync-key') || ''
let syncUser = storedUsername
let authMode = 'login'
let passwordEditing = false
let syncing = false
let syncTimer
let changeNumber = 0
let conflict = null
function switchLocalLibrary(username) {
  const nextKey = username ? accountStorageKey(username) : guestStorageKey
  if (nextKey === storageKey) return
  persist()
  pauseRecommendations()
  player.pause()
  player.stopAll(); window.Howler.unload(); player.playlist = []; player.index = -1
  queue = []; index = -1; media = null
  clearTimeout(playbackTimer)
  lyricRequest?.abort(); lyricRequest = null; lyricTrackId = null; lyricEntry = null; lyricAttempted = false
  lyricMessage = '播放歌曲后自动匹配歌词'; renderLyrics()
  $('player-status').textContent = ''; $('source-link').hidden = true
  $('now-track-title').textContent = '音乐，让片刻有了回响'; $('now-track-artist').textContent = '选一首喜欢的歌，戴上耳机'
  coverBvid = null
  for (const id of ['now-cover', 'dock-cover']) $(id).src = '/cover-placeholder.svg'
  setNowOpen(false, false)
  storageKey = nextKey
  const saved = readStorage(storageKey, { library: blankLibrary(), revision: 0, dirty: false })
  library = saved.library; revision = saved.revision; dirty = saved.dirty
  recommendationStorageKey = recommendationKey()
  recommendationSeen = recentRecommendationTracks(readStorage(`${storageKey}:recommendation-seen`, []))
  const recommendations = readStorage(recommendationStorageKey, {})
  recommendationPool = Array.isArray(recommendations.tracks) ? recommendations.tracks.slice(0, 160) : []
  recommendationSignature = recommendations.signature || ''
  recommendationUpdated = recommendations.updated || 0
  recommendationCategoryPage = recommendations.page || 0
  recommendationSeedOffset = recommendations.seedOffset || 0
  recommendationDisplayed = Array.isArray(recommendations.displayed) ? recommendations.displayed.slice(0, 12) : []
  recommendationWaiting = false; recommendationPrefetchPaused = false
  recommendationLastAttempt = 0; recommendationAttempts = {}; recommendationNote = ''
  selectedPlaylist = null
  persist()
  renderTransport()
  renderCollection()
  scheduleRecommendations()
}
function setConflict(snapshot) {
  conflict = snapshot
  $('sync-conflict').hidden = !snapshot
  if (snapshot && !$('cloud-dialog').open) { $('sync-dialog').close(); $('cloud-dialog').showModal() }
}
function setSyncStatus(message, tone = 'info') {
  $('sync-status').textContent = message
  $('sync-status').dataset.tone = tone
  $('cloud-status').textContent = message
  $('cloud-status').dataset.tone = tone
  renderCloudSync()
  const label = conflict ? '处理同步冲突' : '云端同步'
  $('sync-open').querySelector('span:last-child').textContent = label
  $('sync-open-mobile').setAttribute('aria-label', label)
}
function renderCloudSync() {
  const last = readStorage(`qiyin:last-sync-delta:${syncUser.toLowerCase()}`, null)
  $('cloud-auto').textContent = session ? `自动同步已开启 · ${syncUser}` : '登录后自动同步'
  $('cloud-count').textContent = session && last ? `本次同步 ${last.count} 首歌曲` : '尚无成功同步记录'
  $('cloud-time').textContent = `最近成功同步：${session && last ? new Date(last.at).toLocaleString('zh-CN', { hour12: false }) : '暂无记录'}`
  $('cloud-login').hidden = !!session
  $('cloud-manual').disabled = !session || syncing || !!conflict
  $('cloud-manual').setAttribute('aria-busy', String(syncing))
  $('cloud-manual-label').textContent = syncing ? '正在同步…' : '立即同步'
}
function renderSyncForm() {
  const loggedIn = !!session
  $('sync-account').hidden = !loggedIn
  $('sync-account-name').textContent = syncUser
  $('sync-modes').hidden = loggedIn
  $('sync-mode-login').setAttribute('aria-pressed', String(authMode === 'login'))
  $('sync-mode-register').setAttribute('aria-pressed', String(authMode === 'register'))
  $('sync-login-fields').hidden = loggedIn
  $('sync-register-fields').hidden = loggedIn || authMode !== 'register'
  $('sync-register-confirm').disabled = loggedIn || authMode !== 'register'
  $('sync-change-fields').hidden = !loggedIn || !passwordEditing
  $('sync-new-password').disabled = $('sync-confirm-password').disabled = !loggedIn || !passwordEditing
  $('sync-change-password').hidden = !loggedIn || !passwordEditing
  $('sync-edit-password').hidden = !loggedIn
  $('sync-edit-password').textContent = passwordEditing ? '取消修改' : '修改密码'
  $('sync-submit').hidden = loggedIn
  $('sync-disconnect').hidden = !key
  $('sync-intro').textContent = loggedIn
    ? `已登录 ${syncUser}。收藏、歌单和最近播放会自动同步。`
    : authMode === 'register' ? '注册个人账号后，在手机和电脑上登录同一账号即可同步。'
      : '登录同一账号，自动同步你的收藏、歌单和最近播放。'
  if (!$('sync-submit').disabled) $('sync-submit').textContent = authMode === 'register' ? '注册' : '登录'
  $('sync-password').autocomplete = authMode === 'register' ? 'new-password' : 'current-password'
}
async function accountRequest(path, body, credential) {
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
  const response = await (native ? fetchNative : fetch)(accountUrl + path, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...(credential ? { Authorization: `Bearer ${credential}` } : {}) },
    body: JSON.stringify(body), signal: controller.signal,
  })
  const result = await response.json()
  if (!response.ok) throw new Error((path === '/password' && response.status === 401 ? '登录已过期，请重新登录。' :
    { 401: '账号或密码不正确。', 409: '账号已被使用，请换一个名称或直接登录。', 429: '尝试次数过多，请稍后再试。' }[response.status]) || result.error || '请求失败。')
  return result
  } catch (error) {
    if (error.name === 'AbortError') throw new Error('连接超时，请检查网络后重试。')
    throw error
  } finally { clearTimeout(timeout) }
}
function queueSync() {
  if (!key || conflict) return
  clearTimeout(syncTimer)
  syncTimer = setTimeout(() => void syncLibrary(), 1200)
}
function applyCloud(snapshot, keepBackup = false) {
  if (keepBackup) localStorage.setItem('bili-music-sync-backup', JSON.stringify(library))
  library = snapshot.library ?? blankLibrary()
  revision = snapshot.revision
  dirty = false
  persist()
  renderCollection()
  renderCurrentFavorite()
  scheduleRecommendations()
}
async function syncLibrary() {
  if (!key || syncing || conflict) return
  syncing = true
  const activeKey = key
  const doFetch = native ? fetchNative : fetch
  const method = dirty ? 'PUT' : 'GET'
  const changesAtStart = changeNumber
  const localBefore = structuredClone(library)
  const baselineKey = `qiyin:sync-baseline:${syncUser.toLowerCase()}`
  let baseline = readStorage(baselineKey, null)
  setSyncStatus('正在同步…')
  renderCloudSync()
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const headers = { Authorization: `Bearer ${activeKey}` }
    const options = { method, headers, signal: controller.signal }
    if (method === 'PUT' && !baseline) {
      const previous = await doFetch(syncUrl, { headers, signal: controller.signal })
      if (!previous.ok) throw new Error(`无法读取同步基准（HTTP ${previous.status}）。`)
      baseline = (await previous.json()).library || blankLibrary()
      if (key !== activeKey) return
    }
    if (method === 'PUT') {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify({ revision, library: localBefore })
    }
    const response = await doFetch(syncUrl, options)
    if (key !== activeKey) return
    if (response.status === 401) {
      if (session === activeKey) {
        session = ''; key = ''
        localStorage.removeItem('bili-music-session')
        localStorage.removeItem('bili-music-account-user')
        syncUser = ''; authMode = 'login'
        $('sync-user').value = $('sync-password').value = $('sync-register-confirm').value = ''
        // Expired cloud credentials must not interrupt local playback.
        renderSyncForm()
        setSyncStatus('登录已过期，请重新登录。')
        throw new Error('登录已过期，请重新登录。')
      }
      throw new Error('原同步密钥不正确。')
    }
    if (!response.ok && response.status !== 409) throw new Error(`同步服务暂不可用（HTTP ${response.status}）。`)
    const snapshot = await response.json()
    if (key !== activeKey) return
    if (!Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0 ||
      (snapshot.library && !['favorites','playlists','history'].every(name => Array.isArray(snapshot.library[name])))) {
      throw new Error('同步服务返回了无效的曲库。')
    }
    if (response.status === 409) {
      setConflict(snapshot)
      setSyncStatus('需要处理同步冲突。')
      return
    }
    if (method === 'PUT') {
      revision = snapshot.revision
      dirty = changesAtStart !== changeNumber
      persist()
      if (dirty) queueSync()
    } else if (changesAtStart !== changeNumber) queueSync()
    else if (snapshot.revision !== revision) applyCloud(snapshot)
    if (dirty || changesAtStart !== changeNumber) { setSyncStatus('曲库有新改动，正在继续自动同步…'); return }
    const count = changedSongCount(method === 'PUT' ? baseline : localBefore, method === 'PUT' ? localBefore : library)
    localStorage.setItem(baselineKey, JSON.stringify(method === 'PUT' ? localBefore : library))
    localStorage.setItem(`qiyin:last-sync-delta:${syncUser.toLowerCase()}`, JSON.stringify({ at: Date.now(), count }))
    setSyncStatus(count ? `本次成功同步 ${count} 首歌曲（含新增、修改或移除，按歌曲去重）。` : '已是最新，本次同步 0 首歌曲。', 'success')
  } catch (error) {
    if (key === activeKey) setSyncStatus(error.message || '同步失败，请检查网络。', 'error')
  } finally {
    clearTimeout(timeout)
    syncing = false
    renderCloudSync()
    if (key && key !== activeKey) queueSync()
  }
}
$('sync-mode-login').onclick = () => { authMode = 'login'; renderSyncForm(); setSyncStatus('输入账号密码即可登录。') }
$('sync-mode-register').onclick = () => { authMode = 'register'; renderSyncForm(); setSyncStatus('设置账号和至少 6 位密码。') }
$('account-open').onclick = () => {
  $('sync-user').value = syncUser
  $('sync-password').value = ''
  $('sync-new-password').value = $('sync-confirm-password').value = ''
  $('sync-register-confirm').value = ''
  passwordEditing = false
  $('sync-dialog').showModal()
  renderSyncForm()
  if (session) { setSyncStatus('已连接。'); return }
  setSyncStatus(authMode === 'register' ? '设置账号和至少 6 位密码。' : '输入账号密码即可登录。')
}
$('sync-open').onclick = () => {
  renderCloudSync()
  if (!session) $('cloud-status').textContent = '请先通过账号入口登录，之后曲库会自动同步。'
  $('cloud-dialog').showModal()
}
$('sync-open-mobile').onclick = () => $('sync-open').click()
$('cloud-login').onclick = () => { $('cloud-dialog').close(); $('account-open').click() }
$('cloud-manual').onclick = () => void syncLibrary()
$('sync-edit-password').onclick = () => {
  passwordEditing = !passwordEditing
  $('sync-new-password').value = $('sync-confirm-password').value = ''
  renderSyncForm()
  setSyncStatus(passwordEditing ? '输入新密码并再次确认。' : '已取消修改密码。')
  if (passwordEditing) $('sync-new-password').focus()
}
$('sync-form').onsubmit = async event => {
  event.preventDefault()
  if (session) { if (passwordEditing) $('sync-change-password').click(); return }
  const username = $('sync-user').value.trim(), password = $('sync-password').value
  if (!username || !password) { setSyncStatus('请输入账号和密码。'); return }
  if (authMode === 'register' && (!/^[A-Za-z0-9_.-]{3,40}$/.test(username) || password.length < 6 || password.length > 128)) {
    setSyncStatus('账号需 3–40 位英文字母、数字、点、下划线或短横线；密码需 6–128 位。'); return
  }
  if (authMode === 'register' && password !== $('sync-register-confirm').value) { setSyncStatus('两次输入的密码不一致。'); return }
  $('sync-submit').disabled = true
  $('sync-submit').textContent = authMode === 'register' ? '正在注册…' : '正在登录…'
  $('sync-form').setAttribute('aria-busy', 'true')
  setSyncStatus(authMode === 'register' ? '正在注册…' : '正在登录…')
  try {
    const result = await accountRequest(authMode === 'register' ? '/register' : '/login', { username, password })
    switchLocalLibrary(result.username)
    session = result.token; key = session; syncUser = result.username
    authMode = 'login'
    passwordEditing = false
    localStorage.setItem('bili-music-session', session)
    localStorage.setItem('bili-music-account-user', syncUser)
    localStorage.removeItem('bili-music-sync-key')
    $('sync-password').value = ''; $('sync-register-confirm').value = ''
    setConflict(null)
    renderSyncForm()
    setSyncStatus('已登录，正在同步曲库…', 'success')
  } catch (error) { setSyncStatus(error.message || '登录失败，请检查网络。', 'error'); return }
  finally { $('sync-submit').disabled = false; $('sync-form').removeAttribute('aria-busy'); renderSyncForm() }
  void syncLibrary()
}
$('sync-change-password').onclick = async () => {
  const password = $('sync-new-password').value
  if (password.length < 6 || password.length > 128) { setSyncStatus('新密码需要 6–128 位。'); return }
  if (password !== $('sync-confirm-password').value) { setSyncStatus('两次输入的密码不一致。'); return }
  const action = $('sync-change-password')
  action.disabled = true
  action.textContent = '正在保存…'
  setSyncStatus('正在保存新密码…')
  try {
    await accountRequest('/password', { password }, session)
    $('sync-new-password').value = $('sync-confirm-password').value = ''
    passwordEditing = false
    renderSyncForm()
    setSyncStatus('密码已更新，其他设备可用新密码登录。', 'success')
  } catch (error) { setSyncStatus(error.message || '保存失败，请重试。', 'error') }
  finally { action.disabled = false; action.textContent = '保存新密码' }
}
$('sync-disconnect').onclick = async () => {
  const oldSession = session
  key = ''; session = ''; syncUser = ''; authMode = 'login'
  passwordEditing = false
  $('sync-user').value = $('sync-password').value = $('sync-register-confirm').value = ''
  localStorage.removeItem('bili-music-session')
  localStorage.removeItem('bili-music-account-user')
  localStorage.removeItem('bili-music-sync-key')
  setConflict(null)
  switchLocalLibrary('')
  renderSyncForm()
  setSyncStatus('已退出登录。原账号的本机曲库仍保留，重新登录即可查看。')
  if (oldSession) {
    try { await (native ? fetchNative : fetch)(accountUrl + '/logout', { method: 'POST', headers: { Authorization: `Bearer ${oldSession}` } }) }
    catch { /* The local session is already discarded; its server expiry still applies. */ }
  }
}
$('sync-cloud').onclick = () => {
  if (!conflict) return
  applyCloud(conflict, true)
  setConflict(null)
  setSyncStatus('已使用云端曲库，本机旧曲库已备份。')
}
$('sync-local').onclick = () => {
  if (!conflict) return
  revision = conflict.revision
  dirty = true
  persist()
  setConflict(null)
  void syncLibrary()
}
window.addEventListener('online', () => void syncLibrary())
window.addEventListener('focus', () => void syncLibrary())
document.addEventListener('visibilitychange', () => { if (!document.hidden) void syncLibrary() })
setInterval(() => { if (!document.hidden) void syncLibrary() }, 30000)
for (const element of document.querySelectorAll('[data-icon]')) element.innerHTML = icon(element.dataset.icon)
if (platform) {
  let update = null
  let checking = false
  let lastCheck = 0
  let cachedRelease = null
  let cachedAt = 0
  let downloading = false
  let installationReady = false
  let failedChecks = 0
  let retryTimer
  const dialog = $('update-dialog')
  $('update-open').hidden = false
  function showUpdate(release, currentVersion, manual, cached = false) {
    update = availableUpdate(release, currentVersion, platform)
    $('update-open').textContent = '检查更新'
    $('update-notice').hidden = true
    if (update) {
      $('update-status').textContent = `发现栖音 ${update.version}。当前版本 ${currentVersion}。${platform === 'Android' ? '下载完成后将打开系统安装界面。' : '点击下载新版。'}${cached ? '（使用最近成功检查结果）' : ''}`
      $('update-download').hidden = false
      $('update-download').textContent = '下载并更新'
      if (!dialog.open) dialog.showModal()
    } else if (manual) $('update-status').textContent = `栖音 ${currentVersion} 已是最新版本。${cached ? '（最近检查结果）' : ''}`
  }
  async function checkUpdate(manual = false) {
    if (manual) {
      $('sync-dialog').close(); $('cloud-dialog').close()
      if (!dialog.open) dialog.showModal()
    }
    if (checking || downloading) return
    clearTimeout(retryTimer)
    checking = true
    lastCheck = Date.now()
    $('update-status').textContent = '正在检查更新…'
    $('update-download').hidden = true
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 15000)
    const currentVersion = bundledVersion
    try {
      if (cachedRelease && Date.now() - cachedAt < 5 * 60000) { showUpdate(cachedRelease, currentVersion, manual, true); return }
      const response = await fetchNative(updateEndpoint(platform), { headers: { Accept: 'application/json', 'User-Agent': `Qiyin/${bundledVersion} (${platform})` }, signal: controller.signal })
      if (!response.ok) {
        const error = new Error(response.status === 403 || response.status === 429 ? '当前网络的更新服务请求被限制，可切换网络后重试' : `版本服务返回 HTTP ${response.status}`)
        error.rateLimited = response.status === 403 || response.status === 429
        throw error
      }
      const release = await response.json()
      showUpdate(release, currentVersion, manual)
      cachedRelease = release; cachedAt = Date.now(); failedChecks = 0
    } catch (error) {
      if (cachedRelease && availableUpdate(cachedRelease, currentVersion, platform)) showUpdate(cachedRelease, currentVersion, manual, true)
      else {
        $('update-open').textContent = '检查更新 · 点击重试'
        failedChecks++
        const message = updateErrorMessage(error)
        $('update-notice-text').textContent = message + ' 切换网络或 VPN 后可重新检查。'
        $('update-notice').hidden = false
        if (manual) $('update-status').textContent = message
        if (!error?.rateLimited && failedChecks <= 3) {
          retryTimer = setTimeout(() => { if (!document.hidden) void checkUpdate() }, [5000, 15000, 45000][failedChecks - 1])
        }
      }
    } finally { clearTimeout(timeout); checking = false }
  }
  $('update-open').onclick = () => void checkUpdate(true)
  $('update-retry').onclick = () => { failedChecks = 0; void checkUpdate(true) }
  $('update-reconnect').onclick = async () => {
    $('update-reconnect').disabled = true
    try {
      await invoke('android_update', { action: 'reconnect' })
      $('update-status').textContent = '正在断开旧连接，将从已下载的位置继续…'
    } catch (error) { $('update-status').textContent = `重连失败：${typeof error === 'string' ? error : error?.message || '请稍后重试'}` }
    finally { setTimeout(() => { $('update-reconnect').disabled = false }, 1500) }
  }
  $('update-download').onclick = async () => {
    if (!update || downloading) return
    if (platform !== 'Android') {
      const { openUrl } = await import('@tauri-apps/plugin-opener')
      await openUrl(update.url); return
    }
    if (installationReady) {
      try { await invoke('android_update', { action: 'install' }); $('update-status').textContent = '请按系统提示授权安装；授权后将打开安装确认。' }
      catch (error) { $('update-status').textContent = `无法打开安装界面：${typeof error === 'string' ? error : error?.message || '请稍后重试'}` }
      return
    }
    downloading = true
    $('update-download').disabled = true
    $('update-download').textContent = '正在下载…'
    $('update-progress').hidden = false
    $('update-reconnect').hidden = false
    $('update-network').hidden = false
    $('update-progress').removeAttribute('value')
    try {
      await invoke('android_update', { action: 'download', url: update.url, digest: update.digest })
      let previousBytes = null, previousAt = performance.now(), speed = 0
      while (true) {
        const status = await invoke('android_update', { action: 'status' })
        $('update-network').textContent = `系统报告的连接：${status.network || '系统网络'}。切换 VPN 或节点后，可点击重连；若仍很慢，请确认 VPN 已代理栖音。`
        if (status.phase === 'error') throw new Error(status.message)
        if (status.total > 0) $('update-progress').value = status.received / status.total
        const now = performance.now()
        if (previousBytes !== null) {
          const rate = Math.max(0, status.received - previousBytes) / Math.max(.1, (now - previousAt) / 1000)
          speed = .4 * rate + .6 * speed
        }
        previousBytes = status.received; previousAt = now
        const rateLabel = speed >= 1048576 ? `${(speed / 1048576).toFixed(1)} MB/s` : `${Math.round(speed / 1024)} KB/s`
        const size = `${(status.received / 1048576).toFixed(1)} MB`
        $('update-status').textContent = status.total > 0 ? `${status.message || '正在下载'} ${Math.min(100, Math.floor(100 * status.received / status.total))}% · ${size} / ${(status.total / 1048576).toFixed(1)} MB · ${rateLabel}` : `${status.message || '正在下载'} · ${size} · ${rateLabel}`
        if (status.phase === 'ready') {
          installationReady = true
          $('update-progress').value = 1
          $('update-status').textContent = '下载及安全校验完成，正在打开系统安装界面…'
          const result = await invoke('android_update', { action: 'install' })
          $('update-status').textContent = result.phase === 'permission' ? '请允许栖音安装应用。授权返回后会自动打开安装界面。' : '下载校验完成，正在交给系统准备安装确认页面…'
          break
        }
        await new Promise(resolve => setTimeout(resolve, 500))
      }
    } catch (error) { $('update-status').textContent = `下载更新失败：${typeof error === 'string' ? error : error?.message || '请切换网络后重试'}` }
    finally {
      downloading = false
      $('update-download').disabled = false
      $('update-reconnect').hidden = true
      $('update-download').textContent = installationReady ? '继续安装' : '重新下载'
    }
  }
  window.addEventListener('focus', async () => {
    if (!installationReady || platform !== 'Android') return
    try {
      const state = await invoke('android_update', { action: 'status' })
      if (state.phase === 'error') {
        $('update-status').textContent = state.message || '系统安装失败，请重试'
        if (!dialog.open) dialog.showModal()
      }
    } catch { /* The next explicit installation attempt still reports its error. */ }
  })
  const checkWhenActive = () => { if (!document.hidden && Date.now() - lastCheck > (failedChecks ? 10000 : 60000)) void checkUpdate() }
  window.addEventListener('focus', checkWhenActive)
  window.addEventListener('online', checkWhenActive)
  document.addEventListener('visibilitychange', checkWhenActive)
  setTimeout(() => void checkUpdate(), 1800)
}
renderCollection()
renderTransport()
scheduleRecommendations()
void syncLibrary()
