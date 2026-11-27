# 声轨 · Bili Music

Windows 和安卓上的个人 B 站音乐播放器。搜索公开音乐视频，在官方嵌入播放器中播放，按顺序、随机或循环播放队列。可收藏视频、建立歌单、查看最近播放，并为视频导入本地 LRC 歌词。

## 使用

1. 搜索歌名、歌手或动画名，点选结果开始播放。当前结果或歌单会成为播放队列。
2. 如果视频没有自动开始，点 B 站播放器里的播放键；原视频链接一直可用。能否播放取决于视频权限和网络。新版本的 Android System WebView 才支持完整的内嵌播放控制。
3. 点曲目旁的收藏或加入歌单按钮。歌词面板支持导入带时间标签的 UTF-8 `.lrc` 文件，播放时高亮对应歌词。
4. 在「双端同步」输入自己的 64 位同步密钥。两台设备使用同一个密钥。同步收藏、歌单和最近播放，歌词文件留在本机。发生冲突时，可选择保留哪份曲库。

## 开发和打包

需要 Node.js 22.12+。本地浏览器可预览搜索、界面和官方播放器。完整的进度、自动切歌和歌词联动由 Tauri 包内的 WebView 媒体事件桥提供。

```sh
npm ci
npm test
npm run dev
npm run smoke:search -- '初音未来 千本樱'
npm run build
```

Tauri 本地开发前执行 `npm run tauri -- icon src-tauri/app-icon.svg`，再运行 `npm run tauri -- dev`。Windows NSIS 安装包和 Android ARM64 调试 APK 由 [Build installable apps](.github/workflows/build.yml) 构建。安卓调试签名仅供测试，采用不同签名的新版可能需要卸载旧版后安装。重要歌单可先同步。

Cloudflare 同步服务单独部署，见 [服务文档](sync/README.md)。客户端源码不包含同步密钥。线上应用不向 Cloudflare 代理或缓存 B 站音视频。

## 来源

- B 站搜索结果的字段适配参考 [Listen 1](https://github.com/listen1/listen1_chrome_extension/blob/master/js/provider/bilibili.js)，见 [MIT 许可](NOTICE-Listen1.txt)。当前搜索读取 B 站公开搜索页提供的结构化初始数据，站点改版可能需要调整解析。
- 播放使用 [哔哩哔哩官方外链播放器](https://player.bilibili.com/)。媒体桥只观察播放器媒体元素的状态和发送播放控制。
- 首页的原创插画由内置 ImageGen 生成，位于 [public/radio-afterglow.webp](public/radio-afterglow.webp)。
