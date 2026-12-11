import test from 'node:test'
import assert from 'node:assert/strict'
import { songHints, chooseLyrics, createLyricsLookup, wordTimedLines, lyricsCacheMatchesDuration } from '../src/lyrics.js'
const track = { title: '【4K Hi-Res无损音质】《晴天》- 周杰伦 -“故事的小黄花”', artist: '音乐上传者' }
const record = { id: 1, trackName: '晴天', artistName: '周杰伦', duration: 270, syncedLyrics: '[00:00]A\n[00:20]B', plainLyrics: 'A\nB' }
test('refreshes cached lyrics when the audio version duration changes', () => {
  assert.equal(lyricsCacheMatchesDuration({ duration: 270 }, 271), true)
  assert.equal(lyricsCacheMatchesDuration({ duration: 270 }, 315), false)
})
test('removes video quality decorations and extracts the song without using uploader as artist', () => {
  const hints = songHints(track)
  assert.ok(hints.titles.includes('晴天'))
  assert.ok(!/4K|Hi-Res|无损|音乐上传者|故事/.test(hints.queries.join(' ')))
  assert.deepEqual(songHints({title:'【4K超高清】千本桜原版MV feat 初音ミク'}).queries,['千本桜 初音ミク'])
  assert.ok(!songHints({title:'《晴天》-周杰伦 -‘故事的小黄花’'}).queries[0].includes('故事'))
})
test('prefers the matching duration, rejects unrelated titles and does not invent timestamps', () => {
  assert.equal(chooseLyrics([{...record,id:2,duration:315},record], track,270).id,1)
  assert.equal(chooseLyrics([{...record,trackName:'其他歌曲'}], track,270),null)
  assert.equal(chooseLyrics([record], track,315).lines.length,0)
  assert.equal(chooseLyrics([record], track,315).plain,'A\nB')
  assert.equal(chooseLyrics([record], {title:'晴天 伴奏 周杰伦'},270).instrumental,true)
  assert.equal(chooseLyrics([record], {title:'晴天 伴奏 周杰伦'},270).lines.length,0)
})
test('reads LRCLIB word timings without treating plain LRC as word synced', () => {
  const lyricsfile = `version: '1.0'\nlines:\n  - text: 你好世界\n    start_ms: 10000\n    end_ms: 14000\n    words:\n      - text: 你好\n        start_ms: 10000\n        end_ms: 12000\n      - text: 世界\n        start_ms: 12000\n        end_ms: 14000\n  - text: 下一句\n    start_ms: 15000\n    end_ms: 18000\n`
  const lines = wordTimedLines({ hasWordSync: true, lyricsfile })
  assert.deepEqual(lines[0].words.map(word => word.at), [10, 12])
  assert.equal(chooseLyrics([{ ...record, hasWordSync: true, lyricsfile }], track, 270).lines[0].end, 14)
  assert.deepEqual(wordTimedLines({ hasWordSync: false, lyricsfile }), [])
})
test('lookup sends cleaned metadata and propagates cancellation and service errors', async () => {
  let called = 0
  const lookup=createLyricsLookup(async (url, options) => {
    called++; assert.equal(new URL(url).hostname,'lrclib.net'); assert.ok(options.headers['Lrclib-Client'])
    return {ok:true,json:async()=>[record]}
  })
  assert.equal((await lookup(track,270,new AbortController().signal)).lines.length,2)
  const controller=new AbortController(); controller.abort()
  await assert.rejects(lookup(track,270,controller.signal),{name:'AbortError'})
  assert.equal(called,1)
  await assert.rejects(createLyricsLookup(async()=>({ok:false,status:503})) (track,270),/暂时不可用/)
})

test('honors rate limiting instead of retrying a throttled service', async () => {
  let calls=0
  const lookup=createLyricsLookup(async()=>{calls++;return {status:429,headers:new Headers({'Retry-After':'120'})}})
  await assert.rejects(lookup(track,270),/繁忙/)
  await assert.rejects(lookup(track,270),/繁忙/)
  assert.equal(calls,1)
})
