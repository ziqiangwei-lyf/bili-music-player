import test from 'node:test'
import assert from 'node:assert/strict'
import { mergePlaylistTracks } from '../src/playlist-actions.js'
test('bulk additions preserve destination order and skip duplicates', () => {
 const existing=[{bvid:'a'}], incoming=[{bvid:'a'},{bvid:'b'},{bvid:'b'},{bvid:'c'}]
 const result=mergePlaylistTracks(existing,incoming,100)
 assert.deepEqual(result.tracks.map(t=>t.bvid),['a','b','c'])
 assert.equal(result.added,2); assert.equal(result.skipped,2)
 assert.equal(existing.length,1); assert.equal(incoming.length,4)
})
test('reject over-limit bulk operations without mutating either list', () => {
 const existing=[{bvid:'a'}],incoming=[{bvid:'b'},{bvid:'c'}]
 assert.throws(()=>mergePlaylistTracks(existing,incoming,2),/上限/)
 assert.deepEqual(existing,[{bvid:'a'}]); assert.equal(incoming.length,2)
 assert.equal(mergePlaylistTracks(existing,[{bvid:'a'}],1).added,0)
})
