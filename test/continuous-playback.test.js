import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { installContinuousPlayback } from '../src/continuous-playback.js'

function fixture(mode = 0) {
  const events = new EventTarget(), doc = new EventTarget(), node = new EventTarget(), calls = []
  doc.hidden = false
  node.ended = true
  const player = { loop_mode: mode, currentHowl: { _sounds: [{ _node: node }] },
    play: () => { calls.push('repeat'); node.ended = false },
    skip: direction => { calls.push(direction); node.ended = false } }
  return { events, doc, node, calls, player }
}
test('recovers a lost engine end callback in all three playback modes', async () => {
  for (const [mode, action] of [[0, 'next'], [1, 'repeat'], [2, 'random']]) {
    const f = fixture(mode)
    const dispose = installContinuousPlayback(f.player, f.events, f.doc)
    await wait(15)
    assert.deepEqual(f.calls, [action])
    dispose()
  }
})
test('does not advance twice after the engine already changed tracks', async () => {
  const f = fixture()
  const dispose = installContinuousPlayback(f.player, f.events, f.doc)
  f.player.currentHowl = { _sounds: [{ _node: new EventTarget() }] }
  f.events.dispatchEvent(new Event('listen1-player'))
  await wait(15)
  assert.deepEqual(f.calls, [])
  dispose()
})
test('resumes an ended track after returning to foreground without an end event', async () => {
  const f = fixture()
  f.node.ended = false
  const dispose = installContinuousPlayback(f.player, f.events, f.doc)
  f.node.ended = true
  f.doc.dispatchEvent(new Event('visibilitychange'))
  await wait(15)
  assert.deepEqual(f.calls, ['next'])
  dispose()
})
test('does not advance a paused song that has not ended', async () => {
  const f = fixture()
  f.node.ended = false
  const dispose = installContinuousPlayback(f.player, f.events, f.doc)
  f.node.dispatchEvent(new Event('timeupdate'))
  await wait(15)
  assert.deepEqual(f.calls, [])
  dispose()
})
test('replaying an unloaded track discards its expired media URL before resolving audio', () => {
  const f = fixture()
  f.node.ended = false
  const old = { state: () => 'unloaded', _sounds: [{ _node: f.node }] }
  f.player.currentHowl = old
  f.player.currentAudio = { id: 'song-1', howl: old }
  f.player._media_uri_list = { 'song-1': 'expired', 'song-2': 'other' }
  const dispose = installContinuousPlayback(f.player, f.events, f.doc)
  const event = new Event('listen1-player')
  event.detail = { type: 'BG_PLAYER:LOAD' }
  f.events.dispatchEvent(event)
  assert.equal(f.player.currentAudio.howl, null)
  assert.equal(f.player._media_uri_list['song-1'], undefined)
  assert.equal(f.player._media_uri_list['song-2'], 'other')
  dispose()
})
