import assert from 'node:assert/strict'
import { searchMusic, resolveAudio, fetchAudioBlob } from '../src/bilibili-audio.js'
const signal = AbortSignal.timeout(45000)
const { tracks } = await searchMusic(process.argv[2] || '周杰伦 晴天', 1, { signal })
for (const track of tracks.slice(0, 2)) {
  const urls = await resolveAudio(track.bvid, { signal })
  const blob = await fetchAudioBlob(urls, { signal })
  assert.ok(blob.size > 1024)
  console.log('PASS audio fetch:', track.bvid, blob.size, 'bytes')
}
assert.ok(tracks.length > 1)
console.log('Network smoke only; media decoding, playback controls and queue require browser/device checks.')
