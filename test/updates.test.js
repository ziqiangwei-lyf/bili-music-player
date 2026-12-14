import test from 'node:test'
import assert from 'node:assert/strict'
import { updatePlatform, newerVersion, availableUpdate } from '../src/updates.js'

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
  const release = { tag_name: 'v0.3.10', assets: [{ name: 'Qiyin_0.3.10_Android.apk', browser_download_url: 'https://example.com/android' }] }
  assert.equal(availableUpdate(release, '0.3.9', 'Android')?.filename, 'Qiyin_0.3.10_Android.apk')
  assert.equal(availableUpdate(release, '0.3.9', 'Windows'), null)
  assert.equal(availableUpdate({ ...release, draft: true }, '0.3.9', 'Android'), null)
})
