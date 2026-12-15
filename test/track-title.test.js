import test from 'node:test'
import assert from 'node:assert/strict'
import { songTitle } from '../src/track-title.js'

test('display names extract songs without changing Bilibili metadata', () => {
  for (const [title, expected] of [
    ['【Hi-Res无损音质】 | 《再次爱上你》- 金润吉 - Love you Baby', '再次爱上你'],
    ['【1080P 60FPS】张靓颖——《画心》', '画心'],
    ['《你瞒我瞒》陈柏宇 MV 1080P 60FPS(音质优化)', '你瞒我瞒'],
    ["IVE 'Looks Can Kill' MV", 'Looks Can Kill'],
    ['【4K】米津玄師「Lemon」官方MV', 'Lemon'],
    ['【无损音质】晴天 MV 1080P', '晴天'],
    ['Anti-Hero', 'Anti-Hero'],
  ]) {
    const track = { title, artist: '视频上传者' }
    assert.equal(songTitle(track), expected)
    assert.equal(track.title, title)
  }
  assert.equal(songTitle({ title: '周杰伦 - 晴天', artist: '周杰伦' }), '晴天')
  assert.equal(songTitle({ title: '晴天 - 周杰伦', artist: '周杰伦' }), '晴天')
  assert.equal(songTitle({ title: '模糊标题' }, { title: '歌词匹配到的歌名' }), '模糊标题')
})

test('lyric matches cannot rename a selected song to another title', () => {
  assert.equal(songTitle({ title: '《爱情讯息》现场版' }, { title: '爱情转移' }), '爱情讯息')
  assert.equal(songTitle({ title: '爱情讯息 - 歌手' }, { title: '晴天' }), '爱情讯息 - 歌手')
})
