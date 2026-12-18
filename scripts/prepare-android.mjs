import { readFile, writeFile, mkdir, readdir } from 'node:fs/promises'
const base = new URL('../src-tauri/gen/android/app/src/main/', import.meta.url)
const manifest = new URL('AndroidManifest.xml', base)
let xml = await readFile(manifest, 'utf8')
if (!xml.includes('android:networkSecurityConfig=')) xml = xml.replace('<application', '<application android:networkSecurityConfig="@xml/network_security_config"')
if (!xml.includes('android.permission.ACCESS_NETWORK_STATE')) xml = xml.replace('<application', '<uses-permission android:name="android.permission.ACCESS_NETWORK_STATE"/><application')
if (!xml.includes('android.permission.REQUEST_INSTALL_PACKAGES')) xml = xml.replace('<application', '<uses-permission android:name="android.permission.REQUEST_INSTALL_PACKAGES"/><application')
if (!xml.includes('android:enableOnBackInvokedCallback')) xml = xml.replace('<application', '<application android:enableOnBackInvokedCallback="true"')
if (!xml.includes('${applicationId}.updates')) xml = xml.replace('</application>', `<provider android:name="androidx.core.content.FileProvider" android:authorities="\${applicationId}.updates" android:exported="false" android:grantUriPermissions="true"><meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/update_paths"/></provider></application>`)
if (!xml.includes('UpdateInstallReceiver')) xml = xml.replace('</application>', '<receiver android:name="com.robin.bilimusic.sync.UpdateInstallReceiver" android:exported="false"/></application>')
for (const permission of ['FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'WAKE_LOCK']) {
  const name = `android.permission.${permission}`
  if (!xml.includes(`"${name}"`)) xml = xml.replace('<application', `<uses-permission android:name="${name}"/><application`)
}
if (!xml.includes('.PlaybackService')) {
  xml = xml.replace('</application>', '<service android:name="com.robin.bilimusic.sync.PlaybackService" android:exported="false" android:foregroundServiceType="mediaPlayback"><intent-filter><action android:name="androidx.media3.session.MediaSessionService"/></intent-filter></service></application>')
}
await writeFile(manifest, xml)
await mkdir(new URL('res/xml/', base), { recursive: true })
await writeFile(new URL('res/xml/network_security_config.xml', base), `<?xml version="1.0" encoding="utf-8"?>
<network-security-config>
  <base-config cleartextTrafficPermitted="false" />
  <domain-config cleartextTrafficPermitted="true">
    <domain includeSubdomains="false">127.0.0.1</domain>
    <domain includeSubdomains="false">tauri.localhost</domain>
    <domain includeSubdomains="false">ipc.localhost</domain>
  </domain-config>
</network-security-config>
`)
const gradle = new URL('../../build.gradle.kts', base)
let build = await readFile(gradle, 'utf8')
if (!build.includes('import java.io.FileInputStream')) build = `import java.io.FileInputStream\n${build}`
if (!build.includes('create("release")')) {
  if (!build.includes('buildTypes {') || !build.includes('getByName("release") {')) throw new Error('Android Gradle template changed; release signing was not configured')
  build = build.replace('buildTypes {', `signingConfigs {
        create("release") {
            val properties = Properties()
            properties.load(FileInputStream(rootProject.file("keystore.properties")))
            keyAlias = properties["keyAlias"] as String
            keyPassword = properties["password"] as String
            storeFile = file(properties["storeFile"] as String)
            storePassword = properties["password"] as String
            enableV2Signing = true
            enableV3Signing = true
        }
    }
    buildTypes {`)
  build = build.replace('getByName("release") {', 'getByName("release") {\n            signingConfig = signingConfigs.getByName("release")')
}
if (!build.includes('androidx.media3:media3-exoplayer')) {
  build += '\ndependencies {\n    implementation("androidx.media3:media3-exoplayer:1.9.4")\n    implementation("androidx.media3:media3-session:1.9.4")\n}\n'
}
await writeFile(gradle, build)

await writeFile(new URL('res/xml/update_paths.xml', base), '<paths xmlns:android="http://schemas.android.com/apk/res/android"><cache-path name="updates" path="updates/"/></paths>')
const nativeDir = new URL('java/com/robin/bilimusic/sync/', base)
await mkdir(nativeDir, { recursive: true })
await writeFile(new URL('UpdaterPlugin.kt', nativeDir), await readFile(new URL('../android/UpdaterPlugin.kt', import.meta.url), 'utf8'))

for (const file of ['UpdateInstallReceiver.kt', 'PlaybackService.kt', 'PlaybackBridge.kt']) {
  await writeFile(new URL(file, nativeDir), await readFile(new URL(`../android/${file}`, import.meta.url), 'utf8'))
}

// The hosted CI egress is repeatedly rate-limited by Maven Central.
// Prefer Google's documented Central mirror; keep the canonical source as fallback.
async function preferCentralMirror(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['.gradle', 'build', '.idea'].includes(entry.name)) continue
    const file = new URL(entry.name + (entry.isDirectory() ? '/' : ''), directory)
    if (entry.isDirectory()) await preferCentralMirror(file)
    else if (entry.name.endsWith('.gradle.kts')) {
      const content = await readFile(file, 'utf8')
      if (content.includes('mavenCentral()') && !content.includes('maven-central.storage-download.googleapis.com')) {
        await writeFile(file, content.replaceAll('mavenCentral()', 'maven { url = uri("https://maven-central.storage-download.googleapis.com/maven2/") }\n        mavenCentral()'))
      }
    }
  }
}
await preferCentralMirror(new URL('../src-tauri/gen/android/', import.meta.url))
