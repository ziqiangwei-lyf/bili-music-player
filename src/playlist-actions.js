export function mergePlaylistTracks(existing, incoming, limit) {
  const seen = new Set(existing.map(track => track.bvid))
  const added = []
  for (const track of incoming) {
    if (!seen.has(track.bvid)) { seen.add(track.bvid); added.push(track) }
  }
  if (existing.length + added.length > limit) throw new Error(`添加后将超过 ${limit} 首上限，请先整理目标列表。`)
  return { tracks: [...existing, ...added], added: added.length, skipped: incoming.length - added.length }
}
