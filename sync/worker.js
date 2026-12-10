const encoder = new TextEncoder()
const maxBodyBytes = 1024 * 1024
// Cloudflare Workers Web Crypto rejects PBKDF2 counts above 100,000.
const passwordIterations = 100000
const sessionSeconds = 90 * 24 * 60 * 60
const origins = new Set([
  'http://127.0.0.1:5173',
  'http://127.0.0.1:5200',
  'http://localhost:5200',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'tauri://localhost',
])

function json(value, status, headers) {
  return Response.json(value, { status, headers })
}

function authorized(request, secret) {
  if (!/^[0-9a-f]{64}$/i.test(secret ?? '')) return false
  const expected = encoder.encode('Bearer ' + secret)
  const input = request.headers.get('Authorization') ?? ''
  const lengthMatches = input.length === expected.length
  const candidate = encoder.encode(lengthMatches ? input : '')
  const sameLength = candidate.length === expected.length
  const sameValue = crypto.subtle.timingSafeEqual(sameLength ? candidate : expected, expected)
  return sameLength && sameValue
}

const hex = bytes => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const unhex = value => new Uint8Array(value.match(/../g).map(pair => parseInt(pair, 16)))
async function sha256(value) { return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value)))) }
async function passwordHash(password, salt, iterations) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: unhex(salt), iterations }, key, 256
  ))
}
async function accountRequest(request) {
  if (Number(request.headers.get('Content-Length')) > 4096) return null
  const body = await readBody(request)
  if (body === null || encoder.encode(body).length > 4096) return null
  try { return JSON.parse(body) } catch { return null }
}
function bearer(request) {
  const value = request.headers.get('Authorization') || ''
  return /^Bearer [a-f0-9]{64}$/i.test(value) ? value.slice(7) : null
}
async function sessionAccount(request, db) {
  const token = bearer(request)
  if (!token) return null
  const tokenHash = await sha256(token)
  const row = await db.prepare('SELECT account_id, expires_at FROM account_sessions WHERE token_hash = ?')
    .bind(tokenHash).first()
  if (!row || row.expires_at <= Math.floor(Date.now() / 1000)) return null
  if (row.expires_at < Math.floor(Date.now() / 1000) + 30 * 24 * 60 * 60) {
    await db.prepare('UPDATE account_sessions SET expires_at = ? WHERE token_hash = ?')
      .bind(Math.floor(Date.now() / 1000) + sessionSeconds, tokenHash).run()
  }
  return row.account_id
}
async function createSession(db, accountId, username) {
  const token = hex(crypto.getRandomValues(new Uint8Array(32)))
  const expiresAt = Math.floor(Date.now() / 1000) + sessionSeconds
  await db.prepare('INSERT INTO account_sessions (token_hash, account_id, expires_at) VALUES (?, ?, ?)')
    .bind(await sha256(token), accountId, expiresAt).run()
  return { token, username, expiresAt }
}

const validText = (value, max, allowEmpty = false) =>
  typeof value === 'string' && value.length <= max && (allowEmpty || value.trim().length > 0)

function cleanTrack(track) {
  if (!track || typeof track.bvid !== 'string' || !/^BV[a-zA-Z0-9]{10}$/.test(track.bvid) ||
      !validText(track.title, 350) || !validText(track.artist, 160, true) ||
      !validText(track.duration, 32, true) || !validText(track.cover, 1000, true)) {
    throw new Error('Invalid track metadata')
  }
  if (track.cover) {
    const url = URL.parse(track.cover)
    if (!url || url.protocol !== 'https:' || url.username || url.password || url.port ||
        !/\.(hdslb|biliimg)\.com$/.test(url.hostname)) {
      throw new Error('Invalid cover URL')
    }
  }
  const { bvid, title, artist, duration, cover } = track
  return { bvid, title, artist, duration, cover }
}

function cleanTracks(tracks, limit) {
  if (!Array.isArray(tracks) || tracks.length > limit) throw new Error('Track limit exceeded')
  return tracks.map(cleanTrack)
}

function cleanLibrary(library) {
  if (!library || !Array.isArray(library.playlists) || library.playlists.length > 30) {
    throw new Error('Playlist limit exceeded')
  }
  const ids = new Set()
  const playlists = library.playlists.map(playlist => {
    if (!playlist || typeof playlist.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(playlist.id) ||
        !validText(playlist.name, 80) || ids.has(playlist.id)) throw new Error('Invalid playlist')
    ids.add(playlist.id)
    return { id: playlist.id, name: playlist.name, tracks: cleanTracks(playlist.tracks, 100) }
  })
  return { favorites: cleanTracks(library.favorites, 300), playlists, history: cleanTracks(library.history, 100) }
}

async function readBody(request) {
  if (Number(request.headers.get('Content-Length')) > maxBodyBytes) return null
  const reader = request.body?.getReader()
  if (!reader) return ''
  const decoder = new TextDecoder()
  let text = ''
  let size = 0
  while (true) {
    const { value, done } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.byteLength
    if (size > maxBodyBytes) {
      await reader.cancel()
      return null
    }
    text += decoder.decode(value, { stream: true })
  }
}

async function readLibrary(db, accountId) {
  const row = await db.prepare('SELECT revision, content FROM libraries WHERE account_id = ?').bind(accountId).first()
  return { revision: row.revision, library: row.content === null ? null : JSON.parse(row.content) }
}

export default {
  async fetch(request, env) {
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' }
    const path = new URL(request.url).pathname
    if (!['/api/library', '/api/account/status', '/api/account/setup', '/api/account/register', '/api/account/login', '/api/account/logout', '/api/account/password'].includes(path)) {
      return json({ error: 'Not found' }, 404, headers)
    }

    const origin = request.headers.get('Origin')
    if (origin && !origins.has(origin)) return json({ error: 'Origin not allowed' }, 403, headers)
    if (origin) headers['Access-Control-Allow-Origin'] = origin
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
      } })
    }
    const allowed = path === '/api/library' ? ['GET', 'PUT'] : path === '/api/account/status' ? ['GET'] : ['POST']
    if (!allowed.includes(request.method)) {
      return json({ error: 'Method not allowed' }, 405, { ...headers, Allow: allowed.join(', ') })
    }
    if (path === '/api/account/status') {
      try {
        const owner = await env.DB.prepare('SELECT username FROM accounts WHERE id = 1').first()
        return json({ configured: !!owner && owner.username !== '__owner_pending__' }, 200, headers)
      }
      catch { return json({ error: 'Sync temporarily unavailable' }, 503, headers) }
    }
    if (path === '/api/account/login') {
      try {
        const actor = await sha256(request.headers.get('CF-Connecting-IP') || 'local')
        if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: `login:${actor}` })).success) {
          return json({ error: 'Too many login attempts' }, 429, headers)
        }
        const body = await accountRequest(request)
        if (typeof body?.username !== 'string' || typeof body?.password !== 'string') {
          return json({ error: 'Invalid credentials' }, 400, headers)
        }
        const row = await env.DB.prepare('SELECT id, username, password_salt, password_hash, password_iterations FROM accounts WHERE username = ?')
          .bind(body.username).first()
        const salt = row?.password_salt || '0'.repeat(32)
        const expected = row?.password_hash || '0'.repeat(64)
        const actual = await passwordHash(body.password, salt, row?.password_iterations || passwordIterations)
        if (!row || body.username.toLowerCase() !== row.username.toLowerCase() || !crypto.subtle.timingSafeEqual(actual, unhex(expected))) {
          return json({ error: 'Invalid credentials' }, 401, headers)
        }
        return json(await createSession(env.DB, row.id, row.username), 200, headers)
      } catch { return json({ error: 'Sync temporarily unavailable' }, 503, headers) }
    }
    if (path === '/api/account/register') {
      try {
        const actor = await sha256(request.headers.get('CF-Connecting-IP') || 'local')
        if (env.LOGIN_LIMIT && !(await env.LOGIN_LIMIT.limit({ key: `register:${actor}` })).success) {
          return json({ error: 'Too many registrations' }, 429, headers)
        }
        const body = await accountRequest(request)
        if (!/^[A-Za-z0-9_.-]{3,40}$/.test(body?.username ?? '') ||
            typeof body?.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
          return json({ error: 'Invalid username or password' }, 400, headers)
        }
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
        const hash = hex(await passwordHash(body.password, salt, passwordIterations))
        const account = await env.DB.prepare(
          'INSERT INTO accounts (id, username, password_salt, password_hash, password_iterations, created_at) VALUES ((SELECT COALESCE(MAX(id), 1) + 1 FROM accounts), ?, ?, ?, ?, ?) ON CONFLICT(username) DO NOTHING RETURNING id'
        ).bind(body.username, salt, hash, passwordIterations, Math.floor(Date.now() / 1000)).first()
        if (!account) return json({ error: 'Username already exists' }, 409, headers)
        return json(await createSession(env.DB, account.id, body.username), 201, headers)
      } catch { return json({ error: 'Sync temporarily unavailable' }, 503, headers) }
    }
    if (path === '/api/account/setup') {
      if (!authorized(request, env.SYNC_KEY) && !authorized(request, env.ACCOUNT_SETUP_KEY)) {
        return json({ error: 'Invalid setup key' }, 401, headers)
      }
      try {
        const body = await accountRequest(request)
        if (!/^[A-Za-z0-9_.-]{3,40}$/.test(body?.username ?? '') ||
            typeof body?.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
          return json({ error: 'Invalid username or password' }, 400, headers)
        }
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
        const hash = hex(await passwordHash(body.password, salt, passwordIterations))
        const result = await env.DB.prepare("UPDATE accounts SET username = ?, password_salt = ?, password_hash = ?, password_iterations = ?, created_at = ? WHERE id = 1 AND username = '__owner_pending__'")
          .bind(body.username, salt, hash, passwordIterations, Math.floor(Date.now() / 1000)).run()
        return result.meta.changes ? json({ created: true }, 201, headers) : json({ error: 'Account already configured' }, 409, headers)
      } catch (error) {
        console.error('Account setup failed:', error?.name, error?.message)
        return json({ error: 'Sync temporarily unavailable' }, 503, headers)
      }
    }
    if (path === '/api/account/logout') {
      const token = bearer(request)
      if (token) await env.DB.prepare('DELETE FROM account_sessions WHERE token_hash = ?').bind(await sha256(token)).run()
      return json({ loggedOut: true }, 200, headers)
    }
    if (path === '/api/account/password') {
      const accountId = await sessionAccount(request, env.DB)
      if (!accountId) return json({ error: 'Unauthorized' }, 401, headers)
      const body = await accountRequest(request)
      if (typeof body?.password !== 'string' || body.password.length < 6 || body.password.length > 128) {
        return json({ error: 'Password must be 6–128 characters' }, 400, headers)
      }
      try {
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)))
        const hash = hex(await passwordHash(body.password, salt, passwordIterations))
        await env.DB.prepare('UPDATE accounts SET password_salt = ?, password_hash = ?, password_iterations = ? WHERE id = ?')
          .bind(salt, hash, passwordIterations, accountId).run()
        return json({ changed: true }, 200, headers)
      } catch { return json({ error: 'Sync temporarily unavailable' }, 503, headers) }
    }
    const accountId = authorized(request, env.SYNC_KEY) ? 1 : await sessionAccount(request, env.DB)
    if (!accountId) {
      return json({ error: 'Unauthorized' }, 401, { ...headers, 'WWW-Authenticate': 'Bearer' })
    }
    if (request.method === 'PUT') {
      const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
      if (mediaType !== 'application/json') return json({ error: 'Expected application/json' }, 415, headers)
    }

    try {
      if (request.method === 'GET') return json(await readLibrary(env.DB, accountId), 200, headers)
      const body = await readBody(request)
      if (body === null) return json({ error: 'Library exceeds 1 MiB' }, 413, headers)

      let revision
      let library
      try {
        const data = JSON.parse(body)
        revision = data.revision
        if (!Number.isSafeInteger(revision) || revision < 0 || revision === Number.MAX_SAFE_INTEGER) {
          throw new Error('Invalid revision')
        }
        library = cleanLibrary(data.library)
      } catch (error) {
        return json({ error: error instanceof SyntaxError ? 'Invalid JSON' : 'Invalid library or revision' }, 400, headers)
      }

      const updated = await env.DB.prepare(
        'UPDATE libraries SET revision = revision + 1, content = ? WHERE account_id = ? AND revision = ? RETURNING revision'
      ).bind(JSON.stringify(library), accountId, revision).first()
      return updated
        ? json({ revision: updated.revision, library }, 200, headers)
        : json(await readLibrary(env.DB, accountId), 409, headers)
    } catch {
      return json({ error: 'Sync temporarily unavailable' }, 503, headers)
    }
  },
}
