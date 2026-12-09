// Search and bootstrap_track adapted from Listen 1 (MIT); see NOTICE-Listen1.txt.
export const biliHeaders = {
  'User-Agent': 'Mozilla/5.0',
  Referer: 'https://www.bilibili.com/',
  Cookie: 'buvid3=0',
}
const validBvid = /^BV[a-zA-Z0-9]{10}$/
export const validAudioUrl = value => {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password &&
      ['bilivideo.com', 'bilivideo.cn', 'akamaized.net'].some(host => url.hostname.endsWith('.' + host))
  } catch { return false }
}
const clean = text => String(text ?? '').replace(/<[^>]*>/g, '')
  .replace(/&(?:amp|lt|gt|quot|#39);/g, value => ({'&amp;':'&','&lt;':'<','&gt;':'>','&quot;':'"','&#39;':"'"})[value]).trim()
async function api(path, fetcher, signal) {
  const response = await fetcher('https://api.bilibili.com' + path, { signal, headers: biliHeaders })
  if (!response.ok) throw new Error(`B 站请求失败（HTTP ${response.status}）。`)
  const json = await response.json()
  if (json.code !== 0 || !json.data) throw new Error(`B 站暂时无法提供此内容：${json.message || json.code}`)
  return json.data
}
export async function searchMusic(keyword, page = 1, { fetcher = fetch, signal } = {}) {
  const query = keyword.trim()
  if (!query || query.length > 100) throw new Error('请输入 1–100 个字符的搜索词。')
  if (!Number.isInteger(page) || page < 1) throw new Error('无效的搜索页码。')
  const data = await api('/x/web-interface/search/type?' + new URLSearchParams({
    search_type: 'video', keyword: query, page: String(page), page_size: '42', platform: 'pc',
  }), fetcher, signal)
  if (!Array.isArray(data.result)) throw new Error('B 站搜索结果格式已变更。')
  const tracks = data.result.filter(row => validBvid.test(row.bvid) && clean(row.title)).map(row => {
    let cover = ''
    try {
      const url = new URL(row.pic, 'https://search.bilibili.com')
      if (url.hostname.endsWith('.hdslb.com') && ['http:', 'https:'].includes(url.protocol)) {
        url.protocol = 'https:'; cover = url.href
      }
    } catch { /* keep placeholder */ }
    return { bvid: row.bvid, title: clean(row.title), artist: clean(row.author) || '未知 UP 主',
      duration: String(row.duration || '').replace(/:(\d)$/, ':0$1'), cover }
  })
  return { tracks: [...new Map(tracks.map(track => [track.bvid, track])).values()],
    pages: Math.max(1, Number(data.numPages) || Math.ceil(Number(data.numResults) / 42) || 1) }
}
export async function resolveAudio(bvid, { fetcher = fetch, signal } = {}) {
  if (!validBvid.test(bvid)) throw new Error('无效的 B 站视频编号。')
  const view = await api('/x/web-interface/view?' + new URLSearchParams({ bvid }), fetcher, signal)
  const cid = view.pages?.[0]?.cid
  if (!Number.isSafeInteger(cid) || cid < 1) throw new Error('此视频没有可播放分段。')
  const data = await api('/x/player/playurl?' + new URLSearchParams({ bvid, cid: String(cid), fnval: '16' }), fetcher, signal)
  const audio = (data.dash?.audio || []).filter(item => /mp4a/i.test(item.codecs || ''))
    .sort((a, b) => a.bandwidth - b.bandwidth)[0]
  const urls = [...new Set([audio?.baseUrl, audio?.base_url, ...(audio?.backupUrl || audio?.backup_url || [])])].filter(validAudioUrl)
  if (!urls.length) throw new Error('此视频暂无可用公开音轨，可能已下架或需要登录／会员。')
  return urls
}
// Avoid unbounded buffering on mobile; long compilations above 32 MiB use the original page.
export async function fetchAudioBlob(urls, { fetcher = fetch, signal, maxBytes = 32 * 1024 * 1024 } = {}) {
  let lastError
  for (const url of urls) {
    if (!validAudioUrl(url)) continue
    try {
      const response = await fetcher(url, { headers: biliHeaders, signal })
      if (!response.ok) throw new Error(`音频请求失败（HTTP ${response.status}）。`)
      const reader = response.body.getReader()
      const chunks = []
      let size = 0
      try {
        if (Number(response.headers.get('content-length')) > maxBytes) throw new Error('音轨过大，请在 B 站打开原视频。')
        while (true) {
          if (signal?.aborted) throw new Error('播放请求已取消。')
          const { done, value } = await reader.read()
          if (done) break
          size += value.byteLength
          if (size > maxBytes) throw new Error('音轨过大，请在 B 站打开原视频。')
          chunks.push(value)
        }
      } finally { await reader.cancel().catch(() => {}) }
      if (!size) throw new Error('音频数据为空。')
      return new Blob(chunks, { type: 'audio/mp4' })
    } catch (error) {
      if (signal?.aborted) throw error
      lastError = error
    }
  }
  throw lastError || new Error('没有可用音频地址。')
}
