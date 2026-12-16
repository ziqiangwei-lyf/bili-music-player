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

export function hasWordTimings(line) {
  const words = line?.words
  return Array.isArray(words) && words.length > 1 && words.map(word => word.text).join('') === line.text &&
    words.every((word, i) => Number.isFinite(word.at) && word.at >= line.at && (!i || word.at >= words[i - 1].at)) &&
    words.some(word => word.at > words[0].at)
}

export function audioTime(player) {
  const node = player.currentHowl?._sounds?.[0]?._node
  const value = node?.currentTime ?? player.currentHowl?.seek()
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

export function lyricFill(line, seconds, nextAt, duration) {
  if (!line || seconds <= line.at) return 0
  const progress = (at, until) => Math.max(0, Math.min(1, (seconds - at) / Math.max(.01, until - at)))
  const words = line.words?.filter(word => word.at >= line.at && word.text)
  if (hasWordTimings(line)) {
    const total = [...line.text].length
    let done = 0
    for (let index = 0; index < words.length; index++) {
      const word = words[index], length = [...word.text].length
      if (seconds < word.at) return 100 * done / total
      // Without a word end, highlight at its actual onset instead of smearing into the next pause.
      if (word.end > word.at && seconds < word.end) return 100 * (done + length * progress(word.at, word.end)) / total
      done += length
    }
    return 100
  }
  // For ordinary LRC, show an explicitly estimated sweep bounded by the line.
  const estimate = line.at + Math.max(1, [...line.text].length * .32)
  const until = [line.end, nextAt, duration].find(value => Number.isFinite(value) && value > line.at)
  return 100 * progress(line.at, Math.min(until ?? estimate, Math.max(estimate, line.at + 6)))
}

export function supportedAudioUrls(audio) {
  const urls = []
  for (const value of [audio?.baseUrl, audio?.base_url, ...(audio?.backupUrl || audio?.backup_url || [])]) {
    try {
      const url = new URL(value)
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) continue
      if (!['bilivideo.com', 'bilivideo.cn', 'akamaized.net'].some(host => url.hostname.endsWith('.' + host))) continue
      url.protocol = 'https:'
      if (!urls.includes(url.href)) urls.push(url.href)
    } catch { /* Continue to another CDN address for this same audio track. */ }
  }
  return urls
}
export const supportedAudioUrl = audio => supportedAudioUrls(audio)[0] || null
