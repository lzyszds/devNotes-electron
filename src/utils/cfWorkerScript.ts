/**
 * 部署到 Cloudflare 的 Worker 网关源码（单一源文件）。
 *
 * 为什么用 ?raw 内联：设置页要提供「一键复制脚本」，但脚本本身不能手抄第二份进
 * 客户端 —— 抄两份迟早漂移（界面里显示的和真正能跑的不是同一份）。
 * `cloudflare/sync-worker/src/index.js` 是唯一的真源，这里只读它的原始文本。
 * 只在渲染层读取，不进 Electron 主进程 / 预加载产物。
 */
import WORKER_SOURCE from '../../cloudflare/sync-worker/src/index.js?raw'

export const CLOUDFLARE_WORKER_SCRIPT: string = WORKER_SOURCE
