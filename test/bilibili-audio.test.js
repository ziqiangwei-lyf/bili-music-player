import test from 'node:test'
import assert from 'node:assert/strict'
import { searchMusic, resolveAudio, fetchAudioBlob, biliHeaders } from '../src/bilibili-audio.js'
const bvid = 'BV1d4411N7zD'
const cdn = 'https://upos-sz-mirror.bilivideo.com/audio.m4s'
const json = data => Response.json({ code: 0, data })
test('Listen1 search uses API with headers and decodes highlighted titles', async () => {
  const result = await searchMusic('晴天', 2, { fetcher: async (url, options) => {
    assert.equal(new URL(url).searchParams.get('page'), '2')
    assert.equal(options.headers.Cookie, 'buvid3=0')
    return json({ numPages: 3, result: [{ bvid, title: '<em>晴天</em> &amp; live', author: 'UP', pic: '//i0.hdslb.com/a.jpg', duration: '3:1' }, {bvid:'invalid',title:'bad'}] })
  } })
  assert.equal(result.tracks[0].title, '晴天 & live')
  assert.equal(result.tracks[0].duration, '3:01')
  assert.equal(result.tracks.length, 1)
  assert.equal(result.pages, 3)
})
test('resolves first video segment, compatible AAC and safe backup only', async () => {
  const urls = await resolveAudio(bvid, { fetcher: async url => url.includes('/view?') ?
    json({ pages: [{ cid: 123 }] }) : json({ dash: { audio: [
      {codecs:'fLaC',bandwidth:100,baseUrl:cdn},
      {codecs:'mp4a.40.2',bandwidth:200,baseUrl:cdn,backupUrl:['https://evil.example/a',cdn+'?backup=1']},
    ] } }) })
  assert.deepEqual(urls, [cdn, cdn+'?backup=1'])
  await assert.rejects(resolveAudio(bvid,{fetcher:async()=>Response.json({code:-10403,message:'会员专享'})}),/会员专享/)
})
test('CDN failure falls back with referer, caps buffers and honours cancellation', async () => {
  let count = 0
  const blob = await fetchAudioBlob([cdn,cdn+'?backup=1'], { fetcher: async (url, options) => {
    assert.equal(options.headers.Referer,biliHeaders.Referer)
    return ++count === 1 ? new Response('',{status:403}) : new Response(new Uint8Array([1,2,3]))
  } })
  assert.equal(blob.size,3)
  await assert.rejects(fetchAudioBlob([cdn],{fetcher:async()=>new Response('too big'),maxBytes:2}),/过大/)
  const controller=new AbortController();controller.abort()
  await assert.rejects(fetchAudioBlob([cdn],{signal:controller.signal,fetcher:async()=>new Response('x')}),/取消/)
})
