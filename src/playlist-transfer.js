const maxSongs = 3000
const maxFileBytes = 2 * 1024 * 1024
const videoId = /^BV[A-Za-z0-9]{10}$/
const titleFields = ['song_name', 'title', '歌曲名', '歌曲标题', '歌名']
const artistFields = ['artist_names', 'artist', '歌手', '歌手名', '艺人']

const text = value => String(value ?? '').trim()
const first = (row, keys) => text(keys.map(key => row?.[key]).find(value => text(value)))
const safeName = value => (text(value) || '导入的歌单').slice(0, 80)

function csvRows(input) {
  const rows = [], row = []
  let field = '', quoted = false
  for (let i = 0; i < input.length; i++) {
    const char = input[i]
    if (quoted) {
      if (char === '"' && input[i + 1] === '"') { field += '"'; i++ }
      else if (char === '"') quoted = false
      else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && input[i + 1] === '\n') i++
      row.push(field); field = ''
      if (row.some(value => value.trim())) rows.push(row.splice(0))
      else row.length = 0
    } else field += char
  }
  if (quoted) throw new Error('CSV 引号没有闭合。')
  row.push(field)
  if (row.some(value => value.trim())) rows.push(row)
  return rows
}

function nativeTrack(row) {
  if (!videoId.test(row?.bvid || '') || !text(row.title)) return null
  return { bvid: row.bvid, title: text(row.title).slice(0, 350),
    artist: text(row.artist).slice(0, 160), duration: text(row.duration).slice(0, 32),
    cover: text(row.cover).replace(/^http:\/\//i, 'https://').slice(0, 1000) }
}

export function parsePlaylistFile(source, filename = '') {
  if (new TextEncoder().encode(source).length > maxFileBytes) throw new Error('文件超过 2 MiB，请拆分后导入。')
  const input = source.replace(/^\uFEFF/, '').trim()
  if (!input) throw new Error('文件里没有歌曲。')
  const extension = filename.toLowerCase().split('.').pop()
  let name = safeName(filename.replace(/\.(master|import|plain)\.(csv|json|txt)$/i, '').replace(/\.(csv|json|txt)$/i, ''))
  let rows, native = false
  if (extension === 'json' || input.startsWith('{') || input.startsWith('[')) {
    let data
    try { data = JSON.parse(input) } catch { throw new Error('JSON 文件格式不正确。') }
    rows = Array.isArray(data) ? data : data?.tracks || data?.playlist?.tracks
    if (!Array.isArray(rows)) throw new Error('JSON 中没有可读取的歌曲列表。')
    name = safeName(data?.playlist?.name || data?.name || name)
    native = data?.format === 'shenggui-playlist-v1'
  } else if (extension === 'csv' || /^(index|song_name|title|歌曲名|歌曲标题|歌名),/i.test(input)) {
    const csv = csvRows(input)
    const headers = (csv.shift() || []).map(cell => cell.trim().replace(/^\uFEFF/, ''))
    if (!headers.some(header => titleFields.includes(header))) throw new Error('CSV 缺少歌名列。')
    rows = csv.map(values => Object.fromEntries(headers.map((header, i) => [header, values[i] || ''])))
    name = safeName(first(rows[0], ['playlist_name', '歌单名']) || name)
  } else {
    rows = input.split(/\r?\n/).map(line => {
      const separator = line.lastIndexOf(' - ')
      return { title: separator < 0 ? line.trim() : line.slice(0, separator).trim(),
        artist: separator < 0 ? '' : line.slice(separator + 3).trim() }
    })
  }
  if (rows.length > maxSongs) throw new Error(`单次最多导入 ${maxSongs} 首歌曲。`)
  const songs = [], skipped = []
  for (const [index, row] of rows.entries()) {
    if (native) {
      const track = nativeTrack(row)
      if (track) songs.push({ title: track.title, artist: track.artist, track })
      else skipped.push(index + 1)
      continue
    }
    const title = first(row, titleFields), artist = first(row, artistFields)
    if (title && row?.status !== 'missing_detail') songs.push({ title: title.slice(0, 200), artist: artist.slice(0, 160) })
    else skipped.push(index + 1)
  }
  if (!songs.length) throw new Error('没有找到可导入的歌名。')
  return { name, songs, skipped, native }
}

export function matchBilibiliSong(song, candidates) {
  const fold = value => text(value).normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  const title = fold(song.title), artist = fold(song.artist)
  if (title.length < 2) return null
  let best = null, score = 0
  for (const candidate of candidates) {
    const candidateTitle = fold(candidate.title), uploader = fold(candidate.artist)
    if (!videoId.test(candidate.bvid || '') || !candidateTitle.includes(title)) continue
    if (/教程|教学|解说|测评|reaction|采访|盘点/i.test(candidate.title)) continue
    const artistFound = artist && (candidateTitle.includes(artist) || uploader.includes(artist))
    const versionScore = /原版|官方|mv|音质|hires|无损|音乐|audio/i.test(candidate.title) ? 1 : 0
    const next = (candidateTitle === title ? 3 : 2) + (artistFound ? 4 : 0) + versionScore
    if (next > score) { best = candidate; score = next }
  }
  // A song title alone is too easy to confuse with covers or unrelated videos.
  return score >= (artist ? 6 : 3) ? best : null
}

function csvCell(value) {
  const valueText = text(value)
  return /[",\r\n]/.test(valueText) ? `"${valueText.replaceAll('"', '""')}"` : valueText
}
export function exportPlaylistCsv(playlist) {
  const lines = ['index,title,artist,album', ...playlist.tracks.map((track, index) =>
    [index + 1, track.title, track.artist, ''].map(csvCell).join(','))]
  return '\uFEFF' + lines.join('\r\n') + '\r\n'
}
export function exportPlaylistJson(playlist) {
  return JSON.stringify({ format: 'shenggui-playlist-v1', playlist: {
    name: safeName(playlist.name), tracks: playlist.tracks.map(nativeTrack).filter(Boolean) } }, null, 2)
}
