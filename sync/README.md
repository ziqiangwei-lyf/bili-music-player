# 音乐库同步

用独立的 Cloudflare Worker 和 D1 数据库保存个人收藏、歌单和最近播放。应用两端输入同一个 64 字符十六进制同步密钥，请求通过 Bearer 授权。同步密钥是个人音乐库的读写凭据。

## API

- `GET /api/library` 返回 `{ revision, library }`。初始值为 `{ "revision": 0, "library": null }`。
- `PUT /api/library` 提交同样的结构，`revision` 必须是客户端读到的版本。成功返回新版本。版本冲突返回 409 和当前服务端快照，便于客户端处理两端改动。
- 音乐库为 `{ favorites: Track[], playlists: { id, name, tracks: Track[] }[], history: Track[] }`。`Track` 包含字符串字段 `bvid`、`title`、`artist`、`duration`、`cover`，其中封面、时长和作者可以为空。
- 总请求体上限 1 MiB，收藏 300 条、歌单 30 个、每个歌单 100 条、历史 100 条。API 只保存上述字段。

## 本地验证

在本目录用 Wrangler 启动一个新的本地实例，确保数据库没有此前的测试数据。以下临时密钥只用于本地测试，不适用于线上。

```sh
export SYNC_KEY="$(openssl rand -hex 32)"
export BILI_SYNC_TEST_STATE="$(mktemp -d)"
npx wrangler@4.166.0 d1 migrations apply DB --local --persist-to "$BILI_SYNC_TEST_STATE"
npx wrangler@4.166.0 dev --local --port 8792 --persist-to "$BILI_SYNC_TEST_STATE" --var "SYNC_KEY:$SYNC_KEY" &
BILI_SYNC_TEST_PID=$!
```

等 Wrangler 提示本地服务已就绪，运行 `node smoke.mjs`。测试只读写 `127.0.0.1:8792`，使用同一个终端环境中的 `SYNC_KEY`。结束后运行 `kill "$BILI_SYNC_TEST_PID"`。

## 部署

在所选 Cloudflare 账号中新建 `bili-music-library` 数据库，核对 `wrangler.toml` 中绑定的是这个数据库，然后执行：

```sh
npx wrangler@4.166.0 d1 migrations apply DB --remote
npx wrangler@4.166.0 deploy
npx wrangler@4.166.0 secret put SYNC_KEY
```

密钥应由安全随机生成器创建，例如 `openssl rand -hex 32`，并保存在个人密码管理器里。
