# 音乐库同步

用独立的 Cloudflare Worker 和 D1 数据库按账号保存收藏、歌单和最近播放。用户可注册账号，在手机和电脑登录同一账号，获得独立的 90 天滚动会话。密码以带随机盐的 PBKDF2-SHA-256 哈希保存。旧版单账号和曲库迁到账号 1，旧同步密钥仅能访问账号 1 的曲库。

## API

- `GET /api/library` 返回当前登录账号的 `{ revision, library }`。新账号初始值为 `{ "revision": 0, "library": null }`。
- `PUT /api/library` 提交同样的结构，`revision` 必须是客户端读到的版本。成功返回新版本。版本冲突返回 409 和当前服务端快照，便于客户端处理两端改动。
- 音乐库为 `{ favorites: Track[], playlists: { id, name, tracks: Track[] }[], history: Track[] }`。`Track` 包含字符串字段 `bvid`、`title`、`artist`、`duration`、`cover`，其中封面、时长和作者可以为空。
- 总请求体上限 1 MiB，收藏 300 条、歌单 30 个、每个歌单 100 条、历史 100 条。API 只保存上述字段。
- `POST /api/account/register` 使用 3–40 位账号名和 6–128 位密码注册，返回该设备的会话。账号名不区分大小写。
- `GET /api/account/status` 和 `POST /api/account/setup` 保留给旧版首次建号流程；`setup` 需要原同步密钥或 `ACCOUNT_SETUP_KEY`，只可设置账号 1 一次。
- `POST /api/account/login` 返回设备会话；`POST /api/account/logout` 仅撤销当前设备会话。登录入口按来源限速。
- `POST /api/account/password` 只接受有效设备会话，可设置 6–128 位新密码；原密码无法从服务端读取。改密码不会删除曲库或结束现有设备会话。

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

初次部署时在所选 Cloudflare 账号中新建 `bili-music-library` 数据库。升级现有服务时保留原数据库及 `SYNC_KEY`，先导出远端数据库备份，再应用 `0003_multi_account.sql` 并部署 Worker。迁移复制旧账号、曲库和会话，不删除旧表：

```sh
npx wrangler@4.166.0 d1 export DB --remote --output "$HOME/bili-music-library-backup.sql"
npx wrangler@4.166.0 d1 migrations apply DB --remote
npx wrangler@4.166.0 deploy
```

仅首次部署需要 `npx wrangler@4.166.0 secret put SYNC_KEY`。密钥应由安全随机生成器创建，例如 `openssl rand -hex 32`，并保存在个人密码管理器里。升级时不要覆盖旧密钥或旧曲库。

备份文件包含账号哈希和曲库，不要提交到 Git；完成后保存在私有位置。新用户直接注册，无需同步密钥。旧设备没有保存同步密钥且账号 1 尚未创建时，才需要 `ACCOUNT_SETUP_KEY`。
