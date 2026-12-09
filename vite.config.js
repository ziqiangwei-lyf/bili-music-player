import { defineConfig } from 'vite'
import { biliHeaders, validAudioUrl } from './src/bilibili-audio.js'

// Development only: packaged apps use Tauri's scoped native HTTP client.
const allowed = value => {
  try {
    const url = new URL(value)
    return validAudioUrl(value) || (url.origin === 'https://api.bilibili.com' &&
      ['/x/web-interface/search/type', '/x/web-interface/view', '/x/player/playurl'].includes(url.pathname))
  } catch { return false }
}
export default defineConfig({
  plugins: [{ name: 'bilibili-dev-api', configureServer(server) {
    server.middlewares.use('/__bili-api', async (req, res) => {
      let url = new URL(req.url, 'http://localhost').searchParams.get('url')
      if (req.method !== 'GET' || !allowed(url)) { res.statusCode = 403; res.end(); return }
      const controller = new AbortController()
      const timeout = setTimeout(() => controller.abort(), 45000)
      res.on('close', () => controller.abort())
      try {
        let response
        for (let redirects = 0; redirects <= 3; redirects++) {
          response = await fetch(url, { headers: biliHeaders, signal: controller.signal, redirect: 'manual' })
          if (response.status < 300 || response.status >= 400) break
          await response.body?.cancel()
          url = new URL(response.headers.get('location'), url).href
          if (!allowed(url) || redirects === 3) throw new Error('Invalid redirect')
        }
        res.statusCode = response.status
        res.setHeader('Content-Type', response.headers.get('content-type') || 'application/octet-stream')
        for await (const chunk of response.body) res.write(chunk)
        res.end()
      } catch { if (!res.headersSent) res.statusCode = 502; res.end() }
      finally { clearTimeout(timeout) }
    })
  } }],
})
