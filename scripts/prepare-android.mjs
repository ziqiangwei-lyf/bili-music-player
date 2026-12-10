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
