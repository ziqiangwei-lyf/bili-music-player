import test from 'node:test'
import assert from 'node:assert/strict'
import vm from 'node:vm'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
const root = new URL('../public/vendor/listen1/', import.meta.url)
test('vendored provider, queue and streaming engine match pinned upstream bytes', () => {
  const lock = JSON.parse(readFileSync(new URL('UPSTREAM.json', root)))
  for (const [file, digest] of Object.entries(lock.sha256)) {
    assert.equal(createHash('sha256').update(readFileSync(new URL(file, root))).digest('hex'), digest, file)
  }
})
test('runs original Bilibili search and bootstrap methods', async () => {
  const calls = []
  const sandbox = { URL, DOMParser: class { parseFromString(text) { return {body:{textContent:text.replace(/<[^>]*>/g,'')}} } },
    getParameterByName:(key,url)=>new URL(url).searchParams.get(key), cookieSet:(_,next)=>next(),
    axios:{get: async url => {
      calls.push(url)
      if (url.includes('/search/type')) return {data:{data:{numResults:42,result:[{bvid:'BV1d4411N7zD',title:'<em>Test</em>',author:'UP',pic:'//i0.hdslb.com/a.jpg'}]}}}
      if (url.includes('/view?')) return {data:{data:{pages:[{cid:123}]}}}
      return {data:{data:{dash:{audio:[{baseUrl:'https://upos-sz.bilivideo.com/test.m4s'}]}}}}
    }} }
  vm.createContext(sandbox)
  vm.runInContext(readFileSync(new URL('bilibili.js',root),'utf8')+'\nthis.provider=bilibili;',sandbox)
  const found = await new Promise(done=>sandbox.provider.search('https://local/?keywords=test&curpage=2').success(done))
  assert.equal(found.result[0].title,'Test')
  const sound = await new Promise((done,fail)=>sandbox.provider.bootstrap_track(found.result[0],done,fail))
  assert.equal(sound.url,'https://upos-sz.bilivideo.com/test.m4s')
  assert.match(calls[0],/page=2/)
  assert.match(calls[2],/cid=123/)
})
