import { parseExpressionAt } from 'acorn'

const searchOrigin = 'https://search.bilibili.com'
const bvidPattern = /^BV[\w]{10}$/

function field(object, key) {
  return object?.type === 'ObjectExpression'
    ? object.properties.find(prop => prop.type === 'Property' && !prop.computed &&
      (prop.key.name === key || prop.key.value === key))?.value
    : undefined
}

function readSearchState(html) {
  const marker = /<script\b[^>]*>\s*window\.__pinia\s*=\s*/i.exec(html)
  if (!marker) throw new Error('B 站未返回搜索数据，请稍后重试。')
  const start = marker.index + marker[0].length
  const end = html.indexOf('</script>', start)
  if (end === -1) throw new Error('B 站搜索数据不完整。')
  // Inspect only literal fields in the page's published state. Never run its JavaScript.
  const call = parseExpressionAt(html.slice(start, end), 0, { ecmaVersion: 2024 })
  if (call.type !== 'CallExpression' || call.callee.type !== 'FunctionExpression') {
    throw new Error('B 站搜索数据格式已变更。')
  }
  const params = new Map(call.callee.params.map((param, index) => [param.name, call.arguments[index]]))
  const body = call.callee.body.body.find(node => node.type === 'ReturnStatement')?.argument
  const state = field(field(body, 'searchTypeResponse'), 'searchTypeResponse')
  if (field(state, 'result')?.type !== 'ArrayExpression') throw new Error('B 站搜索结果格式已变更。')
  const value = node => {
    if (node?.type === 'Identifier') node = params.get(node.name)
    return node?.type === 'Literal' ? node.value : null
  }
  return { state, value }
}

// Result fields adapted from Listen 1's MIT-licensed Bilibili provider (NOTICE-Listen1.txt).
export function parseSearchResults(html) {
  const { state, value } = readSearchState(html)
  const results = new Map()
  for (const row of field(state, 'result').elements) {
    const bvid = value(field(row, 'bvid'))
    const title = value(field(row, 'title'))
    if (typeof bvid !== 'string' || !bvidPattern.test(bvid) || typeof title !== 'string') continue
    const cleanTitle = title.replace(/<\/?em\b[^>]*>/gi, '').trim()
    if (!cleanTitle) continue
    const image = value(field(row, 'pic'))
    let cover = ''
    try {
      const url = new URL(image, searchOrigin)
      if (['http:', 'https:'].includes(url.protocol) && url.hostname.endsWith('.hdslb.com')) {
        url.protocol = 'https:'
        cover = url.href
      }
    } catch { /* use the app's placeholder when the cover URL is invalid */ }
    results.set(bvid, {
      bvid,
      title: cleanTitle,
      artist: String(value(field(row, 'author')) || '未知 UP 主'),
      duration: String(value(field(row, 'duration')) || '').replace(/:(\d)$/, ':0$1'),
      cover,
    })
  }
  return { tracks: [...results.values()], pages: Number(value(field(state, 'numPages'))) || 1 }
}

export async function searchVideos(keyword, page = 1, options = {}) {
  const query = keyword.trim()
  if (!query || query.length > 100) throw new Error('请输入 1–100 个字符的搜索词。')
  if (!Number.isInteger(page) || page < 1) throw new Error('无效的搜索页码。')
  const { fetcher = fetch, origin = searchOrigin, signal } = options
  const endpoint = new URL('/video', origin)
  endpoint.search = new URLSearchParams({ keyword: query, page: String(page) })
  const response = await fetcher(endpoint, { signal })
  if (!response.ok) throw new Error(`B 站搜索暂时不可用（HTTP ${response.status}）。`)
  return parseSearchResults(await response.text())
}

export const videoPage = bvid => `https://www.bilibili.com/video/${encodeURIComponent(bvid)}`

export function playerPage(bvid, autoplay = false) {
  if (!bvidPattern.test(bvid)) throw new Error('无效的 B 站视频编号。')
  const url = new URL('https://player.bilibili.com/player.html')
  url.search = new URLSearchParams({ bvid, autoplay: autoplay ? '1' : '0', danmaku: '0' })
  return url.href
}
