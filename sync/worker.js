const encoder = new TextEncoder()
const maxBodyBytes = 1024 * 1024
const origins = new Set([
  'http://127.0.0.1:5173',
  'http://tauri.localhost',
  'https://tauri.localhost',
  'tauri://localhost',
])

function json(value, status, headers) {
  return Response.json(value, { status, headers })
}

function authorized(request, secret) {
  const expected = encoder.encode('Bearer ' + secret)
  const input = request.headers.get('Authorization') ?? ''
  const lengthMatches = input.length === expected.length
  const candidate = encoder.encode(lengthMatches ? input : '')
  const sameLength = candidate.length === expected.length
  const sameValue = crypto.subtle.timingSafeEqual(sameLength ? candidate : expected, expected)
  return sameLength && sameValue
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

async function readLibrary(db) {
  const row = await db.prepare('SELECT revision, content FROM library WHERE id = 1').first()
  return { revision: row.revision, library: row.content === null ? null : JSON.parse(row.content) }
}

export default {
  async fetch(request, env) {
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', 'X-Content-Type-Options': 'nosniff' }
    if (new URL(request.url).pathname !== '/api/library') return json({ error: 'Not found' }, 404, headers)

    const origin = request.headers.get('Origin')
    if (origin && !origins.has(origin)) return json({ error: 'Origin not allowed' }, 403, headers)
    if (origin) headers['Access-Control-Allow-Origin'] = origin
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: {
        ...headers,
        'Access-Control-Allow-Methods': 'GET, PUT, OPTIONS',
        'Access-Control-Allow-Headers': 'Authorization, Content-Type',
        'Access-Control-Max-Age': '600',
      } })
    }
    if (!['GET', 'PUT'].includes(request.method)) {
      return json({ error: 'Method not allowed' }, 405, { ...headers, Allow: 'GET, PUT, OPTIONS' })
    }
    if (!/^[0-9a-f]{64}$/i.test(env.SYNC_KEY ?? '')) {
      return json({ error: 'Sync service not configured' }, 503, headers)
    }
    if (!authorized(request, env.SYNC_KEY)) {
      return json({ error: 'Unauthorized' }, 401, { ...headers, 'WWW-Authenticate': 'Bearer' })
    }
    if (request.method === 'PUT') {
      const mediaType = request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase()
      if (mediaType !== 'application/json') return json({ error: 'Expected application/json' }, 415, headers)
    }

    try {
      if (request.method === 'GET') return json(await readLibrary(env.DB), 200, headers)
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
        'UPDATE library SET revision = revision + 1, content = ? WHERE id = 1 AND revision = ? RETURNING revision'
      ).bind(JSON.stringify(library), revision).first()
      return updated
        ? json({ revision: updated.revision, library }, 200, headers)
        : json(await readLibrary(env.DB), 409, headers)
    } catch {
      return json({ error: 'Sync temporarily unavailable' }, 503, headers)
    }
  },
}
