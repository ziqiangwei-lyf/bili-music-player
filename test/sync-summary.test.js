import test from 'node:test'
import assert from 'node:assert/strict'
import { countLibrarySongs } from '../src/sync-summary.js'
test('sync summary counts unique songs across favorites, playlists and history', () => {
 assert.equal(countLibrarySongs({ favorites:[{bvid:'a'}], history:[{bvid:'a'},{bvid:'b'}], playlists:[{tracks:[{bvid:'b'},{bvid:'c'}]}] }),3)
 assert.equal(countLibrarySongs({}),0)
})
