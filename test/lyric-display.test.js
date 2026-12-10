import test from 'node:test'
import assert from 'node:assert/strict'
import { hasJapaneseLyrics, prepareSimplifiedLyrics, displayLyricText } from '../src/lyric-display.js'

test('shows traditional Chinese lyrics in simplified Chinese without changing cached source', async () => {
  const line = { at: 31, text: '這次你卻說帶我走' }
  const entry = { lines: [line], plain: '' }
  assert.equal(hasJapaneseLyrics(entry), false)
  await prepareSimplifiedLyrics()
  assert.equal(displayLyricText(line.text), '这次你却说带我走')
  assert.equal(line.text, '這次你卻說帶我走')
})

test('keeps Japanese lyrics unchanged', async () => {
  const text = '君の聲を聴かせて'
  assert.equal(hasJapaneseLyrics({ lines: [{ text }], plain: '' }), true)
  assert.equal(displayLyricText(text, true), text)
})
