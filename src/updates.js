export const releaseApi = 'https://api.github.com/repos/ziqiangwei-lyf/bili-music-player/releases/latest'
export const androidReleaseApi = 'https://gitee.com/api/v5/repos/zi-qiangwei/qiyin-releases/releases/latest'

export function updateEndpoint(platform) {
  return platform === 'Android' ? androidReleaseApi : releaseApi
}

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
  const url = asset.browser_download_url
  let digest = String(asset.digest || '').replace(/^sha256:/, '')
  if (platform === 'Android') {
    // Gitee does not expose an attachment digest. Publish it with the release.
    if (url !== `https://gitee.com/zi-qiangwei/qiyin-releases/releases/download/v${version}/${filename}`) return null
    digest = String(release.body || '').match(/^SHA256:\s*([a-fA-F0-9]{64})\s*$/m)?.[1]?.toLowerCase() || ''
    if (!digest) throw new Error('更新信息缺少安装包校验值，请稍后重试')
  }
  return { version, url, filename, digest }
}

export function updateErrorMessage(error) {
  if (error?.name === 'AbortError') return '检查超时，请检查网络后重试。'
  const message = typeof error === 'string' ? error : error?.message
  return message ? `暂时无法检查更新：${message}` : '暂时无法检查更新，请检查网络后重试。'
}
