import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, mkdir, writeFile, readFile, cp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'

test('Android preparation preserves the manifest and installs the update bridge idempotently', async () => {
 const root = await mkdtemp(join(tmpdir(), 'qiyin-android-'))
 try {
  const main = join(root, 'src-tauri/gen/android/app/src/main')
  await mkdir(main, {recursive:true}); await mkdir(join(root,'scripts')); await mkdir(join(root,'android'))
  await cp(new URL('../scripts/prepare-android.mjs',import.meta.url),join(root,'scripts/prepare-android.mjs'))
  for (const file of ['UpdaterPlugin.kt', 'UpdateInstallReceiver.kt', 'PlaybackService.kt', 'PlaybackBridge.kt']) {
   await cp(new URL(`../android/${file}`,import.meta.url),join(root,'android',file))
  }
  await writeFile(join(main,'AndroidManifest.xml'),'<manifest xmlns:android="http://schemas.android.com/apk/res/android"><application android:label="test"><activity android:name=".MainActivity"/></application></manifest>')
  await writeFile(join(root,'src-tauri/gen/android/app/build.gradle.kts'),'import java.util.Properties\nrepositories { mavenCentral() }\nandroid { buildTypes { getByName("release") { } } }')
  for(let i=0;i<2;i++)execFileSync(process.execPath,[join(root,'scripts/prepare-android.mjs')])
  const manifest=await readFile(join(main,'AndroidManifest.xml'),'utf8')
  assert.equal((manifest.match(/REQUEST_INSTALL_PACKAGES/g)||[]).length,1)
  assert.equal((manifest.match(/\$\{applicationId\}.updates/g)||[]).length,1)
  assert.equal((manifest.match(/ACCESS_NETWORK_STATE/g)||[]).length,1)
  assert.equal((manifest.match(/UpdateInstallReceiver/g)||[]).length,1)
  assert.equal((manifest.match(/foregroundServiceType="mediaPlayback"/g)||[]).length,1)
  assert.equal((manifest.match(/androidx\.media3\.session\.MediaSessionService/g)||[]).length,1)
  assert.match(manifest, /<service[^>]*PlaybackService[^>]*><intent-filter><action android:name="androidx\.media3\.session\.MediaSessionService"\/><\/intent-filter><\/service>/)
  assert.equal((manifest.match(/FOREGROUND_SERVICE_MEDIA_PLAYBACK/g)||[]).length,1)
  assert.match(manifest, /android:name="\.MainActivity"/)
  const gradle = await readFile(join(root,'src-tauri/gen/android/app/build.gradle.kts'),'utf8')
  assert.equal((gradle.match(/media3-exoplayer/g)||[]).length,1)
  assert.equal((gradle.match(/maven-central.storage-download.googleapis.com/g)||[]).length,1)
  assert.match(await readFile(join(main,'res/xml/update_paths.xml'),'utf8'),/path="updates\/"/)
  assert.match(await readFile(join(main,'java/com/robin/bilimusic/sync/UpdaterPlugin.kt'),'utf8'), /class UpdaterPlugin/)
 } finally { await rm(root,{recursive:true,force:true}) }
})
