import { readFile, writeFile, mkdir } from 'node:fs/promises'
const base = new URL('../src-tauri/gen/android/app/src/main/', import.meta.url)
const manifest = new URL('AndroidManifest.xml', base)
let xml = await readFile(manifest, 'utf8')
if (!xml.includes('android:networkSecurityConfig=')) xml = xml.replace('<application', '<application android:networkSecurityConfig="@xml/network_security_config"')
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
            enableV1Signing = true
            enableV2Signing = true
            enableV3Signing = true
        }
    }
    buildTypes {`)
  build = build.replace('getByName("release") {', 'getByName("release") {\n            signingConfig = signingConfigs.getByName("release")')
}
await writeFile(gradle, build)
