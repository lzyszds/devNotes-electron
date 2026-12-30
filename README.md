# devNotes

面向开发者的多合一桌面工作台，基于 **Electron + React + TypeScript + Tailwind CSS + Vite** 构建，同时支持 Web 预览与 Capacitor Android 移动端构建。

将日常高频使用的本地笔记、AI 智聊、在线翻译、代码片段、系统/网络诊断、开发工具箱与端到端加密云备份整合在一个冷白毛玻璃风格（`tactile-ui`）的桌面应用中。

---

## 核心模块

### 独立工作区模块

| 模块 | 说明 |
|------|------|
| Markdown 笔记 | 本地笔记管理与编辑，支持双栏编辑与所见即所得两种内核切换、大纲导航与全文搜索 |
| 智聊（AI Chat） | 多轮对话、深度思考展示、预设专家、流式输出、应用工具调用与一键插回笔记 |
| 文本翻译 | 支持中英日韩等 20 种语言互译、自动语种检测、首字延迟测速与思考模式关闭 |
| 代码片段库 | 常用命令与配置模板收藏、标签筛选、快速搜索与一键复制 |
| 日历 | 公历/农历节假日、天气、事项提醒、久坐定时提醒、大小周记录与老黄历 |
| 电脑配置套件 | 聚合硬件配置检测、开发环境检查（Git/Node/Python/Java/Docker）、网络测速（Speedtest CLI）、网络探测（Ping/TCP/HTTP）与端口占用排查 |
| 代理工作台 | 内置 sing-box 代理核心管理、订阅导入、策略组切换、节点测速与实时流量/请求日志 |
| 合约与股票 | 加密永续合约与股票自选行情看板 |
| 设计系统 | 内置全站标准组件清单（路由 `design-system`），集中展示全部基础与质感原子控件及唯一导入路径 |

### 开发者工具箱

- **开发工具**：JSON 工具箱（美化 / 压缩 / 排序 / 双栏比对 / 多语言翻译三合一）、WebSocket 测试、正则公式、HMAC-SHA256 签名工具、IP 地址与泄漏检测
- **编解码与数据**：URL / Base64 / Unicode 等万能编解码、时间戳互转、文件哈希校验（MD5 / SHA）、数据互转沙箱（JSON / YAML / TOML / CSV / `.env` / URL Query）
- **图像与设计**：二维码生成与识别解码、图片格式转换与压缩（PNG / JPEG / WebP、批量处理、多倍图 ZIP、Favicon）、CSS 颜色转换与 Box-Shadow 生成器
- **效率与计算**：局域网互传（固定端口 + 持久化令牌扫码双向互传图片/文件/文字）、常驻置顶草稿纸、随机密码生成、进制与位运算（含 IEEE 754 解析）

### 系统能力

- **多渠道 AI 配置**：支持预设服务商（硅基流动、OpenAI、NVIDIA NIM、Ollama）与多个自定义 OpenAI 兼容网关，独立保存 Key、自动拉取与缓存可见模型清单。
- **端到端加密云备份**：基于自有 Cloudflare Worker + KV，使用 AES-256-GCM 加密同步本地数据与配置。
- **原生桌面体验**：系统托盘、全局唤醒快捷键、截图 OCR、自定义快捷键录制、自动更新。

---

## 技术栈

- **框架与构建**：Electron 45、React 19、TypeScript、Vite 8、Capacitor 8（Android）
- **样式与动效**：Tailwind CSS v4、`tactile-ui`（冷白毛玻璃 + 靛蓝主色 `#3B5BD9` / 马卡龙双主题）、Framer Motion、Radix UI
- **编辑器与数据**：Cherry Markdown、Milkdown、CodeMirror、Shiki、Mermaid、TanStack Query / Table / Virtual

---

## 目录结构

```text
devNotes-electron/
├── electron/                     # Electron 主进程（窗口、托盘、快捷键、IPC、代理、局域网互传）
│   ├── main.ts                   # 主进程入口
│   ├── preload.ts                # 渲染层安全桥接
│   ├── lanTransfer.ts            # 局域网互传 HTTP 服务与持久化配对
│   └── proxy/                    # sing-box 代理核心与流量统计
├── src/
│   ├── main.tsx                  # 渲染层入口
│   ├── App.tsx                   # 路由与主应用壳
│   ├── glass.css / macaron.css   # 双主题设计令牌
│   ├── platform/                 # 平台适配层（electron / mobile / web）
│   ├── context/                  # 全局状态（NotesContext / TranslateContext 等）
│   ├── hooks/                    # 通用 hooks
│   ├── types/                    # 模块与工具注册表（src/types/index.ts）
│   ├── utils/                    # 纯逻辑、事件总线、AI 渠道、翻译与云同步
│   └── components/
│       ├── layout/               # DashboardLayout、侧边栏骨架等
│       ├── modules/              # 独立工作区模块（notes / ai-chat / text-translate / snippets / market-board）
│       ├── tools/                # 开发者工具箱各子工具
│       ├── proxy/                # 代理工作台视图与组件
│       ├── settings/             # 全局设置 Bento 面板（AI 渠道、翻译接口、快捷键、云备份等）
│       ├── ui/                   # 全站唯一公共组件库（@/components/ui）
│       └── design-system/        # 设计系统清单（registry.ts）与展示页（sections/）
├── scripts/
│   ├── check-ui.mjs              # UI 门禁校验脚本（组件登记、禁原生控件、禁硬编码色阶）
│   ├── fetch-singbox.mjs         # 拉取代理内核
│   └── run-electron-builder.cjs  # Electron 打包脚本
├── index.html
├── vite.config.ts
└── package.json
```

---

## 本地开发与构建

### 环境要求

- Node.js 20+
- Bun

### 常用命令

```bash
# 安装依赖
bun install --frozen-lockfile

# 启动 Electron 桌面端开发模式
bun run dev

# 仅启动 Web 版开发调试（浏览器直接访问，无需拉起 Electron 窗口）
BUILD_TARGET=capacitor bunx vite

# TypeScript 类型检查
bunx tsc --noEmit -p tsconfig.json

# UI 规范门禁检查（校验组件登记、禁用原生 select / alert / 默认色阶等）
bun run check:ui

# 快速验证 Web 与 Electron 主进程构建
bunx vite build

# 完整桌面端打包（自动递增版本号并调用 electron-builder）
bun run build

# 仅打包不生成安装包（调试打包产物）
bun run build:dir

# Capacitor Android 移动端构建与同步
bun run build:mobile
bun run cap:sync
```

---

## 组件与扩展规范

1. **新增工具 / 模块**：在 `src/types/index.ts` 的 `tools` 或 `standaloneModules` 中登记元数据，在对应目录下实现组件并接入 `DashboardLayout` 渲染映射。
2. **复用标准组件**：所有通用按钮、输入框、下拉框、弹窗、确认框、开关、分段器与质感原子控件统一从 `@/components/ui` 导入；新增公共组件需同步登记至 `src/components/design-system/registry.ts` 并在展示页渲染真实效果，改动后执行 `bun run check:ui` 确认零违规。

---

## 许可证

MIT License
