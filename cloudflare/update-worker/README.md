# devNotes 更新中转（Cloudflare Worker）

私有仓库的 Release 对匿名请求一律 404，`electron-updater` 因此拉不到 `latest*.yml` 和安装包。
这个 Worker 在服务端持有一个**只读** GitHub Token，把更新资源通过公开域名转发出去：
源码与仓库保持私有，对外只暴露「这个应用有更新」以及安装包文件本身。

> 线上地址：`https://update.lzyszds.cn`（自定义域名已绑定，Cloudflare 自动签发证书）

## 路由约定

`autoUpdater` 的 feed 地址就是这个 Worker 的根路径，资源按文件名直接命中：

| 客户端请求 | Worker 转发到 |
| --- | --- |
| `/latest.yml`、`/latest-mac.yml` | 最新已发布 Release 的 `releases/latest`（60s 边缘缓存） |
| `/devNotes-2.3.4.dmg`、`/devNotes-2.3.4.exe` | tag 由文件名解析为 `v2.3.4`，直连 `releases/download/v2.3.4/...` |
| `/devNotes-2.3.4.dmg.blockmap` | 同上，透传 `Range` 以支持差量更新 |

带版本号的文件名自带 tag，不走 `releases/latest`，所以差量更新的分块请求不会额外消耗 GitHub API 配额；
只有两份清单文件需要一次 API 查询，并且被 Cloudflare 边缘缓存。

差量更新除了新版本的 blockmap，还会请求**用户当前版本**的 blockmap（如 `/devNotes-3.0.0.zip.blockmap`）。
文件名解析要兼容 `.zip.blockmap` 这类双扩展名，并按文件名自己的 tag 取资产；只按「最新版」找会让旧
blockmap 404，客户端随之退回整包下载。

## 首次部署 / 更新部署

本目录是独立的 npm 包（不影响主工程依赖）：

```bash
cd cloudflare/update-worker
npm install

# 1. 创建只读 Token：GitHub → Settings → Developer settings → Fine-grained tokens
#    只勾选 devNotes-electron 仓库，权限选 Contents: Read-only
npx wrangler secret put GITHUB_TOKEN

# 2. 部署（wrangler.jsonc 里已声明自定义域名 update.lzyszds.cn）
npm run deploy
```

改过 `wrangler.jsonc` 的 `vars` 后要重新生成类型：`npm run types`。

## 本地验证

```bash
npm run dev            # 起在 http://localhost:8787
curl -i http://localhost:8787/latest-mac.yml
curl -i http://localhost:8787/devNotes-2.3.4.dmg -H 'Range: bytes=0-1023'   # 应返回 206
```

## 客户端

`electron/updater.ts` 里通过 `DEVNOTES_UPDATE_FEED` 覆盖默认的 GitHub provider；
未设置时回退到 GitHub（公开仓库可直接用），设置了就指向这个 Worker。
填的地址只写到 host，**不要带路径**：electron-updater 会把 `latest-*.yml` 拼在基址后面。
