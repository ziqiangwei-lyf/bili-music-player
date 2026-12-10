# 声轨 · Bili Music

个人 Bilibili 音乐播放器，支持 Windows 和 Android。只提供 Bilibili 搜索和播放，保留收藏、歌单、最近播放、自动歌词 和双端同步。

界面参考网易云音乐的浅色与红色交互风格，使用声轨自己的图标与素材。手机端底部导航切换发现、喜欢、歌单和最近播放；迷你播放器常驻，点击封面展开完整播放页，在歌曲封面和歌词之间切换。收起播放页后可继续浏览、搜索和管理歌单。桌面端参考网易云 PC 的侧栏、音乐列表和底部控制条，点击当前曲目展开左封面、右歌词的播放页；没有视频占位框。

## Listen1 核心

直接引入 Listen1 Chrome Extension v2.33.0 的以下原始文件，未改写其搜索、选曲和播放算法：

- `public/vendor/listen1/bilibili.js`：Bilibili 搜索、结果解码、视频详情和 DASH 音轨解析。
- `public/vendor/listen1/player_thread.js`：原版队列、切歌、单曲循环、随机和列表循环。
- `public/vendor/listen1/howler.core.min.js`：原版 Howler，使用 `html5: true` 流式播放。

来源提交、SHA-256 和 MIT 许可随应用一起打包，见 `public/vendor/listen1/UPSTREAM.json` 和 `LICENSE`。`npm test` 核对原文件散列并运行原适配器。

`public/listen1-platform.js` 和 `src/listen1.js` 只连接原版全局接口、现有界面、存量曲库和运行平台。未注册其他音乐平台，也不自动搜索其他来源。

## 平台请求适配

Listen1 扩展通过 `rules_1.json` 给媒体请求补充 Bilibili Referer。普通 Android WebView 没有扩展权限，因此安装包使用只监听 `127.0.0.1` 的原生媒体传输，转发 Range、206、Content-Range 和流式响应；HTTPS 音频仍从 Bilibili CDN 获取。随机会话地址不能用来请求任意网址，目标限制为已验证的音频 CDN。

音频不经过 Cloudflare，没有整首缓冲、32 MiB 大小限制或整首下载后开播。原生传输只维持有限读写缓冲。接口请求使用受限 Tauri HTTP 客户端；本地开发通过 Vite 流式代理实现等效处理。安卓网络配置仅为本机媒体和 Tauri 本机资产/IPC 地址允许明文回环访问，远端保持 HTTPS。

原版浏览器核心不等于 Android 后台前台服务；锁屏和长期后台播放仍需真机验证。不处理登录、会员或 DRM 限制。

## 使用

搜索歌名、歌手或动画名，点击曲目播放。可收藏和加入歌单。播放时自动向 LRCLIB 查询清理后的歌名/歌手信息，本地按标题、歌手及实际音频时长挑选版本，自动逐行高亮并居中滚动；点击歌词跳转到对应进度。没有手动导入入口。匹配结果在本机缓存最近 50 首；查询不上传曲库、同步密钥或账号。只有文本歌词时展示文本，不生成虚假时间轴；未找到或失败时显示状态并允许重试。歌词来源为 [LRCLIB](https://lrclib.net/docs)。播放模式为 Listen1 原版列表循环、随机和单曲循环。

两台设备使用同一个 64 位同步密钥同步收藏、歌单和最近播放，自动匹配的歌词缓存留在本机。已有曲库沿用 `bili-music-library-v1` 存储键。

## 开发与构建

需要 Node.js 22.12+，原生构建需要 Rust 及对应平台 SDK。

```sh
npm ci
npm test
npm run dev
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

Android 初始化后执行 `node scripts/prepare-android.mjs`；GitHub Actions 自动执行初始化、网络配置和打包。APK 是 ARM64 调试测试包，签名可能与旧版不同。若需卸载旧版，请先同步或备份歌单。

同步服务文档见 `sync/README.md`；当前修复不部署或迁移 Cloudflare 资源。歌曲版权归原权利人所有。
