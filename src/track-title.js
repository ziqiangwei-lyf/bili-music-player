// Display only: keep the source title intact for playback, lyrics and imports.
export function songTitle(track, metadata) {
  const original = String(track?.title || '').trim()
  const quoted = original.match(/[《「『]([^》」』\n]{1,100})[》」』]/)
    || original.match(/['“"]([^'”"\n]{2,80})['”"]/)
  if (quoted) return quoted[1].trim()
  const matchedTitle = typeof metadata?.title === 'string' ? metadata.title.trim() : ''
  const fold = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  if (matchedTitle && fold(original).includes(fold(matchedTitle))) return matchedTitle
  const clean = original.replace(/[【\[][^】\]]*[】\]]/g, ' ')
    .replace(/\([^)]*(?:音质|修复|歌词|官方|\bMV\b|\b\d{3,4}p\b)[^)]*\)|（[^）]*(?:音质|修复|歌词|官方)[^）]*）/gi, ' ')
    .replace(/\b(?:hi[ -]?res|\d{3,4}p|\d{2,3}\s*fps|[248]k|official\s*(?:music\s*)?video|music\s*video|MV|lyrics?\s*video)\b|无损音质|高音质|顶级画质|修复版|音质优化|动态歌词|完整版/gi, ' ')
    .replace(/\s+/g, ' ').trim()
  const parts = clean.split(/\s+[-—–]\s+|[|｜]|—{2,}/).map(value => value.trim()).filter(Boolean)
  // Artist/title order is ambiguous without metadata; don't guess away a song name.
  if (parts.length > 1 && track.artist) {
    const withoutArtist = parts.filter(part => part.toLowerCase() !== track.artist.toLowerCase())
    if (withoutArtist.length === 1) return withoutArtist[0]
  }
  return clean || original || '未命名歌曲'
}
