import test from 'node:test'
import assert from 'node:assert/strict'
import { updateEndpoint, androidReleaseApi, releaseApi, updatePlatform, newerVersion, availableUpdate } from '../src/updates.js'

test('identify supported update platforms', () => {
  assert.equal(updatePlatform('Mozilla/5.0 (Linux; Android 15)'), 'Android')
  assert.equal(updatePlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)'), 'Windows')
  assert.equal(updatePlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X)'), null)
})

test('compare stable versions numerically', () => {
  assert.equal(newerVersion('v0.3.10', '0.3.9'), true)
  assert.equal(newerVersion('v0.3.9', '0.3.9'), false)
  assert.equal(newerVersion('v0.3.8', '0.3.9'), false)
  assert.equal(newerVersion('latest', '0.3.9'), false)
})

test('only offer a matching published installer', () => {
  const release = { tag_name: 'v0.3.10', body: `SHA256: ${'a'.repeat(64)}\r\n`, assets: [{ name: 'Qiyin_0.3.10_Android.apk', browser_download_url: 'https://gitee.com/zi-qiangwei/qiyin-releases/releases/download/v0.3.10/Qiyin_0.3.10_Android.apk' }] }
  assert.equal(availableUpdate(release, '0.3.9', 'Android')?.filename, 'Qiyin_0.3.10_Android.apk')
  assert.equal(availableUpdate(release, '0.3.9', 'Windows'), null)
  assert.equal(availableUpdate({ ...release, draft: true }, '0.3.9', 'Android'), null)
  assert.equal(availableUpdate(release, '0.3.9', 'Android').digest, 'a'.repeat(64))
  assert.throws(() => availableUpdate({ ...release, body: '' }, '0.3.9', 'Android'), /校验值/)
  assert.equal(availableUpdate({ ...release, assets: [{ ...release.assets[0], browser_download_url: 'https://example.com/untrusted.apk' }] }, '0.3.9', 'Android'), null)
})

test('Android checks the public Gitee release; Windows keeps its existing source', async () => {
  assert.equal(updateEndpoint('Android'), androidReleaseApi)
  assert.equal(updateEndpoint('Windows'), releaseApi)
  const { readFile } = await import('node:fs/promises')
  const capability = JSON.parse(await readFile(new URL('../src-tauri/capabilities/main.json', import.meta.url)))
  assert.ok(capability.permissions.find(p => p.identifier === 'http:default').allow.some(p => p.url === androidReleaseApi))
})

test('update errors include string IPC rejections and missing details', async () => {
  const { updateErrorMessage } = await import('../src/updates.js')
  assert.match(updateErrorMessage('app.version not allowed'), /app.version not allowed/)
  assert.match(updateErrorMessage(new Error('network failed')), /network failed/)
  assert.doesNotMatch(updateErrorMessage(undefined), /undefined/)
  assert.match(updateErrorMessage({ name: 'AbortError' }), /超时/)
})

test('the native version command is authorized for the main window', async () => {
  const { readFile } = await import('node:fs/promises')
  const capability = JSON.parse(await readFile(new URL('../src-tauri/capabilities/main.json', import.meta.url)))
  assert.ok(capability.windows.includes('main'))
  assert.ok(capability.permissions.includes('core:app:allow-version'))
})
