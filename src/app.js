import { isTauri } from '@tauri-apps/api/core'
import { videoPage } from './bilibili.js'
import { searchMusic, resolveAudio, fetchAudioBlob } from './bilibili-audio.js'
import { lyricIndex, nextTrack, parseLyrics } from './playback.js'
import './style.css'

const $ = id => document.getElementById(id)
const audio = new Audio()
let audioUrl = null, audioRequest = null
const biliFetch = (url, options) => native ? fetchNative(url, options) :
  fetch('/__bili-api?url=' + encodeURIComponent(url), { signal: options?.signal })
const native = isTauri()
const fetchNative = async (...args) => (await import('@tauri-apps/plugin-http')).fetch(...args)
const storageKey = 'bili-music-library-v1'
const blankLibrary = () => ({ favorites: [], playlists: [], history: [] })
function readStorage(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback } catch { return fallback }
}
let { library, revision, dirty } = readStorage(storageKey, { library: blankLibrary(), revision: 0, dirty: false })
function persist() { localStorage.setItem(storageKey, JSON.stringify({ library, revision, dirty })) }
let lyricsByVideo = readStorage('bili-music-lyrics', {})
let tab = 'discover'
let selectedPlaylist = null
let targetTrack = null
let results = []
let page = 0, pages = 0, query = '', request = null
let queue = [], index = -1, previousTracks = [], generation = 0
let media = null, endHandled = false, activeLyric = -1, seeking = false
const modes = ['order', 'shuffle', 'loop', 'single']
const modeLabel = { order: '顺序', shuffle: '随机', loop: '列表循环', single: '单曲循环' }
let mode = modes.includes(localStorage.getItem('bili-music-mode')) ? localStorage.getItem('bili-music-mode') : 'order'
let chosenVolume = Number(localStorage.getItem('bili-music-volume') ?? 1)
const current = () => queue[index]
const icons = {
  play: '<path d="m8 5 12 7-12 7z" fill="currentColor"/>',
  pause: '<path d="M9 5v14m6-14v14" stroke-width="3"/>',
  previous: '<path d="M5 5v14m14-14L8 12l11 7z"/>',
  next: '<path d="M19 5v14M5 5l11 7-11 7z"/>',
  heart: '<path d="M20.8 5.8c-2-2-5.1-1.8-7 .2L12 7.7 10.2 6C8.3 4 5.2 3.8 3.2 5.8c-2.1 2-1.9 5.2.1 7.2l8.7 8 8.7-8c2-2 2.2-5.2.1-7.2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  remove: '<path d="M5 12h14"/>',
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
const tabs = { discover: '搜索结果', favorites: '我的收藏', playlists: '我的歌单', history: '最近播放' }
function chooseTab(key) {
  tab = key
  for (const nav of document.querySelectorAll('[data-tab]')) {
    if (nav.dataset.tab === key) nav.setAttribute('aria-current', 'page')
    else nav.removeAttribute('aria-current')
  }
  renderCollection()
}
function visibleTracks() {
  if (tab === 'discover') return results
  if (tab === 'favorites' || tab === 'history') return library[tab]
  return library.playlists.find(list => list.id === selectedPlaylist)?.tracks ?? []
}
function renderCollection() {
  $('discovery').hidden = tab !== 'discover'
  $('collection-title').textContent = tabs[tab]
  $('playlist-new').hidden = tab !== 'playlists'
  $('more').hidden = tab !== 'discover' || page >= pages
  $('more').disabled = !!request
  const playlists = $('playlist-list')
  playlists.replaceChildren()
  playlists.hidden = tab !== 'playlists'
  if (tab === 'playlists') {
    for (const playlist of library.playlists) {
      const entry = node('li')
      const control = button(`${playlist.name} · ${playlist.tracks.length} 首`, () => {
        selectedPlaylist = playlist.id
        renderCollection()
      })
      control.className = 'playlist'
      control.setAttribute('aria-pressed', String(playlist.id === selectedPlaylist))
      entry.append(control)
      playlists.append(entry)
    }
  }
  const tracks = visibleTracks()
  if (tab !== 'discover') $('collection-status').textContent = tracks.length ? `${tracks.length} 首` :
    tab === 'playlists' ? '选择歌单查看曲目，或新建一个歌单。' : '这里还没有曲目。'
  $('tracks').replaceChildren(...tracks.map((track, position) => {
    const item = node('li', 'track')
    const art = track.cover ? node('img') : node('span', 'art-placeholder')
    if (track.cover) {
      art.alt = ''; art.loading = 'lazy'; art.src = track.cover
      art.onerror = () => art.replaceWith(node('span', 'art-placeholder'))
    }
    const name = button(`播放：${track.title}`, () => {
      queue = [...tracks]
      index = -1
      previousTracks = []
      startTrack(position)
    })
    name.className = 'track-title'
    name.setAttribute('aria-label', `播放 ${track.title}`)
    name.replaceChildren(node('strong', '', track.title), node('small', '', track.artist))
    const liked = library.favorites.some(item => item.bvid === track.bvid)
    const favorite = button(liked ? '取消收藏' : '收藏', () => {
      library.favorites = liked ? library.favorites.filter(item => item.bvid !== track.bvid) :
        [track, ...library.favorites].slice(0, 300)
      changedLibrary()
    }, 'heart')
    favorite.setAttribute('aria-pressed', String(liked))
    const listAction = tab !== 'playlists' ? button('加入歌单', () => playlistDialog(track), 'plus') :
      button('从歌单移除', () => {
        const list = library.playlists.find(list => list.id === selectedPlaylist)
        list.tracks = list.tracks.filter(item => item.bvid !== track.bvid)
        changedLibrary()
      }, 'remove')
    item.append(art, name, node('small', 'track-duration', track.duration), favorite, listAction)
    return item
  }))
}

async function runSearch(value, nextPage = 1) {
  request?.abort()
  const controller = new AbortController()
  request = controller
  query = value.trim()
  if (nextPage === 1) { results = []; page = 0; pages = 0 }
  chooseTab('discover')
  $('keyword').value = query
  $('collection-status').textContent = '正在搜索 B 站…'
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const found = await searchMusic(query, nextPage, { fetcher: biliFetch, signal: controller.signal })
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
  if (kind === 'play') audio.play().catch(() => { $('player-status').textContent = '请再次点击播放，或在 B 站打开原视频。' })
  if (kind === 'pause') audio.pause()
  if (kind === 'seek' && Number.isFinite(value) && Number.isFinite(audio.duration)) audio.currentTime = Math.max(0, Math.min(value, audio.duration))
  if (kind === 'volume') audio.volume = Math.max(0, Math.min(value, 1))
}
function formatTime(seconds) {
  const secs = Math.floor(seconds || 0)
  return `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, '0')}`
}
function renderTransport() {
  const active = current()
  const ready = !!media?.ready
  $('current-title').textContent = active?.title ?? '声轨'
  $('current-artist').textContent = active?.artist ?? '选一首歌开始播放'
  $('previous').disabled = !active
  $('next').disabled = !active
  $('play').disabled = !ready
  const playing = ready && !media.paused && !media.ended
  $('play').innerHTML = icon(playing ? 'pause' : 'play')
  $('play').setAttribute('aria-label', playing ? '暂停' : '播放')
  $('mode').textContent = modeLabel[mode]
  $('mode').setAttribute('aria-label', `播放模式：${modeLabel[mode]}`)
  $('seek').disabled = !ready || !media.duration
  $('volume').disabled = !ready
  if (!seeking) {
    $('seek').max = media?.duration || 1
    $('seek').value = media?.currentTime || 0
    $('elapsed').textContent = formatTime(media?.currentTime)
  }
  $('duration').textContent = formatTime(media?.duration)
}
function renderLyrics() {
  const lines = lyricsByVideo[current()?.bvid] || []
  activeLyric = -1
  $('lyrics').replaceChildren(...(lines.length ? lines.map(line => node('p', 'lyric-line', line.text)) :
    [node('p', 'muted', '暂无歌词')]))
  $('lyrics').scrollTop = 0
}
function updateLyrics(seconds) {
  const lines = lyricsByVideo[current()?.bvid] || []
  const next = lyricIndex(lines, seconds)
  if (next === activeLyric) return
  $('lyrics').children[activeLyric]?.classList.remove('active')
  const line = $('lyrics').children[next]
  if (line) {
    line.classList.add('active')
    $('lyrics').scrollTop = line.offsetTop - $('lyrics').offsetTop - $('lyrics').clientHeight / 3
  }
  activeLyric = next
}
async function startTrack(nextIndex, remember = true) {
  if (!queue[nextIndex]) return
  if (remember && index !== nextIndex && queue[index]) previousTracks.push(index)
  index = nextIndex
  generation++
  media = null
  endHandled = false
  const track = current()
  const initialGeneration = generation
  $('now-playing').classList.add('has-track')
  audioRequest?.abort()
  const controller = new AbortController()
  audioRequest = controller
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  if (audioUrl) { URL.revokeObjectURL(audioUrl); audioUrl = null }
  $('player-empty').hidden = false
  $('player-empty').textContent = '正在准备音频…'
  $('source-link').href = videoPage(track.bvid)
  $('source-link').hidden = false
  $('lyric-pick').disabled = false
  $('player-status').textContent = '正在获取 B 站音轨…'
  renderTransport()
  renderLyrics()
  const timeout = setTimeout(() => controller.abort(), 45000)
  try {
    const options = { fetcher: biliFetch, signal: controller.signal }
    const urls = await resolveAudio(track.bvid, options)
    if (generation !== initialGeneration || controller.signal.aborted) return
    $('player-status').textContent = '正在缓冲音频…'
    const blob = await fetchAudioBlob(urls, options)
    if (generation !== initialGeneration || controller.signal.aborted) return
    audioUrl = URL.createObjectURL(blob)
    audio.src = audioUrl
    audio.volume = chosenVolume
    $('player-empty').textContent = track.title
    await audio.play().catch(() => { $('player-status').textContent = '音频已准备好，请点击下方播放。' })
  } catch (error) {
    if (generation !== initialGeneration) return
    $('player-status').textContent = controller.signal.aborted ? '加载超时，请重新点选歌曲重试。' : `播放失败：${error.message}`
    $('player-empty').textContent = '暂时无法播放，请重试或打开原视频'
  } finally { clearTimeout(timeout) }
}

function advance(naturalEnd) {
  const next = nextTrack(queue, index, mode, naturalEnd)
  if (next >= 0) startTrack(next)
  else $('player-status').textContent = '队列已播完。'
}
for (const event of ['loadedmetadata', 'canplay', 'playing', 'pause', 'timeupdate', 'ended', 'volumechange', 'error']) {
  audio.addEventListener(event, () => {
    const firstPlay = (media?.paused ?? true) && !audio.paused && !audio.ended
    media = { ready: audio.readyState >= 1, currentTime: audio.currentTime,
      duration: Number.isFinite(audio.duration) ? audio.duration : null,
      paused: audio.paused, ended: audio.ended }
    if (audio.error) $('player-status').textContent = '音频解码失败，请重试或在 B 站打开原视频。'
    else if (event === 'playing') $('player-status').textContent = ''
    if (firstPlay && current()) {
      const track = current()
      if (library.history[0]?.bvid !== track.bvid) {
        library.history = [track, ...library.history.filter(item => item.bvid !== track.bvid)].slice(0, 100)
        changedLibrary(false)
      }
    }
    renderTransport()
    updateLyrics(media.currentTime)
    if (media.ended && !endHandled) { endHandled = true; advance(true) }
  })
}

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
  $('playlist-name').value = ''
  $('playlist-note').textContent = ''
  $('playlist-dialog').showModal()
}
function changedLibrary(render = true) {
  dirty = true
  changeNumber++
  persist()
  if (render || tab === 'history') renderCollection()
  queueSync()
}

$('search-form').onsubmit = event => { event.preventDefault(); void runSearch($('keyword').value) }
$('suggestions').onclick = event => { if (event.target.dataset.query) void runSearch(event.target.dataset.query) }
$('more').onclick = () => runSearch(query, page + 1)
for (const tabButton of document.querySelectorAll('[data-tab]')) tabButton.onclick = () => chooseTab(tabButton.dataset.tab)
$('playlist-new').onclick = () => playlistDialog()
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
$('previous').onclick = () => startTrack(previousTracks.pop() ?? Math.max(0, index - 1), false)
$('next').onclick = () => advance(false)
$('play').onclick = () => {
  if (media?.ended) { command('seek', 0); endHandled = false }
  command(media?.paused ? 'play' : 'pause')
}
$('mode').onclick = () => {
  mode = modes[(modes.indexOf(mode) + 1) % modes.length]
  localStorage.setItem('bili-music-mode', mode)
  renderTransport()
}
$('seek').oninput = () => { seeking = true; $('elapsed').textContent = formatTime(Number($('seek').value)) }
$('seek').onchange = () => { seeking = false; command('seek', Number($('seek').value)) }
$('volume').value = chosenVolume
$('volume').oninput = () => {
  chosenVolume = Number($('volume').value)
  localStorage.setItem('bili-music-volume', String(chosenVolume))
  command('volume', chosenVolume)
}
$('now-jump').onclick = () => {
  if (current()) $('now-playing').scrollIntoView({ block: 'start' })
  else { chooseTab('discover'); $('keyword').focus() }
}
$('queue-open').onclick = () => {
  $('queue-list').replaceChildren(...queue.map((track, position) => {
    const entry = node('li')
    const play = button(track.title, () => { $('queue-dialog').close(); startTrack(position) })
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
$('lyric-pick').onclick = () => $('lyric-input').click()
$('lyric-input').onchange = async () => {
  const selected = $('lyric-input')
  const file = selected.files[0]
  const bvid = current()?.bvid
  selected.value = ''
  if (!file || !bvid) return
  if (file.size > 64_000) { $('player-status').textContent = '歌词文件太大，最多 64 KB。'; return }
  try {
    const lines = parseLyrics(await file.text())
    if (!lines.length || lines.length > 500) { $('player-status').textContent = '歌词需要 1–500 条有效的 LRC 时间标签。'; return }
    const updated = { ...lyricsByVideo, [bvid]: lines }
    localStorage.setItem('bili-music-lyrics', JSON.stringify(updated))
    lyricsByVideo = updated
    if (current()?.bvid === bvid) { renderLyrics(); updateLyrics(media?.currentTime || 0) }
  } catch { $('player-status').textContent = '无法读取或保存歌词文件。' }
}

const syncUrl = 'https://bili-music-sync.plaud-academy.workers.dev/api/library'
let key = localStorage.getItem('bili-music-sync-key') || ''
let syncing = false
let syncTimer
let changeNumber = 0
let conflict = null
function setConflict(snapshot) {
  conflict = snapshot
  $('sync-conflict').hidden = !snapshot
  if (snapshot && !$('sync-dialog').open) $('sync-dialog').showModal()
}
function setSyncStatus(message) {
  $('sync-status').textContent = message
  $('sync-open').textContent = conflict ? '处理同步冲突' : '双端同步'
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
}
async function syncLibrary() {
  if (!key || syncing || conflict) return
  syncing = true
  const activeKey = key
  const doFetch = native ? fetchNative : fetch
  const method = dirty ? 'PUT' : 'GET'
  const changesAtStart = changeNumber
  setSyncStatus('正在同步…')
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 12000)
  try {
    const headers = { Authorization: `Bearer ${activeKey}` }
    const options = { method, headers, signal: controller.signal }
    if (method === 'PUT') {
      headers['Content-Type'] = 'application/json'
      options.body = JSON.stringify({ revision, library })
    }
    const response = await doFetch(syncUrl, options)
    if (key !== activeKey) return
    if (response.status === 401) throw new Error('同步密钥不正确。')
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
    setSyncStatus('同步成功。')
  } catch (error) {
    if (key === activeKey) setSyncStatus(error.message || '同步失败，请检查网络。')
  } finally {
    clearTimeout(timeout)
    syncing = false
    if (key && key !== activeKey) queueSync()
  }
}
$('sync-open').onclick = () => {
  $('sync-key').value = key
  $('sync-dialog').showModal()
}
$('sync-form').onsubmit = event => {
  event.preventDefault()
  const nextKey = $('sync-key').value.trim()
  if (!/^[a-f0-9]{64}$/i.test(nextKey)) { setSyncStatus('请输入 64 位十六进制同步密钥。'); return }
  if (key !== nextKey) {
    key = nextKey
    revision = 0
    dirty = Object.values(library).some(items => items.length > 0)
    persist()
    localStorage.setItem('bili-music-sync-key', key)
    setConflict(null)
  }
  void syncLibrary()
}
$('sync-disconnect').onclick = () => {
  key = ''
  localStorage.removeItem('bili-music-sync-key')
  $('sync-key').value = ''
  setConflict(null)
  setSyncStatus('已断开同步。本机曲库已保留。')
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
setInterval(() => { if (!document.hidden) void syncLibrary() }, 30000)
renderCollection()
renderTransport()
void syncLibrary()
