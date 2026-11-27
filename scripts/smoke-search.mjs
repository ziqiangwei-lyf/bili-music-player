import assert from 'node:assert/strict'
import { searchVideos, playerPage } from '../src/bilibili.js'

const query = process.argv[2] || 'YOASOBI'
const { tracks, pages } = await searchVideos(query, 1, { signal: AbortSignal.timeout(12000) })
assert.ok(tracks.length > 1, '需要至少两个真实搜索结果来测试队列')
console.log(`搜索「${query}」：本页 ${tracks.length} 个结果，共 ${pages} 页`)
for (const track of tracks.slice(0, 3)) console.log(track.bvid, track.title, playerPage(track.bvid))
