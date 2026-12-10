export function nextTrack(queue, index, mode, naturalEnd, random = Math.random) {
  if (!queue.length) return -1
  if (mode === 'single' && naturalEnd) return index
  if (mode === 'shuffle') {
    if (queue.length === 1) return naturalEnd ? -1 : 0
    const choice = Math.floor(random() * (queue.length - 1))
    return choice >= index ? choice + 1 : choice
  }
  if (index + 1 < queue.length) return index + 1
  return mode === 'loop' || !naturalEnd ? 0 : -1
}

export function seekWithoutRestart(player, seconds) {
  const audio = player.currentHowl
  const element = audio?._sounds?.[0]?._node
  if (audio?.playing() && !audio._webAudio && element && Number.isFinite(seconds)) {
    try {
      // Howler's HTML5 seek pauses and restarts playback, which can audibly interrupt a stream.
      element.currentTime = seconds
      player.sendFrameUpdate()
      return
    } catch { /* Use Howler's seek path if this media element cannot seek directly. */ }
  }
  player.seekTime(seconds)
}

export function parseLyrics(text) {
  const offset = Number(text.match(/\[offset:([+-]?\d+)\]/i)?.[1] ?? 0) / 1000
  const lines = []
  for (const line of text.split(/\r?\n/)) {
    const matches = [...line.matchAll(/\[(\d+):(\d{2}(?:[.:]\d+)?)\]/g)]
    if (!matches.length) continue
    const textStart = matches.at(-1).index + matches.at(-1)[0].length
    const content = line.slice(textStart).trim()
    for (const match of matches) {
      const at = Number(match[1]) * 60 + Number(match[2].replace(':', '.')) + offset
      lines.push({ at: Math.max(0, at), text: content })
    }
  }
  return lines.sort((a, b) => a.at - b.at)
}

export function lyricIndex(lines, seconds) {
  for (let index = lines.length - 1; index >= 0; index--) {
    if (lines[index].at <= seconds) return index
  }
  return -1
}
