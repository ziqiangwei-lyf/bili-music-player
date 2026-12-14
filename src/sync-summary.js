export function countLibrarySongs(library) {
  const tracks = [...(library.favorites || []), ...(library.history || []), ...(library.playlists || []).flatMap(list => list.tracks || [])]
  return new Set(tracks.map(track => track.bvid).filter(Boolean)).size
}
