import test from 'node:test'
import assert from 'node:assert/strict'
import { songHints, chooseLyrics, createLyricsLookup, wordTimedLines, lyricsCacheMatchesDuration } from '../src/lyrics.js'
const track = { title: '【4K Hi-Res无损音质】《晴天》- 周杰伦 -“故事的小黄花”', artist: '音乐上传者' }
const record = { id: 1, trackName: '晴天', artistName: '周杰伦', duration: 270, syncedLyrics: '[00:00]A\n[00:20]B', plainLyrics: 'A\nB' }
test('refreshes cached lyrics when the audio version duration changes', () => {
  assert.equal(lyricsCacheMatchesDuration({ duration: 270 }, 271), true)
  assert.equal(lyricsCacheMatchesDuration({ duration: 270 }, 315), false)
  assert.equal(lyricsCacheMatchesDuration({ duration: 270 }, 0), true)
})
test('does not synchronize studio lyrics onto a live or sped-up recording even at matching duration', () => {
  assert.equal(chooseLyrics([record], { ...track, title: '周杰伦《晴天》演唱会现场' }, 270).lines.length, 0)
  assert.equal(chooseLyrics([record], { ...track, title: '周杰伦《晴天》加速版' }, 270).lines.length, 0)
  assert.equal(chooseLyrics([{ ...record, duration: 272 }], track, 270).lines.length, 2)
  assert.equal(chooseLyrics([{ ...record, duration: 280 }], track, 270).lines.length, 0)
})
test('prefers genuinely word-timed lines over records merely marked as word synced', () => {
  const lines = [{ text: '你好', start_ms: 1000, end_ms: 3000, words: [
    { text: '你', start_ms: 1000, end_ms: 1500 }, { text: '好', start_ms: 2000, end_ms: 2500 },
  ] }, { text: '世界', start_ms: 4000, end_ms: 6000, words: [
    { text: '世', start_ms: 4000, end_ms: 4500 }, { text: '界', start_ms: 5000, end_ms: 5500 },
  ] }]
  const coarse = { ...record, id: 10, hasWordSync: true, lyricsfile: JSON.stringify({ lines: lines.map(line => ({ ...line, words: [{ text: line.text, start_ms: line.start_ms }] })) }) }
  const precise = { ...record, id: 20, hasWordSync: true, lyricsfile: JSON.stringify({ lines }) }
  assert.equal(chooseLyrics([coarse, precise], track, 270).id, 20)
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
  assert.equal(chooseLyrics([{...record,syncedLyrics:'[00:01]第一句\n[00:10]第二句\n[99:00]无效尾部标记'}],track,270).lines.length,2)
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
    if (url.startsWith('https://music.163.com/')) return { ok:false,status:503 };
    called++; assert.equal(new URL(url).hostname,'lrclib.net'); assert.ok(options.headers['Lrclib-Client'])
    return {ok:true,json:async()=>[record]}
  })
  assert.equal((await lookup(track,270,new AbortController().signal)).lines.length,2)
  const controller=new AbortController(); controller.abort()
  await assert.rejects(lookup(track,270,controller.signal),{name:'AbortError'})
  assert.equal(called,1)
  await assert.rejects(createLyricsLookup(async()=>({ok:false,status:503})) (track,270),/暂时不可用/)
})

test('falls back to a second lyric source when the first source has no synced timestamps', async () => {
  const calls=[]
  const lookup=createLyricsLookup(async url=>{
    calls.push(url)
    if(url.startsWith('https://lrclib.net/'))return {ok:true,json:async()=>[{...record,syncedLyrics:''}]}
    if(url.includes('/search/'))return {ok:true,json:async()=>({code:200,result:{songs:[{id:123,name:'晴天',duration:270000,artists:[{name:'周杰伦'}],album:{name:'叶惠美'}}]}})}
    return {ok:true,json:async()=>({code:200,lrc:{lyric:'[00:01]第一句\n[00:10]第二句'}})}
  })
  const found=await lookup(track,270)
  assert.equal(found.source,'网易云');assert.equal(found.lines.length,2)
  assert.ok(calls.some(url=>url.includes('/song/lyric/v1?')))
})

test('upgrades line LRC to matching YRC with real word starts and pauses', async () => {
  const lookup = createLyricsLookup(async url => ({ ok: true, json: async () =>
    url.includes('lrclib') ? [record] : url.includes('/search/') ?
      { code: 200, result: { songs: [{ id: 123, name: '晴天', duration: 270000 }] } } :
      { yrc: { lyric: '[1000,3000](1000,200,0)你(3500,500,0)好\n[5000,1500](5000,500,0)世(6000,500,0)界' } } }))
  const found = await lookup(track, 270)
  assert.deepEqual(found.lines[0].words, [{ text: '你', at: 1, end: 1.2 }, { text: '好', at: 3.5, end: 4 }])
})

test('honors rate limiting instead of retrying throttled lyric sources', async () => {
  const calls={primary:0,backup:0}
  const lookup=createLyricsLookup(async url=>{calls[url.includes('lrclib')?'primary':'backup']++;return {status:429,headers:new Headers({'Retry-After':'120'})}})
  await assert.rejects(lookup(track,270),/繁忙/)
  await assert.rejects(lookup(track,270),/繁忙/)
  assert.deepEqual(calls,{primary:1,backup:1})
})
