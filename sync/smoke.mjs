import assert from 'node:assert/strict'

const endpoint = 'http://127.0.0.1:8792/api/library'
const key = process.env.SYNC_KEY
assert.match(key ?? '', /^[0-9a-f]{64}$/i, 'Provide the local test SYNC_KEY')
const setupKey = process.env.ACCOUNT_SETUP_KEY
if (setupKey) assert.match(setupKey, /^[0-9a-f]{64}$/i, 'Provide a 64-character ACCOUNT_SETUP_KEY')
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

const accountEndpoint = endpoint.replace('/api/library', '/api/account')
const post = (path, body, token) => fetch(accountEndpoint + path, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
  body: JSON.stringify(body),
})
assert.deepEqual(await (await fetch(accountEndpoint + '/status')).json(), { configured: false })
const credentials = { username: 'music-owner', password: 'abcdef' }
assert.equal((await post('/setup', credentials, 'a'.repeat(64))).status, 401)
assert.equal((await post('/setup', credentials, setupKey || key)).status, 201)
assert.equal((await post('/setup', credentials, key)).status, 409)
assert.deepEqual(await (await fetch(accountEndpoint + '/status')).json(), { configured: true })
assert.equal((await post('/register', { username: 'other-listener', password: '12345' })).status, 400)
const otherRegistration = await post('/register', { username: 'other-listener', password: '654321' })
assert.equal(otherRegistration.status, 201)
const otherToken = (await otherRegistration.json()).token
const otherHeaders = { Authorization: 'Bearer ' + otherToken, 'Content-Type': 'application/json' }
assert.equal((await post('/register', { username: 'OTHER-LISTENER', password: 'abcdef' })).status, 409)
assert.equal((await post('/login', { username: 'OTHER-LISTENER', password: '654321' })).status, 200)
assert.deepEqual(await (await fetch(endpoint, { headers: otherHeaders })).json(), { revision: 0, library: null })
assert.equal((await post('/login', { ...credentials, password: 'incorrect' })).status, 401)
const firstLogin = await post('/login', credentials)
assert.equal(firstLogin.status, 200)
const firstToken = (await firstLogin.json()).token
assert.match(firstToken, /^[a-f0-9]{64}$/)
const secondToken = (await (await post('/login', credentials)).json()).token
assert.notEqual(firstToken, secondToken)
const firstHeaders = { Authorization: 'Bearer ' + firstToken, 'Content-Type': 'application/json' }
const secondHeaders = { Authorization: 'Bearer ' + secondToken, 'Content-Type': 'application/json' }
assert.equal((await fetch(endpoint, { headers: firstHeaders })).status, 200)
assert.equal((await fetch(endpoint, { method: 'PUT', headers: firstHeaders, body: JSON.stringify({ revision: 2, library: content }) })).status, 200)
const secondRead = await (await fetch(endpoint, { headers: secondHeaders })).json()
assert.equal(secondRead.revision, 3)
assert.deepEqual(secondRead.library, content)
assert.equal((await fetch(endpoint, { method: 'PUT', headers: secondHeaders, body: JSON.stringify({ revision: 2, library: content }) })).status, 409)
assert.deepEqual(await (await fetch(endpoint, { headers: otherHeaders })).json(), { revision: 0, library: null })
const otherLibrary = { favorites: [], playlists: [], history: [track] }
assert.equal((await fetch(endpoint, { method: 'PUT', headers: otherHeaders, body: JSON.stringify({ revision: 0, library: otherLibrary }) })).status, 200)
assert.deepEqual(await (await fetch(endpoint + '?account_id=1', { headers: otherHeaders })).json(), { revision: 1, library: otherLibrary })
assert.equal((await (await fetch(endpoint, { headers: firstHeaders })).json()).revision, 3)
assert.equal((await post('/password', { password: 'abcdef' }, otherToken)).status, 200)
assert.equal((await post('/login', { username: 'other-listener', password: '654321' })).status, 401)
assert.equal((await post('/login', { username: 'other-listener', password: 'abcdef' })).status, 200)
assert.equal((await post('/login', credentials)).status, 200, 'another user changing a password does not affect the owner')
assert.equal((await post('/password', { password: 'a-new-long-password-456' }, key)).status, 401)
assert.equal((await post('/password', { password: '12345' }, firstToken)).status, 400)
assert.equal((await post('/password', { password: '123456' }, firstToken)).status, 200)
assert.equal((await post('/login', credentials)).status, 401)
assert.equal((await post('/login', { ...credentials, password: '123456' })).status, 200)
assert.equal((await fetch(endpoint, { headers: firstHeaders })).status, 200)
assert.equal((await post('/logout', {}, firstToken)).status, 200)
assert.equal((await fetch(endpoint, { headers: firstHeaders })).status, 401)
assert.equal((await fetch(endpoint, { headers: secondHeaders })).status, 200)
assert.equal((await get()).status, 200, 'legacy clients keep working during the transition')

console.log('Local sync passed: legacy owner, registration, isolated libraries, two devices, conflicts, passwords and logout.')
