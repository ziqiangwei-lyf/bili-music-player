import assert from 'node:assert/strict'
import test from 'node:test'
import { lyricIndex, nextTrack, parseLyrics } from '../src/playback.js'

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
