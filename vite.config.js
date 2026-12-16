import { defineConfig } from 'vite'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
const mediaAllowed = url => url.protocol === 'https:' && !url.username && !url.password && !url.port &&
  ['bilivideo.com', 'bilivideo.cn', 'akamaized.net'].some(host => url.hostname.endsWith('.' + host))
const apiAllowed = url => url.origin === 'https://api.bilibili.com' &&
  ['/x/web-interface/search/type', '/x/web-interface/view', '/x/player/playurl', '/x/web-interface/archive/related'].includes(url.pathname)
const neteaseAllowed = url => url.origin === 'https://music.163.com' &&
  ['/api/v6/playlist/detail', '/api/song/detail', '/api/search/get/web', '/api/song/lyric/v1'].includes(url.pathname)
export default defineConfig({
  plugins: [{ name: 'listen1-dev-transport', configureServer(server) {
    server.middlewares.use('/__netease-api', async (req, res) => {
      let url
      try { url = new URL(new URL(req.url, 'http://localhost').searchParams.get('url')) } catch { res.statusCode = 400; res.end(); return }
      if (req.method !== 'GET' || !neteaseAllowed(url)) { res.statusCode = 403; res.end(); return }
      try {
        const response = await fetch(url, { redirect: 'error', headers: { Referer: 'https://music.163.com/', 'User-Agent': 'Mozilla/5.0' } })
        res.statusCode = response.status
        res.setHeader('Content-Type', 'application/json; charset=utf-8')
        res.end(await response.text())
      } catch { res.statusCode = 502; res.end() }
    })
    for (const [path, allowed] of [['/__listen1-api', apiAllowed], ['/__listen1-media', mediaAllowed]]) {
      server.middlewares.use(path, async (req, res) => {
        let url
        try { url = new URL(new URL(req.url, 'http://localhost').searchParams.get('url')) } catch { res.statusCode = 400; res.end(); return }
        if (!['GET', 'HEAD'].includes(req.method) || !allowed(url)) { res.statusCode = 403; res.end(); return }
        const controller = new AbortController()
        res.on('close', () => controller.abort())
        try {
          let response
          const headers = { Referer: 'https://www.bilibili.com/', 'User-Agent': 'Mozilla/5.0', Cookie: 'buvid3=0', 'Accept-Encoding': 'identity' }
          if (req.headers.range) headers.Range = req.headers.range
          if (req.headers['if-range']) headers['If-Range'] = req.headers['if-range']
          for (let n = 0; n <= 3; n++) {
            response = await fetch(url, { method: req.method, headers, signal: controller.signal, redirect: 'manual' })
            if (response.status < 300 || response.status >= 400) break
            await response.body?.cancel()
            url = new URL(response.headers.get('location'), url)
            if (!allowed(url) || n === 3) throw new Error('Invalid redirect')
          }
          res.statusCode = response.status
          for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'etag', 'last-modified']) {
            const value = response.headers.get(name)
            if (value) res.setHeader(name, value)
          }
          if (response.body) await pipeline(Readable.fromWeb(response.body), res)
          else res.end()
        } catch { if (!res.headersSent) res.statusCode = 502; res.end() }
      })
    }
  } }],
})
