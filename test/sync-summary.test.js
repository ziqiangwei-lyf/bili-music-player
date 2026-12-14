import test from 'node:test'
import assert from 'node:assert/strict'
import { changedSongCount } from '../src/sync-summary.js'
const a = {bvid:'a',title:'A'}, b = {bvid:'b',title:'B'}
test('unchanged libraries and reordered tracks sync zero songs', () => {
 assert.equal(changedSongCount({favorites:[a,b]}, {favorites:[b,a]}),0)
 assert.equal(changedSongCount({},{}),0)
})
test('count changed songs once across collections, including additions and removals', () => {
 assert.equal(changedSongCount({favorites:[a]}, {favorites:[a,b],history:[b]}),1)
 assert.equal(changedSongCount({favorites:[a,b]}, {favorites:[b]}),1)
 assert.equal(changedSongCount({favorites:[a]}, {favorites:[{...a,title:'changed'}]}),1)
 assert.equal(changedSongCount({favorites:[a]}, {favorites:[a],playlists:[{id:'one',tracks:[a]}]}),1)
})
