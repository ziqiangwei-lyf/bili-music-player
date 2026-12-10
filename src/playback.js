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

export function lyricFill(line, seconds, nextAt, duration) {
  if (!line || seconds <= line.at) return 0
  const end = line.end > line.at ? line.end : Math.min(nextAt || duration || line.at + 6, line.at + 8)
  const progress = (at, until) => Math.max(0, Math.min(1, (seconds - at) / Math.max(.01, until - at)))
  const words = line.words?.filter(word => word.at >= line.at && word.text)
  if (words?.length > 1 && words.map(word => word.text).join('') === line.text) {
    const total = [...line.text].length
    let done = 0
    for (let index = 0; index < words.length; index++) {
      const word = words[index], length = [...word.text].length
      if (seconds < word.at) return 100 * done / total
      const until = word.end || words[index + 1]?.at || end
      if (seconds < until) return 100 * (done + length * progress(word.at, until)) / total
      done += length
    }
    return 100
  }
  return 100 * progress(line.words?.[0]?.at ?? line.at, end)
}
