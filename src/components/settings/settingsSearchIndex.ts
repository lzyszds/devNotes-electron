import type { SettingsSection } from "../modals/settingsSections";

export interface SettingsSearchEntry {
  id: string;
  section: SettingsSection;
  sectionLabel: string;
  label: string;
  description: string;
  keywords: string;
}

/**
 * 跨分区设置搜索索引。
 *
 * 设置面板按需懒挂载（visitedSections），若靠扫 DOM 文本只能搜到已经点开过的页面；
 * 这里把 7 个分区的设置条目统一登记一份静态索引，搜任意关键字都能命中并一键跳过去。
 */
export const SETTINGS_SEARCH_INDEX: SettingsSearchEntry[] = [
  // 通用与保存
  {
    id: "auto-save",
    section: "general",
    sectionLabel: "通用与保存",
    label: "自动保存",
    description: "停止编辑后自动写入本机磁盘；关闭时可按 ⌘S 手动保存",
    keywords: "自动保存 磁盘 写入 ⌘S",
  },
  {
    id: "auto-save-delay",
    section: "general",
    sectionLabel: "通用与保存",
    label: "写入延迟（自动保存间隔）",
    description: "停止编辑后等待多久写盘，继续打字则顺延",
    keywords: "保存间隔 延迟 毫秒 秒",
  },
  {
    id: "code-theme",
    section: "general",
    sectionLabel: "通用与保存",
    label: "代码块语法高亮",
    description: "正文笔记与代码片段统一使用的 Shiki 高亮配色",
    keywords: "代码 语法高亮 主题 shiki github one dark tokyo",
  },
  {
    id: "app-theme",
    section: "general",
    sectionLabel: "通用与保存",
    label: "外观主题",
    description: "在毛玻璃与马卡龙两套皮肤之间切换",
    keywords: "主题 皮肤 外观 毛玻璃 玻璃 马卡龙 触感 奶油 配色 换肤",
  },
  {
    id: "screenshot-style",
    section: "general",
    sectionLabel: "通用与保存",
    label: "截图样式",
    description: "设置原生截图默认圆角与是否输出阴影",
    keywords: "截图 圆角 阴影 保存 原生截屏 screenshot radius shadow",
  },
  {
    id: "auto-launch",
    section: "general",
    sectionLabel: "通用与保存",
    label: "开机自动启动",
    description: "登录系统时自动启动 devNotes，可选静默隐藏到后台托盘",
    keywords: "开机 自启 启动 登录项 后台 静默 startup login item autolaunch",
  },
  {
    id: "reset-sidebar",
    section: "general",
    sectionLabel: "通用与保存",
    label: "重置目录与列表宽度",
    description: "将二级目录栏与列表栏恢复为出厂默认比例",
    keywords: "重置 目录 宽度 侧栏 布局",
  },
  {
    id: "tray-status",
    section: "general",
    sectionLabel: "通用与保存",
    label: "启用托盘实时状态",
    description: "在系统菜单栏托盘旁实时显示内存占用、持仓盈亏或行情",
    keywords: "托盘 状态栏 内存 持仓 盈亏 行情 macOS",
  },
  {
    id: "tray-format",
    section: "general",
    sectionLabel: "通用与保存",
    label: "状态栏显示格式与轮询周期",
    description: "两行仪表、仅浮盈/净值/内存/行情及后台刷新频率",
    keywords: "两行仪表 状态栏文字 右键菜单 刷新频率 轮询",
  },
  {
    id: "app-update",
    section: "general",
    sectionLabel: "通用与保存",
    label: "关于与在线更新",
    description: "查看当前版本号并检查 GitHub Release Blockmap 差量更新",
    keywords: "版本 关于 更新 blockmap github release",
  },
  {
    id: "app-update-changelog",
    section: "general",
    sectionLabel: "通用与保存",
    label: "更新日志",
    description: "按版本查看新增、优化与修复，以及新版本带来了什么",
    keywords: "更新日志 更新记录 版本说明 新功能 改动 changelog whats new release notes",
  },

  // 快捷键
  {
    id: "shortcuts-global",
    section: "shortcuts",
    sectionLabel: "快捷键",
    label: "全局快捷键",
    description: "应用未聚焦时也能在系统任意处唤起 devNotes 或划词翻译",
    keywords: "全局 快捷键 唤醒 划词 录屏",
  },
  {
    id: "shortcuts-app",
    section: "shortcuts",
    sectionLabel: "快捷键",
    label: "应用内快捷键",
    description: "命令面板、侧栏切换、保存等窗口聚焦快捷键自定义与演示",
    keywords: "应用内 快捷键 命令面板 ⌘K ⌘B ⌘S 按键演示",
  },

  // 系统权限
  {
    id: "perm-accessibility",
    section: "permissions",
    sectionLabel: "系统权限",
    label: "辅助功能 (Accessibility)",
    description: "用于将剪贴板历史自动粘贴到其他应用",
    keywords: "辅助功能 权限 剪贴板 自动粘贴 系统设置",
  },
  {
    id: "perm-privacy",
    section: "permissions",
    sectionLabel: "系统权限",
    label: "按需授权承诺",
    description: "仅读取命令版本和路径，不后台扫描全盘",
    keywords: "隐私 按需授权 安全",
  },

  // 资源下载
  {
    id: "resource-sing-box",
    section: "resources",
    sectionLabel: "资源下载",
    label: "sing-box 代理内核",
    description: "查看内核是否已下载到本机、安装路径与大小，缺失时手动补齐",
    keywords: "资源 下载 插件 内核 sing-box 代理 缺失 未下载 重新下载 路径",
  },

  // AI 渠道
  {
    id: "ai-provider",
    section: "ai-channel",
    sectionLabel: "AI 渠道",
    label: "服务商渠道与自定义网关",
    description: "选择预设渠道或新增多个自定义 OpenAI 兼容网关",
    keywords: "AI 渠道 deepseek openai ollama 硅基流动 自定义",
  },
  {
    id: "ai-credentials",
    section: "ai-channel",
    sectionLabel: "AI 渠道",
    label: "Base URL、API Key 与默认模型",
    description: "各渠道独立保存连接凭据与默认主模型",
    keywords: "Base URL API Key 密钥 默认模型",
  },
  {
    id: "ai-models",
    section: "ai-channel",
    sectionLabel: "AI 渠道",
    label: "选择器可见模型",
    description: "勾选智聊模型选择器中展示的模型列表并控制按渠道分组",
    keywords: "模型清单 多选 拉取 刷新 按渠道分组",
  },

  // 翻译接口
  {
    id: "translate-engine",
    section: "translate-api",
    sectionLabel: "翻译接口",
    label: "翻译接口类型",
    description: "切换 OpenAI 兼容接口或自建 LibreTranslate 服务",
    keywords: "翻译 接口类型 OpenAI LibreTranslate",
  },
  {
    id: "translate-credentials",
    section: "translate-api",
    sectionLabel: "翻译接口",
    label: "翻译服务商预设、URL 与模型",
    description: "各预设独立记住 API Key，支持一键拉取模型并测首字延迟",
    keywords: "翻译 Base URL Key 模型 首字延迟 测试",
  },
  {
    id: "translate-thinking",
    section: "translate-api",
    sectionLabel: "翻译接口",
    label: "关闭思考模式",
    description: "跳过推理模型思维链直接出译文，并可选请求参数写法",
    keywords: "关闭思考 推理模型 enable_thinking chat_template_kwargs",
  },

  // 备份与恢复
  {
    id: "backup-actions",
    section: "backup",
    sectionLabel: "备份与恢复",
    label: "立即备份与拉取合并",
    description: "查看本地文档数、同步状态，手动上传快照或合并云端版本",
    keywords: "立即备份 拉取 合并 覆盖本地 云端 同步",
  },
  {
    id: "backup-worker",
    section: "backup",
    sectionLabel: "备份与恢复",
    label: "Cloudflare Worker 连接与同步口令",
    description: "Worker 地址、SYNC_TOKEN 钥匙串保存及 AES-256-GCM 加密设置",
    keywords: "Cloudflare Worker KV SYNC_TOKEN 钥匙串 密钥 加密",
  },
  {
    id: "backup-auto",
    section: "backup",
    sectionLabel: "备份与恢复",
    label: "自动化备份策略",
    description: "周期性自动备份频率、停笔后自动上传、启动时自动合流",
    keywords: "自动备份 频率 停笔 启动 合并",
  },
  {
    id: "backup-deploy",
    section: "backup",
    sectionLabel: "备份与恢复",
    label: "部署自己的 Cloudflare Worker",
    description: "3 分钟部署步骤指引与网关脚本复制",
    keywords: "部署 Worker 脚本 指引 复制",
  },

  // 语音朗读
  {
    id: "speech-voice",
    section: "speech",
    sectionLabel: "语音朗读",
    label: "系统朗读音色",
    description: "按语种挑选中英文操作系统内置语音引擎",
    keywords: "语音 朗读 音色 中文 英文",
  },
  {
    id: "speech-params",
    section: "speech",
    sectionLabel: "语音朗读",
    label: "语速、音调与音量",
    description: "调节朗读节奏与音量并实时试听效果",
    keywords: "语速 音调 音量 试听 恢复默认",
  },
];
