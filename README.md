# 栖音 · Bili Music

个人 Bilibili 音乐播放器，支持 Windows 和 Android。只提供 Bilibili 搜索和播放，保留收藏、歌单、最近播放、自动歌词 和双端同步。

界面参考网易云音乐的浅色与红色交互风格，使用栖音自己的图标与素材。手机端底部导航切换发现、喜欢、歌单和最近播放；迷你播放器常驻，点击封面展开完整播放页，在歌曲封面和歌词之间切换。收起播放页后可继续浏览、搜索和管理歌单。桌面端参考网易云 PC 的侧栏、音乐列表和底部控制条，点击当前曲目展开左封面、右歌词的播放页；没有视频占位框。

## Listen1 核心

播放器基于 Listen1 Chrome Extension v2.33.0：

- `public/vendor/listen1/bilibili.js`：Bilibili 搜索、结果解码、视频详情和 DASH 音轨解析。
- `public/vendor/listen1/player_thread.js`：沿用上游队列和播放模式，修复切歌后旧音频回调干扰当前歌曲的问题。
- `public/vendor/listen1/howler.core.min.js`：原版 Howler，使用 `html5: true` 流式播放。

来源提交、SHA-256 和 MIT 许可随应用一起打包，见 `public/vendor/listen1/UPSTREAM.json` 和 `LICENSE`。`npm test` 核对打包文件散列并运行原适配器和播放回归测试。

`public/listen1-platform.js` 和 `src/listen1.js` 只连接原版全局接口、现有界面、存量曲库和运行平台。未注册其他音乐平台，也不自动搜索其他来源。

## 平台请求适配

Listen1 扩展通过 `rules_1.json` 给媒体请求补充 Bilibili Referer。普通 Android WebView 没有扩展权限，因此安装包使用只监听 `127.0.0.1` 的原生媒体传输，转发 Range、206、Content-Range 和流式响应；HTTPS 音频仍从 Bilibili CDN 获取。随机会话地址不能用来请求任意网址，目标限制为已验证的音频 CDN。

音频不经过 Cloudflare，没有整首缓冲、32 MiB 大小限制或整首下载后开播。原生传输只维持有限读写缓冲。接口请求使用受限 Tauri HTTP 客户端；本地开发通过 Vite 流式代理实现等效处理。安卓网络配置仅为本机媒体和 Tauri 本机资产/IPC 地址允许明文回环访问，远端保持 HTTPS。

Android 使用原生 Media3 播放服务管理队列、切歌和锁屏控制。音源按需由本机媒体传输解析，继续使用设备上的音频缓存。桌面端继续使用原有播放核心。

## 使用

搜索歌名、歌手或动画名，点击曲目播放。可收藏和加入歌单。播放时自动向 LRCLIB 查询清理后的歌名/歌手信息，本地按标题、歌手及实际音频时长挑选版本。歌词自动居中滚动，支持逐字扫亮；有逐词时间戳的歌曲按真实时间推进，只有逐行时间戳时在该行时段内估算扫亮进度，点击歌词可跳转。繁体中文歌词仅在显示时转为简体，缓存保留原文；含日文假名的歌词保持原样。歌词区可滚动但不显示滚动条。没有手动导入入口。匹配结果在本机缓存最近 50 首；查询不上传曲库、同步密钥或账号。只有文本歌词时展示文本，不生成虚假时间轴；未找到或失败时显示状态并允许重试。歌词来源为 [LRCLIB](https://lrclib.net/docs)。播放模式为 Listen1 原版列表循环、随机和单曲循环。

在「双端同步」里注册个人账号，随后在电脑和手机登录同一账号，自动同步该账号的收藏、歌单和最近播放。不同账号的云端曲库和本机曲库分别保存；切换账号或退出登录不会删除原账号的数据。已有 robin 曲库沿用 `bili-music-library-v1` 存储键和原云端记录；旧版本仍可使用原同步密钥连接 robin 曲库。已登录设备可修改密码，每台设备有独立会话。同步冲突时可选择云端或本机，覆盖前会备份本机曲库。没有邮箱找回功能，请自行保管账号密码；密码允许至少 6 位，建议设置更长的密码。

## 歌单导入与导出

在「歌单」页可粘贴网易云公开歌单分享链接，也可选用 CSV、JSON、TXT 导出文件。兼容 [Netease-Playlist-Exporter](https://github.com/LwhJesse/Netease-Playlist-Exporter) 的 `master.csv`、`master.json`、`import.csv` 和 `plain.txt` 字段；其他导出工具至少需要歌名列。链接读取仅使用歌单 ID，获取公开的曲目名称与歌手，不使用网易云账号或 Cookie。非公开或读取失败的歌单请改用文件。

网易云歌曲 ID 不能在 Bilibili 播放。应用逐首搜索 B 站视频，仅导入匹配到的曲目，并在保存前列出未匹配曲目；超过 100 首的结果拆成多个歌单，最多 30 个、总共 3000 首。匹配取决于 B 站视频的标题和上传者，不保证所有歌曲都找到或版本完全相同。取消导入不会修改曲库。

选中栖音歌单后可导出通用 `index,title,artist,album` CSV，或包含 BV 号的栖音 JSON 备份。JSON 再导入时可精确恢复 B 站曲目，不必重新搜索。导出内容仅在本机保存；已经开启同步的曲库仍按原同步逻辑上传到已配置的同步服务。

## 为你推荐

发现页根据本机收藏、歌单和最近播放加权选择最多 4 首不同歌曲，串行获取 Bilibili 相似音乐，交错展示不同来源。推荐显示依据，支持单曲播放、播放全部、收藏、加入歌单和换一批。

按 BV 号、规范化标题和可识别歌名过滤已收录/已听曲目、不同画质版本及候选重复项，同时过滤明显的非音乐视频、教程和长合集。标题高度不规范或跨语言改名时，可能仍有漏项。没有相应曲库时显示引导，不把热门歌曲冒充个性化推荐。

推荐缓存于本机，6 小时内优先读取；换一批优先轮换缓存。新请求每次最多 4 个且串行，30 秒内不重复发起整批请求。首次在首页空闲 1.5 秒后开始；搜索输入、提交搜索、开始/切换播放或进入播放页会取消推荐请求。后台接口拥有独立取消和错误通道，不复用原版搜索的全局请求状态，不预加载音频；封面使用低优先级懒加载缩略图。

只向 Bilibili 发送所选公开视频的 BV 号，不上传整份收藏、歌单名称、历史列表或同步密钥。推荐质量取决于本机曲库和 Bilibili 相似视频的质量；这些措施不能保证所有设备和网络下延迟完全不变。

## 开发与构建

需要 Node.js 22.12+，原生构建需要 Rust 及对应平台 SDK。

```sh
npm ci
npm test
npm run dev
npm run build
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

Android 初始化后执行 `node scripts/prepare-android.mjs`；GitHub Actions 自动执行初始化、网络配置和正式签名打包。Android 同步版使用独立包名 `com.robin.bilimusic.sync`，可与旧版并存。0.3.4 起使用固定签名证书，后续版本应继续使用同一证书；与此前调试包签名不同，若手机已有调试版，需先确认曲库已经同步或备份，再卸载调试版并安装正式版。旧版保留自己的本地曲库；它的数据不会仅因并存就自动进入新版。

Android 0.3.24 起，启动检查更新及 APK 下载均使用公开 Gitee 仓库「紫蔷薇」：`https://gitee.com/zi-qiangwei/qiyin-releases`。源码及构建继续保留在 GitHub；Windows 的现有检查源保持 GitHub，Mac 仍手动下载。旧 Android 版本需先手动覆盖安装一次 0.3.24，才能切换检查源。

Android 更新在应用内显示下载进度，下载完整后检查 SHA256、包名、版本和签名证书，再请求系统安装确认。使用原固定证书（v2/v3 签名），不更改包名。Gitee 不提供附件摘要字段，因此发行版说明必须单独包含一行 `SHA256: <APK 的64位SHA256>`，检查接口读取 `https://gitee.com/api/v5/repos/zi-qiangwei/qiyin-releases/releases/latest`。仅接受该仓库的对应版本 APK，以及 Gitee 官方附件域名跳转。

发布流程：更新 package.json、package-lock.json 和两个 Tauri 配置版本；在 GitHub 构建并验证 Android 签名；在 Gitee 创建 `vX.Y.Z` 稳定发行版，上传 `Qiyin_X.Y.Z_Android.apk`，填写上述 SHA256。发布后匿名下载并校验文件与原产物完全一致，确认 latest API 已返回新版本。Gitee 目前通过已登录网页发布，尚未配置自动发布凭据；仅推送 GitHub 不会自动上传到 Gitee。标签工作流默认只构建 Android；Windows 仅手动明确请求时构建。不使用 Cloudflare R2。

同步服务文档见 `sync/README.md`；当前修复不部署或迁移 Cloudflare 资源。歌曲版权归原权利人所有。
