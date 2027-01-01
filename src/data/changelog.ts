/*
 * 版本更新日志（内置数据源）。
 *
 * 为什么放源码里而不是每次去 GitHub Release 拉：仓库是私有的，匿名请求 Release 会 404；
 * 更新中转 Worker（cloudflare/update-worker）只透传更新清单与安装包，不提供发布说明。
 * 每次发版时把该版本的变动写成结构化条目追加在这里即可 —— 设置页与更新弹窗共用同一份数据。
 *
 * 约定：
 * - 版本号不带 v，按语义降序排列（最新的在最前面）；
 * - 每条 entry 用 tag 区分类型（新增 / 优化 / 修复），界面据此选徽章颜色；
 * - 文案用纯文字，不写 emoji。
 */

export type ChangelogTag = 'new' | 'improve' | 'fix'

export interface ChangelogEntry {
  tag: ChangelogTag
  text: string
}

export interface ChangelogRelease {
  version: string
  /** 发布日期，YYYY-MM-DD */
  date: string
  /** 一句话概括这个版本的重点 */
  summary: string
  entries: ChangelogEntry[]
}

export const CHANGELOG: ChangelogRelease[] = [
  {
    version: '3.5.8',
    date: '2027-01-01',
    summary: '修复 DNS 配置导致代理无法启动的问题',
    entries: [
      { tag: 'fix', text: '修复启用 NetBird 旁路并使用内部 DNS 时，代理启动或自动重启失败的问题。' },
      { tag: 'fix', text: '修复未配置主代理组时，境外 DNS 回退到直连导致代理无法启动的问题。' },
    ],
  },
  {
    version: '3.5.7',
    date: '2027-01-01',
    summary: '降低后台内存占用，优化截图、剪贴板和代理开关',
    entries: [
      { tag: 'improve', text: 'macOS 状态栏改用原生绘制，截图窗口闲置后释放大画布并保留预热，减少后台资源占用。' },
      { tag: 'improve', text: '剪贴板面板减少重复加载，优化长列表滚动和连续唤起速度。' },
      { tag: 'fix', text: '修复 macOS 状态栏菜单展开时无法截图或截图翻译的问题。' },
      { tag: 'fix', text: '代理停止时切换 TUN 增强模式只保存偏好，不再自动开启代理。' },
      { tag: 'improve', text: '加快代理启停，切换时立即显示进度并防止重复点击。' },
      { tag: 'new', text: '代理设置新增 NetBird 旁路，支持自动发现和手动配置直连网段、内部域名与 DNS。' },
    ],
  },
  {
    version: '3.5.6',
    date: '2026-12-30',
    summary: '优化截图选区界面的渲染性能',
    entries: [
      { tag: 'improve', text: '截图与录屏组件 electron-capture-kit 升级至 0.3.2，提升截图时拖动选区的流畅度。' },
    ],
  },
  {
    version: '3.5.5',
    date: '2026-12-30',
    summary: '修复 macOS 上的 Deskflow 安装问题，新增手动下载入口',
    entries: [
      { tag: 'fix', text: 'macOS 安装 Deskflow 时可查看并确认许可协议，解决下载完成后镜像挂载被取消的问题。' },
      { tag: 'new', text: '支持在浏览器中手动下载适配本机的 Deskflow 安装包，也可以复制下载链接。' },
      { tag: 'improve', text: '指定路径时，macOS 可直接选择 Deskflow.app，Windows 可选择解压后的 deskflow-core.exe。验证通过后保存路径，也可恢复自动检测。' },
    ],
  },
  {
    version: '3.5.4',
    date: '2026-12-29',
    summary: '内核直连下载、局域网短地址互传与四主题界面更新',
    entries: [
      { tag: 'fix', text: 'Deskflow 和 sing-box 改从更新域名直连下载，无需先开启代理；修复下载进度停在 5% 的问题。' },
      { tag: 'improve', text: '局域网互传只需输入 IP 和端口。同网设备可直接收发，请仅在可信网络使用。收到内容后默认不再自动复制。' },
      { tag: 'improve', text: '升级截图与录屏组件，接入 macOS 原生面板增强。' },
      { tag: 'improve', text: '统一工作台在四种主题下的外观，优化代理、智聊、笔记等页面的布局。' },
    ],
  },
  {
    version: '3.5.3',
    date: '2026-12-28',
    summary: '自 v3.5.2 以来的更新',
    entries: [
      { tag: 'fix', text: '支持热点直连、同子网 IP 优先与日志防卡顿' },
    ],
  },
  {
    version: '3.5.2',
    date: '2026-12-27',
    summary: '自 v3.5.1 以来的更新',
    entries: [
      { tag: 'improve', text: '截图与录屏模块迁移至 electron-capture-kit 独立包' },
      { tag: 'new', text: '支持按 IP 手动配对并优化局域网多网卡设备发现与连接' },
      { tag: 'fix', text: '修复一键加规则策略组 tag 匹配与路由目标容错' },
    ],
  },
  {
    version: '3.5.1',
    date: '2026-12-27',
    summary: '自 v3.5.0 以来的更新',
    entries: [
      { tag: 'new', text: '支持截图原位翻译并修复生产环境 OCR 引擎打包启动' },
      { tag: 'new', text: 'refactor to peer-to-peer model with multi-interface discovery and celestial topology UI' },
    ],
  },
  {
    version: '3.5.0',
    date: '2026-12-25',
    summary: '截图与录屏能力全面升级，新增滚动长截图、屏幕录制与 GIF 导出，并优化键鼠共享与代理配置',
    entries: [
      { tag: 'new', text: '新增区域录屏、GIF 编码导出与录屏预览窗口' },
      { tag: 'new', text: '新增滚动长截图（支持手动与自动拼接）与流式 OCR 识别' },
      { tag: 'new', text: '新增键鼠共享系统服务管理与更多代理订阅格式解析' },
      { tag: 'improve', text: '重构截图胶囊工具栏、窗口吸附、原地 OCR 与桌面贴图体验' },
      { tag: 'improve', text: '优化剪贴板面板、拖拽上传交互与自动更新流程' },
    ],
  },
  {
    version: '3.4.11',
    date: '2026-12-24',
    summary: '自 v3.4.10 以来的更新',
    entries: [
      { tag: 'new', text: 'add annotated screenshot editor' },
    ],
  },
  {
    version: '3.4.10',
    date: '2026-12-24',
    summary: '自 v3.4.8 以来的更新',
    entries: [
      { tag: 'new', text: 'add Git workbench and desktop tooling updates' },
    ],
  },
  {
    version: '3.4.9',
    date: '2026-12-23',
    summary: '自 v3.4.8 以来的更新',
    entries: [
      { tag: 'new', text: 'add Git workbench and desktop tooling updates' },
    ],
  },
  {
    version: '3.4.8',
    date: '2026-12-23',
    summary: '自 v3.4.7 以来的更新',
    entries: [
      { tag: 'fix', text: '修复图片与文件剪贴板同步' },
    ],
  },
  {
    version: '3.4.7',
    date: '2026-12-23',
    summary: '自 v3.4.6 以来的更新',
    entries: [
      { tag: 'fix', text: '恢复跨机剪贴板同步' },
    ],
  },
  {
    version: '3.4.6',
    date: '2026-12-23',
    summary: '自 v3.4.5 以来的更新',
    entries: [
      { tag: 'fix', text: '修复跨机剪贴板同步链路' },
    ],
  },
  {
    version: '3.4.5',
    date: '2026-12-21',
    summary: '自 v3.4.4 以来的更新',
    entries: [
      { tag: 'new', text: 'Surge 风格 HTTP 204 双次热测与 DNS evaluate 直连防死锁' },
    ],
  },
  {
    version: '3.4.4',
    date: '2026-12-21',
    summary: '自 v3.4.3 以来的更新',
    entries: [
      { tag: 'new', text: '流式测速与错误详情、局域网剪贴板文件/图片同步、剪贴板编辑与悬停预览、腾讯云/火山翻译及并发容灾' },
    ],
  },
  {
    version: '3.4.3',
    date: '2026-12-20',
    summary: '自 v3.4.2 以来的更新',
    entries: [
      { tag: 'fix', text: '修复 macOS 系统代理备份与关闭还原逻辑' },
    ],
  },
  {
    version: '3.4.2',
    date: '2026-12-18',
    summary: '自 v3.4.1 以来的更新',
    entries: [
      { tag: 'new', text: '剪贴板面板与局域网互传卡片收纳，翻译页胶囊颜色调浅' },
    ],
  },
  {
    version: '3.4.1',
    date: '2026-12-18',
    summary: '自 v3.4.0 以来的更新',
    entries: [
      { tag: 'fix', text: 'Windows 部署脚本按 Deskflow 1.27 daemon 新配置拉起 core' },
    ],
  },
  {
    version: '3.4.0',
    date: '2026-12-18',
    summary: '自 v3.3.0 以来的更新',
    entries: [
      { tag: 'new', text: '代理登录自启、版本更新日志、翻译页液态药丸胶囊' },
    ],
  },
  {
    version: '3.3.0',
    date: '2026-12-15',
    summary: '代理开机自启、手机端代理与局域网互传升级',
    entries: [
      { tag: 'new', text: '代理支持登录时自动开启：在「网络代理 → 设置日志 → 启动行为」打开后，devNotes 随系统启动会自动拉起内核' },
      { tag: 'new', text: '新增版本更新日志，可在「设置 → 通用与保存」或检查更新结果里查看每个版本的变更' },
      { tag: 'new', text: '手机端接入 Android 原生 sing-box VPN 代理核心，代理入口移到首页首位' },
      { tag: 'new', text: '局域网互传新增手机端实时相机扫一扫，电脑端设备可备注与移除，手机端可改本机名称' },
      { tag: 'new', text: '新增 Deskflow 键鼠共享与局域网一键部署，子机可开机自动接管键鼠' },
      { tag: 'improve', text: 'TUN 提权后保留 setuid，开关不再反复要求密码；TUN 下接管系统 DNS，修复部分站点解析被污染' },
      { tag: 'improve', text: '更新中转支持多段 Range 合并流式转发，修复 Blockmap 差量更新 502 回退整包的问题' },
      { tag: 'improve', text: '工具页接入设计系统质感组件，JSON 多语言支持后台持久化与 ZIP 导出' },
      { tag: 'fix', text: '修复手机端代理开启后立刻退出的问题，兼容 hev-socks5-tunnel AAR 的 minSdkVersion 声明' },
      { tag: 'fix', text: '修复导入弹窗在移动端的溢出与紧凑胶囊样式，移动端布局与云同步密钥写入问题' },
    ],
  },
  {
    version: '3.2.1',
    date: '2026-12-08',
    summary: '马卡龙主题与代理工作台细节打磨',
    entries: [
      { tag: 'new', text: '新增马卡龙触感主题，保留毛玻璃与马卡龙两套外观' },
      { tag: 'new', text: '代理工作台按设计稿重做，流量统计、规则集与订阅管理更顺手' },
      { tag: 'improve', text: '底部胶囊 Toast 支持向上展开详情与一键复制' },
      { tag: 'fix', text: '消除切页白屏与入场动画重播，占位统一为暖白底' },
    ],
  },
  {
    version: '3.2.0',
    date: '2026-12-07',
    summary: '代理内核与订阅重构',
    entries: [
      { tag: 'new', text: '代理工作台子系统替换旧 proxyClient，支持 Profile、订阅、规则集与 TUN' },
      { tag: 'improve', text: 'sing-box 内核改为首次使用下载并缓存，订阅拉取兼容主流客户端 UA' },
      { tag: 'fix', text: '修复内核缓存路径、订阅 403 与规则集启动失败的问题' },
    ],
  },
]

const SEMVER = /^v?(\d+)\.(\d+)\.(\d+)$/

/** x.y.z / vX.Y.Z → 纯数字三元组；解析不了返回 null */
function parseVersion(input: string | null | undefined): [number, number, number] | null {
  const match = SEMVER.exec(String(input ?? '').trim())
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null
}

/** 版本号严格大于 current 的所有记录（按数据文件里的降序原样返回）。current 非法时返回空 */
export function releasesAfter(current: string | null | undefined): ChangelogRelease[] {
  const base = parseVersion(current)
  if (!base) return []
  return CHANGELOG.filter((release) => {
    const parsed = parseVersion(release.version)
    if (!parsed) return false
    for (let i = 0; i < 3; i++) {
      if (parsed[i] !== base[i]) return parsed[i] > base[i]
    }
    return false
  })
}
