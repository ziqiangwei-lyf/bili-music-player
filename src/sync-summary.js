function songStates(library) {
  const states = new Map()
  const add = (track, location) => {
    if (!track.bvid) return
    const state = states.get(track.bvid) || []
    state.push(JSON.stringify([location, track.title || '', track.artist || '', track.duration || '', track.cover || '']))
    states.set(track.bvid, state)
  }
  for (const track of library?.favorites || []) add(track, 'favorites')
  for (const track of library?.history || []) add(track, 'history')
  for (const list of library?.playlists || []) for (const track of list.tracks || []) add(track, `playlist:${list.id}`)
  return Object.fromEntries([...states].map(([id, values]) => [id, JSON.stringify([...new Set(values)].sort())]))
}
export function changedSongCount(before, after) {
  const previous = songStates(before), next = songStates(after)
  return [...new Set([...Object.keys(previous), ...Object.keys(next)])].filter(id => previous[id] !== next[id]).length
}
