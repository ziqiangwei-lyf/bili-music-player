export const releaseApi = 'https://api.github.com/repos/ziqiangwei-lyf/bili-music-player/releases/latest'

export function updatePlatform(userAgent) {
  if (/Android/i.test(userAgent)) return 'Android'
  if (/Windows/i.test(userAgent)) return 'Windows'
  return null
}

export function newerVersion(candidate, current) {
  const parse = value => String(value).replace(/^v/i, '').split('.').map(part => Number(part))
  const next = parse(candidate), installed = parse(current)
  if (next.length !== 3 || installed.length !== 3 || [...next, ...installed].some(value => !Number.isInteger(value) || value < 0)) return false
  for (let i = 0; i < 3; i++) {
    if (next[i] > installed[i]) return true
    if (next[i] < installed[i]) return false
  }
  return false
}

export function availableUpdate(release, current, platform) {
  if (!platform || release?.draft || release?.prerelease || !newerVersion(release?.tag_name, current)) return null
  const version = release.tag_name.replace(/^v/i, '')
  const filename = `Qiyin_${version}_${platform}.${platform === 'Android' ? 'apk' : 'exe'}`
  const asset = release.assets?.find(item => item.name === filename)
  if (!asset?.browser_download_url) return null
  return { version, url: asset.browser_download_url, filename, digest: String(asset.digest || '').replace(/^sha256:/, '') }
}

export function updateErrorMessage(error) {
  if (error?.name === 'AbortError') return '检查超时，请检查网络后重试。'
  const message = typeof error === 'string' ? error : error?.message
  return message ? `暂时无法检查更新：${message}` : '暂时无法检查更新，请检查网络后重试。'
}
