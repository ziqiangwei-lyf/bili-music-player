# 声轨 · Bili Music

Windows 和安卓上的个人 B 站音乐播放器。搜索公开音乐视频，播放公开音轨，按顺序、随机或循环播放队列。可收藏视频、建立歌单、查看最近播放，并为视频导入本地 LRC 歌词。

## 使用

1. 搜索歌名、歌手或动画名，点选结果开始播放。当前结果或歌单会成为播放队列。
2. 音频缓冲完成后自动播放；如果系统阻止自动播放，点击底部播放键。能否播放取决于视频权限和网络，登录或会员专享内容不作支持。原视频链接一直可用。
3. 点曲目旁的收藏或加入歌单按钮。歌词面板支持导入带时间标签的 UTF-8 `.lrc` 文件，播放时高亮对应歌词。
4. 在「双端同步」输入自己的 64 位同步密钥。两台设备使用同一个密钥。同步收藏、歌单和最近播放，歌词文件留在本机。发生冲突时，可选择保留哪份曲库。

## 开发和打包

需要 Node.js 22.12+。搜索使用 B 站搜索 API；播放通过视频详情取得 cid，再请求 DASH AAC 音轨，用 HTMLAudioElement 驱动进度、自动切歌和歌词。安装包通过限定域名的 Tauri 原生 HTTP 客户端请求接口和音频，带上必要的 Referer。开发预览使用仅本地启用的 Vite 代理。

为控制手机内存，单首音轨最多缓冲 32 MiB，超大合集会提示打开原视频；当前需缓冲完音轨才能开始播放。暂未实现安卓后台播放服务，锁屏和切后台持续播放需要真机验证。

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

- B 站搜索请求、结果适配及视频详情、cid、DASH 音轨流程改编自 [Listen 1](https://github.com/listen1/listen1_chrome_extension/blob/master/js/provider/bilibili.js)，见 [MIT 许可](NOTICE-Listen1.txt)。站点接口改版可能需要调整适配。
- 仅请求公开可用的 AAC 音轨，不处理 DRM、登录或会员限制。歌曲权利归原权利人所有。
- 首页的原创插画由内置 ImageGen 生成，位于 [public/radio-afterglow.webp](public/radio-afterglow.webp)。
