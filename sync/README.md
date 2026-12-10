# 音乐库同步

用独立的 Cloudflare Worker 和 D1 数据库保存个人收藏、歌单和最近播放。首次创建个人账号时用原来的 64 字符同步密钥或独立的一次性授权码授权；之后各设备用账号密码登录，获得独立的 90 天滚动会话。密码以带随机盐的 PBKDF2-SHA-256 哈希保存。旧版本继续接受原同步密钥，保证设备升级期间仍可同步。

## API

- `GET /api/library` 返回 `{ revision, library }`。初始值为 `{ "revision": 0, "library": null }`。
- `PUT /api/library` 提交同样的结构，`revision` 必须是客户端读到的版本。成功返回新版本。版本冲突返回 409 和当前服务端快照，便于客户端处理两端改动。
- 音乐库为 `{ favorites: Track[], playlists: { id, name, tracks: Track[] }[], history: Track[] }`。`Track` 包含字符串字段 `bvid`、`title`、`artist`、`duration`、`cover`，其中封面、时长和作者可以为空。
- 总请求体上限 1 MiB，收藏 300 条、歌单 30 个、每个歌单 100 条、历史 100 条。API 只保存上述字段。
- `GET /api/account/status` 返回是否已创建个人账号。
- `POST /api/account/setup` 需原同步密钥或独立的 `ACCOUNT_SETUP_KEY`，提交账号与至少 12 位密码，只允许创建一次。独立授权码适用于旧设备未保存同步密钥的情况；账号创建后即使授权码仍存在，也无法再次创建账号。
- `POST /api/account/login` 返回设备会话；`POST /api/account/logout` 仅撤销当前设备会话。登录入口按来源限速。
- `POST /api/account/password` 只接受有效设备会话，可设置 12–128 位新密码；原密码无法从服务端读取。改密码不会删除曲库或结束现有设备会话。

## 本地验证

在本目录用 Wrangler 启动一个新的本地实例，确保数据库没有此前的测试数据。以下临时密钥只用于本地测试，不适用于线上。

```sh
export SYNC_KEY="$(openssl rand -hex 32)"
export ACCOUNT_SETUP_KEY="$(openssl rand -hex 32)"
export BILI_SYNC_TEST_STATE="$(mktemp -d)"
npx wrangler@4.166.0 d1 migrations apply DB --local --persist-to "$BILI_SYNC_TEST_STATE"
npx wrangler@4.166.0 dev --local --port 8792 --persist-to "$BILI_SYNC_TEST_STATE" --var "SYNC_KEY:$SYNC_KEY" --var "ACCOUNT_SETUP_KEY:$ACCOUNT_SETUP_KEY" &
BILI_SYNC_TEST_PID=$!
```

等 Wrangler 提示本地服务已就绪，运行 `node smoke.mjs`。测试只读写 `127.0.0.1:8792`，使用同一个终端环境中的 `SYNC_KEY`。结束后运行 `kill "$BILI_SYNC_TEST_PID"`。

## 部署

初次部署时在所选 Cloudflare 账号中新建 `bili-music-library` 数据库。升级现有服务时保留原数据库及 `SYNC_KEY`，先备份数据库并应用新增迁移，再部署 Worker：

```sh
npx wrangler@4.166.0 d1 migrations apply DB --remote
npx wrangler@4.166.0 deploy
```

仅首次部署需要 `npx wrangler@4.166.0 secret put SYNC_KEY`。密钥应由安全随机生成器创建，例如 `openssl rand -hex 32`，并保存在个人密码管理器里。升级时不要覆盖旧密钥或旧曲库。

如果旧设备没有保存同步密钥，可另设 `ACCOUNT_SETUP_KEY`（独立的 64 位十六进制随机值）用于首次建号。不要覆盖 `SYNC_KEY`；将授权码安全交给用户，建号后可删除 `ACCOUNT_SETUP_KEY` Secret。
