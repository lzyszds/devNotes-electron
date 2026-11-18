# devNotes 更新中转（Cloudflare Worker）

私有仓库的 Release 对匿名请求一律 404，`electron-updater` 因此拉不到 `latest*.yml` 和安装包。
这个 Worker 在服务端持有一个**只读** GitHub Token，把更新资源通过公开域名转发出去：
源码与仓库保持私有，对外只暴露「这个应用有更新」以及安装包文件本身。

## 路由约定

`autoUpdater` 的 feed 地址就是这个 Worker 的根路径，资源按文件名直接命中：

| 客户端请求 | Worker 转发到 |
| --- | --- |
| `/latest.yml`、`/latest-mac.yml` | 最新已发布 Release 的 `releases/latest`（60s 边缘缓存） |
| `/devNotes-2.3.4.dmg`、`/devNotes-2.3.4.exe` | tag 由文件名解析为 `v2.3.4`，直连 `releases/download/v2.3.4/...` |
| `/devNotes-2.3.4.dmg.blockmap` | 同上，透传 `Range` 以支持差量更新 |

带版本号的文件名自带 tag，不走 `releases/latest`，所以差量更新的分块请求不会额外消耗 GitHub API 配额；
只有两份清单文件需要一次 API 查询，并且被 Cloudflare 边缘缓存。

## 首次部署

```bash
# 1. 创建只读 Token：GitHub → Settings → Developer settings → Fine-grained tokens
#    只勾选本仓库，权限选 Contents: Read-only
cd cloudflare/update-worker

# 2. 写入 Token（不会落盘，只存在 Cloudflare Secret 里）
npx wrangler secret put GITHUB_TOKEN

# 3. 部署（wrangler.jsonc 里已声明自定义域名 update.lzyszds.cn）
npx wrangler deploy
```

`wrangler.jsonc` 的 `routes` 使用 `custom_domain`：Cloudflare 会自动创建
`update.lzyszds.cn → devnotes-update` 的代理 DNS 记录并签发证书。
前提是 `lzyszds.cn` 这个 zone 已经托管在同一个 Cloudflare 账号下
（当前它的 NS 在阿里云 `vip1/vip2.alidns.com`，需要先在 Cloudflare 添加站点并到阿里云改成
Cloudflare 给的两条 NS）。

## 本地验证

```bash
npx wrangler dev       # 起在 http://localhost:8787
curl -i http://localhost:8787/latest-mac.yml
curl -i http://localhost:8787/devNotes-2.3.4.dmg -H 'Range: bytes=0-1023'   # 应返回 206
```

## 客户端

`electron/updater.ts` 里通过 `DEVNOTES_UPDATE_FEED` 覆盖默认的 GitHub provider；
未设置时回退到 GitHub（公开仓库可直接用），设置了就指向这个 Worker。
填的地址只写到 host，**不要带路径**：electron-updater 会把 `latest-*.yml` 拼在基址后面。
