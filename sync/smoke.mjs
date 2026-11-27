import assert from 'node:assert/strict'

const endpoint = 'http://127.0.0.1:8792/api/library'
const key = process.env.SYNC_KEY
assert.match(key ?? '', /^[0-9a-f]{64}$/i, 'Provide the local test SYNC_KEY')
const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
const get = () => fetch(endpoint, { headers })
const put = (revision, library) => fetch(endpoint, {
  method: 'PUT', headers, body: JSON.stringify({ revision, library }),
})

assert.equal((await fetch(endpoint)).status, 401)
assert.equal((await fetch(endpoint, { headers: { Authorization: 'Bearer ' + 'z'.repeat(64) } })).status, 401)
assert.equal((await fetch(endpoint, { headers: { ...headers, Origin: 'https://example.com' } })).status, 403)

const allowedOrigin = 'http://127.0.0.1:5173'
const preflight = await fetch(endpoint, {
  method: 'OPTIONS',
  headers: { Origin: allowedOrigin, 'Access-Control-Request-Method': 'PUT' },
})
assert.equal(preflight.status, 204)
assert.equal(preflight.headers.get('Access-Control-Allow-Origin'), allowedOrigin)
const before = await get()
assert.equal(before.status, 200)
assert.equal(before.headers.get('Cache-Control'), 'no-store')
assert.deepEqual(await before.json(), { revision: 0, library: null }, 'Use a fresh local database')

const track = {
  bvid: 'BV1B7411m7LV',
  title: '演示歌曲',
  artist: '演示作者',
  duration: '09:50',
  cover: 'https://i0.hdslb.com/a.jpg',
}
const content = { favorites: [track], playlists: [{ id: 'test-1', name: '歌单', tracks: [track] }], history: [] }
assert.equal((await put(0, { ...content, favorites: [{ ...track, cover: 'https://example.com/a.jpg' }] })).status, 400)
const candidates = [
  { ...content, favorites: [{ ...track, ignored: 'stripped' }] },
  { ...content, history: [track] },
]
const responses = await Promise.all(candidates.map(candidate => put(0, candidate)))
assert.deepEqual(responses.map(response => response.status).sort(), [200, 409])
const [first, second] = await Promise.all(responses.map(response => response.json()))
assert.deepEqual(first, second)
assert.equal(first.revision, 1)
assert.deepEqual(first.library.favorites, [track])
assert.deepEqual(await (await get()).json(), first)
assert.equal((await put(1, { favorites: [], playlists: [], history: [] })).status, 200)
assert.deepEqual(await (await get()).json(), {
  revision: 2,
  library: { favorites: [], playlists: [], history: [] },
})

console.log('Local sync passed: auth, CORS, validation, concurrent CAS, read-back and deletion.')
