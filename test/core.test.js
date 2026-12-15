import assert from 'node:assert/strict'
import test from 'node:test'
import { supportedAudioUrl, lyricFill, lyricIndex, nextTrack, parseLyrics, seekWithoutRestart, hasWordTimings, audioTime } from '../src/playback.js'

test('advances on end, stops at queue end, loops or shuffles without repeating the current track', () => {
  const queue = ['a', 'b', 'c']
  assert.equal(nextTrack(queue, 0, 'order', true), 1)
  assert.equal(nextTrack(queue, 2, 'order', true), -1)
  assert.equal(nextTrack(queue, 2, 'loop', true), 0)
  assert.equal(nextTrack(queue, 1, 'single', true), 1)
  assert.equal(nextTrack(queue, 1, 'shuffle', true, () => 0.99), 2)
})

test('parses multiple lyric time tags, ordering and offset', () => {
  const lines = parseLyrics('[offset:-250]\n[00:02.00][00:04.50]First\n[00:03:20]Second')
  assert.deepEqual(lines.map(line => line.text), ['First','Second','First'])
  assert.equal(lines[0].at, 1.75)
  assert.equal(lyricIndex(lines, 3), 1)
  assert.equal(lyricIndex(lines, 1), -1)
})

test('seeks a playing HTML5 stream without restarting Howler, with fallback when paused', () => {
  const element = { currentTime: 10 }
  let updates = 0, fallback = 0
  const player = { currentHowl: { _webAudio: false, _sounds: [{ _node: element }], playing: () => true },
    sendFrameUpdate: () => { updates++ }, seekTime: () => { fallback++ } }
  seekWithoutRestart(player, 42)
  assert.equal(element.currentTime, 42)
  assert.equal(updates, 1)
  assert.equal(fallback, 0)
  player.currentHowl.playing = () => false
  seekWithoutRestart(player, 53)
  assert.equal(fallback, 1)
  player.currentHowl.playing = () => true
  player.currentHowl._sounds[0]._node = { set currentTime(_) { throw new Error('not seekable') } }
  seekWithoutRestart(player, 64)
  assert.equal(fallback, 2)
})

test('fills lyrics from real word times and estimates a progressive sweep for line-only lyrics', () => {
  const timed = { at: 10, text: '你好世界', end: 14, words: [
    { text: '你好', at: 10, end: 12 }, { text: '世界', at: 12, end: 14 },
  ] }
  assert.equal(lyricFill(timed, 11, 15, 20), 25)
  assert.equal(lyricFill(timed, 13, 15, 20), 75)
  assert.equal(lyricFill(timed, 14, 15, 20), 100)
  assert.equal(lyricFill({ at: 10, text: '你好世界' }, 12, 14, 20), 50)
  assert.equal(lyricFill({ at: 10, text: '你好世界' }, 8, 14, 20), 0)
  assert.equal(hasWordTimings(timed), true)
  assert.equal(hasWordTimings({ at: 10, text: '你好', words: [{ text: '你好', at: 10 }] }), false)
  assert.equal(hasWordTimings({ at: 10, text: '你好', words: [{ text: '你', at: 10 }, { text: '好', at: 10 }] }), false)
  assert.equal(lyricFill({ at: 10, text: '你好', words: [{ text: '你', at: 10 }, { text: '好', at: 15 }] }, 11), 50)
  assert.equal(lyricFill({ at: 10, text: '你好', words: [{ text: '你', at: 10 }, { text: '好', at: 15 }] }, 15), 100)
})

test('lyrics use the audio element clock, including jumps and pauses, without guessing from wall time', () => {
  const player = { currentHowl: { _sounds: [{ _node: { currentTime: 12.345 } }], seek: () => 12 } }
  assert.equal(audioTime(player), 12.345)
  player.currentHowl._sounds[0]._node.currentTime = 99.25
  assert.equal(audioTime(player), 99.25)
  assert.equal(audioTime({ currentHowl: { seek: () => 42.8 } }), 42.8)
  assert.equal(audioTime({}), 0)
})

test('selects a supported backup CDN for the exact same Bilibili audio', () => {
  assert.equal(supportedAudioUrl({ baseUrl: 'https://edge.mountaintoys.cn/a.m4s', backupUrl: ['https://upos-sz.bilivideo.com/a.m4s?token=123'] }), 'https://upos-sz.bilivideo.com/a.m4s?token=123')
  assert.equal(supportedAudioUrl({ base_url: 'http://upos-sz.bilivideo.com/a' }), 'https://upos-sz.bilivideo.com/a')
  assert.equal(supportedAudioUrl({ baseUrl: 'https://bilivideo.com.evil.test/a', backupUrl: ['https://user:password@upos-sz.bilivideo.com/a'] }), null)
})
