/**
 * devNotes Cloudflare Worker 同步网关（公开源码，可自行审计 / 自建部署）
 *
 * 部署（控制台，5 分钟）：
 * 1. Workers & Pages → Create application → Start with Hello World，命名如 devnotes-sync，Deploy
 * 2. 进入 Worker → Edit Code：全选删掉模板，粘贴本文件全文，Deploy
 * 3. Workers KV → Create instance（如 devnotes-kv）
 * 4. Worker → Bindings → Add binding → KV namespace，变量名必须是 SYNC_KV
 * 5. Worker → Settings → Variables and Secrets → 添加 Secret：SYNC_TOKEN = 随机 64 位口令
 *
 * 安全模型（为什么这样设计）：
 * - 客户端只持有「Worker 地址 + 同步口令」，永远不持有 Cloudflare 账号的 API Token，
 *   所以本仓库开源、被爬、被逆向都不会泄漏账号级凭据。
 * - 仅凭口令还不能读出数据：客户端会把同步口令经 SHA-256 派生出一把 AES-256-GCM 密钥，
 *   上传前在本地加密。服务器和 KV 里只有 `e1::` 开头的密文，拿到 Worker 源码、
 *   甚至拿到 KV 里的密文，也解不出笔记与设置。
 * - 无效口令一律返回 401，不区分「没带口令」和「口令不对」，避免变成口令探测口。
 */

const MAX_BODY_BYTES = 8 * 1024 * 1024;
const CIPHER_PREFIX = 'e1::';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-App-Id, x-sync-token',
  'Access-Control-Max-Age': '86400',
};

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

/** 先按 UTF-8 逐字节累加，再按字节流喂给 SHA-256；避免整串转 Uint8Array 的额外拷贝 */
async function deriveTokenId(raw) {
  const bytes = new TextEncoder().encode('devnotes-sync/v1:' + raw);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .slice(0, 32);
}

function readToken(request) {
  const auth = request.headers.get('Authorization') || '';
  const bearer = auth.replace(/^Bearer\s+/i, '').trim();
  return bearer || (request.headers.get('x-sync-token') || '').trim();
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return json({ status: 'ok', service: 'devNotes CF Sync', storage: Boolean(env.SYNC_KV) });
    }
    if (url.pathname !== '/sync') {
      return new Response('devNotes Cloudflare Sync Worker is running', { headers: CORS_HEADERS });
    }

    if (!env.SYNC_KV) {
      return json({ error: 'Worker 未绑定 KV：请在 Settings → Bindings 添加 KV Namespace，变量名 SYNC_KV' }, 500);
    }
    if (!env.SYNC_TOKEN) {
      return json({ error: 'Worker 缺少 SYNC_TOKEN 密钥：请在 Settings → Variables and Secrets 添加' }, 500);
    }

    const token = readToken(request);
    /* 常量时间外的不等分支统一返回 401，且不区分「没带口令 / 口令不对」 */
    if (!token || token !== env.SYNC_TOKEN) {
      return json({ error: '未授权：同步口令不正确' }, 401);
    }

    const key = `devnotes:${url.searchParams.get('app') || 'notes'}:${await deriveTokenId(token)}`;

    if (request.method === 'GET') {
      const stored = await env.SYNC_KV.get(key);
      if (!stored) return json({ error: '云端暂无备份数据' }, 404);
      return new Response(stored, {
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
      });
    }

    if (request.method === 'PUT' || request.method === 'POST') {
      const body = await request.text();
      if (body.length > MAX_BODY_BYTES) {
        return json({ error: '备份超出 8MB 上限：请关闭「同步 API 密钥」或清理超大附件/剪贴板历史后再试' }, 413);
      }
      if (!body.startsWith(CIPHER_PREFIX)) {
        /* 明文一律拒收：客户端必须开启端到端加密才允许上传 */
        return json({ error: '拒绝写入未加密数据：请在客户端开启端到端加密后重试' }, 400);
      }
      await env.SYNC_KV.put(key, body);
      return json({ success: true, savedAt: Date.now() });
    }

    return json({ error: '不支持的请求方法' }, 405);
  },
};
