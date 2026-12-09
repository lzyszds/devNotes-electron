# devNotes UI 统一标准与全仓一体化执行计划

> **制定原则**：以当前主界面（`DashboardLayout` 暖灰壳体 + `NotesSidebar` 列表风格 + `ToolShell` / `ToolKit` + `SettingsPrimitives` + `Select.tsx`）确立全站**唯一 UI 标准**，通过 **shadcn `Resizable` + 统一基础组件 + 统一侧栏规范**，将智聊、笔记、代码、工具箱、翻译、日历、行情与独立小窗彻底收口为同一个产品。

---

## 第一部分：devNotes UI 设计标准（基准规范）

### 1. 色彩体系（Notion 极简暖灰阶，禁止冷蓝灰与自造色板）

项目中 `tailwind.config.js` 已内置 `warm.*` 语义色阶，全站所有界面严格只使用以下表面与文字色（**禁用 `slate-*`、`zinc-*`、`sky-*`、`brand-*` 旧青蓝、`#CBD5E1`、`#2563EB`、`#0b4757`**）：

| 用途 | Token / 色值 | 适用位置 |
| --- | --- | --- |
| 外壳 / 一级导航 / 目录树底色 | `#F3F3F1` (`warm-sidebar`) | 顶部 Titlebar（44px）、最左窄导航（72px）、二级分类树 |
| 二级记录列表底色 | `#F9F9F8` (`warm-list`) | 笔记列表、代码列表、智聊会话列表、工具列表、电脑配置列表 |
| 主画布 / 卡片 / 输入框 / 选中态卡片 | `#FFFFFF` (`warm-canvas`) | 右侧主内容区、卡片正文、表单控件、列表选中项 |
| 卡片顶栏 / 底栏 / 列表悬浮底色 | `#FBFBFA` (`warm-tableHeader`) | `ToolCardHeader`、`ToolCardFooter`、设置行表悬浮态 |
| 胶囊容器 / 图标块 / 次级悬浮 | `#EAEAE7` / `#F3F3F1` | `Segmented` 底座、徽章底色、目录项选中底色 |
| 常规分割线与描边 | `#E6E6E3` (`warm-border`) | 卡片边框、40px 顶栏底边、控件边框、`Resizable` 分割线 |
| 弱分割线 | `#EAEAE7` (`warm-borderSubtle`) / `black/[0.06]` | 列表行内分割线、侧栏浅分割 |
| 主正文 / 标题 | `#191918` (`warm-text`) | 页面标题、卡片标题、输入正文、选中项文字 |
| 次要说明 / 辅助信息 | `#787774` (`warm-muted`) | `META` 说明文字、未选中图标、时间戳 |
| 占位符 / 极弱图标 | `#9A9996` / `#A8A8A2` | 输入框 `placeholder`、搜索图标 |
| 主交互炭黑（Brand Accent） | `#1C1C1C` (`warm-charcoal`) | 主按钮底色、激活态胶囊、焦点边框/焦点环、左侧导航指示条 |
| 语义状态色（仅用于圆点、标签、危险态） | `#22C55E` / `#F97316` / `#E11D48` | 在线绿点、警告橙点、删除/危险红字与确认态 |

> **功能色例外**：行情涨跌（红/绿）、日历事件分类圆点、语法高亮代码块属于**业务语义色**，可保留；但其外层容器、边框、背景、按钮必须遵循上述暖灰阶。

---

### 2. 空间骨架与尺寸节奏

全应用从外到内严格遵守四级固定节奏，消除「同一位置高度/边距/圆角各写各的」：

1. **应用级 Titlebar**：`h-11`（`44px`），背景 `#F3F3F1`，左区放窗口控制 + `⌘B` 折叠侧栏 + `⌥⌘D` 目录树 + 面包屑；右区放 `⌘K` 全局搜索触发条（`h-7 rounded-md`）。
2. **一级主导航 Rail**：固定 `w-[72px]`，背景 `#F3F3F1`，入口按钮 `rounded-xl`、左侧 `w-[6px] h-6 bg-[#1C1C1C]` 竖条指示激活态。
3. **二级侧栏 ↔ 主画布（引入 shadcn `Resizable` 统一接管）**：
   - 外框统一包裹在 `rounded-2xl` 容器内（`pb-2.5 pr-2.5`）。
   - **所有包含列表侧栏的模块**（笔记、智聊、代码片段、工具箱、电脑配置）全部采用同一套 `ResizablePanelGroup`，支持拖拽调节宽度 + `uiPrefsStore` 持久化 + `⌘B` 折叠/展开。
   - **侧栏内部统一标尺**：
     - 顶部工具条：统一 `h-11`（`44px`）`px-2.5`（彻底对齐，不再出现 `h-11` / `h-12` / `p-3` 混用）。
     - 二级目录树（可选展开）：默认 `208px`，背景 `#F3F3F1`，`border-r border-[#E6E6E3]`。
     - 三级列表区：默认 `288px`（可拖拽范围 `220px ~ 420px`），背景 `#F9F9F8`，`border-r border-[#E6E6E3]`。
     - 列表底栏（有统计/操作时）：统一 `h-9`（`36px`）`px-3 border-t border-[#E6E6E3]`。
4. **主画布工作区**：
   - 工具页 / 模块顶栏统一 `h-10`（`40px`），白底 `#FFFFFF` + `border-b border-[#E6E6E3]`（即 `ToolShell` 顶栏标准）。
   - 内容区内边距统一 `p-4`、`gap-4`。
   - **页面内双栏分屏**：统一基于 shadcn `Resizable`（替代现存手写 `SplitPane.tsx` 和翻译页手写 splitter）。

---

### 3. 字号、圆角与阴影标尺

| 类别 | 标准档位 | 禁止写法 |
| --- | --- | --- |
| **字号** | 顶栏/卡片标题 `12px` (`text-xs font-semibold/bold`)；正文/表单 `12.5px~13px`；次要标签 `11px`；计数器/角标 `10px font-mono tabular-nums` | 随意写 `13.5px`、`15px`、`16px` 卡片标题 |
| **圆角** | 迷你按钮/搜索条 `rounded-md` (6px)；表单控件/Select/主按钮 `rounded-[7px]`；列表卡片/分段器/小图标按钮 `rounded-lg` (8px)；浮层/弹窗 `rounded-[10px]`；内容大卡片 `rounded-xl` (12px) | 主按钮禁用 `rounded-full` / `rounded-2xl` / `rounded-[10px]` 混用 |
| **阴影** | 静态卡片 `shadow-xs`；选中态 `ring-1 ring-black/[0.08] shadow-xs`；浮层 `shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)]` | 禁止手写 `shadow-xl` / `shadow-brand-*` |

---

### 4. 核心控件唯一实现标准

| 控件类型 | 唯一标准组件 | 规范要点 |
| --- | --- | --- |
| **Button** | `@/components/ui/shadcn/button`（重整对齐 `ToolKit`） | `default` (`#1C1C1C` 白字)、`outline` (`#E6E6E3` 描边白底)、`ghost`、`destructive`。尺寸锁定：`xs` (`h-7 px-2.5 text-xs rounded-md`)、`sm` (`h-8 px-3.5 text-xs rounded-[7px]`)、`icon` (`h-7 w-7 rounded-lg`) |
| **Select** | `@/components/ui/Select` | 32px (`h-8`) / 28px (`h-7`)，7px 圆角，`#E6E6E3` 边框，`#1C1C1C` 聚焦环。**全站禁止出现裸 `<select>`** |
| **Popover / Picker** | `@/components/ui/shadcn/popover` | 模型选择、工具勾选、引用文档等复合选择器一律走 `Popover` 原语，共享 `rounded-[10px] border-[#E6E6E3] bg-white` 浮层壳 |
| **Input / Textarea** | `@/components/ui/shadcn/input` & `textarea`（对齐 `7px` 规范） | 表单输入 `h-8 rounded-[7px] border-[#E6E6E3] focus:border-[#1C1C1C]`；侧栏搜索框 `h-7 rounded-md bg-black/[0.035] focus:bg-white` |
| **Switch / Checkbox** | `@/components/ui/Switch` & `Checkbox` | 统一样式，配合 `12px` 标题 + `11px` 说明文字 |
| **Segmented** | `@/components/ui/ToolKit` (`Segmented`) | `p-0.5 rounded-lg bg-[#F3F3F1] border-[#E6E6E3]` + `#1C1C1C` 激活胶囊 |
| **Resizable** | `@/components/ui/shadcn/resizable`（新建） | 1px `#E6E6E3` 线 + hover/drag 居中胶囊把手，比例落 `uiPrefsStore` |
| **Card** | `ToolCard` / `ToolCardHeader` / `ToolCardFooter` | `rounded-xl border-[#E6E6E3]` + `40px` `#FBFBFA` 顶栏 + `32px` `#FBFBFA` 底栏 |
| **Confirm / Modal** | `@/components/ui/shadcn/dialog` & `alert-dialog` | **全站禁止使用 `window.confirm` / `window.alert`** |

---

## 第二部分：全仓现状差距盘点

| 模块 / 文件 | 当前偏离标准的问题 | 目标状态 |
| --- | --- | --- |
| `src/index.css` & `ToolKit.tsx` & `shadcn/button.tsx` | 三套按钮并存（`.tool-button-*` / `BTN` / `Button`），`.tool-input` 仍是 `rounded-[10px] border-slate-200` | 收口为统一的 `Button` / `Input` / `Textarea`，删除废弃 `.tool-button-*` 与 `slate` 表单类 |
| `src/components/layout/DashboardLayout.tsx` | 侧栏宽度硬编码 `288px`/`496px` 不可拖；`isAiChatActive` 强行把侧栏锁死为 `0`，顶栏折叠按钮报废 | 接入 shadcn `ResizablePanelGroup`，所有带列表的模块（含智聊）均支持拖拽调宽 + `⌘B` 折叠 |
| `src/components/modules/ai-chat/`（`AiChatTool.tsx`、`ModelPicker.tsx`、`AppToolsPicker.tsx`、`RefNotesPicker.tsx`） | 自建 `w-[268px]` 侧栏；大量 `zinc-*` 与 `#0b4757`；大圆角 `rounded-xl/2xl` 按钮与卡片；3 个手写定位浮层 | 侧栏融入统一 `WorkspaceSidebar` + `Resizable`；颜色全换暖灰炭黑；选择器迁移至 `Popover`；主区顶栏对齐 `ToolShell` `40px` 标准 |
| `NotesSidebar.tsx` & `SnippetsSidebar.tsx` | `NotesSidebar` / `SnippetsSidebar` 第 2 栏顶栏是 `h-12`，第 3 栏是 `h-11`；`NotesSidebar` 存在 3 处 `window.confirm` | 统一抽离/复用 `WorkspaceSidebar` 规范，顶栏对齐 `h-11`，`window.confirm` 迁到 `AlertDialog` |
| `src/components/ui/SplitPane.tsx` & `TextTranslateTool.tsx` | 手写指针拖动器，与 shadcn `Resizable` 体系不统一 | `SplitPane` 底层改为包裹 shadcn `Resizable`（保持原 props 与 `uiPrefsStore` 兼容），翻译页对齐同款把手与按钮 |
| 14 个工具页（`JsonFormatTool`、`JsonDiffTool`、`JsonI18nTool`、`QrCodeTool`、`ImageConvertTool`、`ImageBatchPanel`、`WebsocketTool`、`FileHashTool`、`TimestampTool`、`DataConvertTool`、`RegexpTool`、`PasswordTool`、`EncodeTool`、`NetProbeTool`） | 混用 `slate-*`、`brand-*`、`.tool-button-*` | 全部迁至 `Button` + `ToolKit` + 暖灰 Token |
| `CalendarTool.tsx` & `MarketBoard.tsx` & `ReportRenderer.tsx` | 使用原生 `<select>`；日历用冷蓝灰 `#475569 / #CBD5E1 / #2563EB`；行情用 `zinc-*` | 原生 `<select>` 全换 `Select`；外框、面板、按钮统一到暖灰炭黑（保留业务语义色） |
| `ClipboardPanel.tsx` & `ScratchpadApp.tsx` | 独立窗口仍使用 `slate-*` / `sky-*` | 对齐主应用的暖灰阶表面与按钮控件 |

---

## 第三部分：分阶段执行计划（Checklist）

> 说明：严格按阶段顺序推进，每完成一个阶段执行 `npx tsc --noEmit -p tsconfig.json` 与 `BUILD_TARGET=capacitor npx vite` / 桌面端截图走查。

### Phase 1：基础设计系统与 shadcn `Resizable` 底座搭建
**目标**：建立唯一可信的基础组件库与 CSS Token，不改业务布局逻辑。

- [x] **1.1 安装依赖并生成 `Resizable` 原语**
  - 安装 `react-resizable-panels`
  - 新增 `src/components/ui/shadcn/resizable.tsx`（`ResizablePanelGroup`、`ResizablePanel`、`ResizableHandle`），定制暖灰 `1px` 分割线与居中胶囊拖拽把手（支持拖拽百分比微提示）。
- [x] **1.2 收口 CSS Token 与 shadcn 基础变量（`src/index.css`）**
  - 梳理 `:root` 变量，让 `--background`、`--foreground`、`--border`、`--muted`、`--primary` 直接对应 `#FFFFFF`、`#191918`、`#E6E6E3`、`#F3F3F1`、`#1C1C1C`，消除 shadcn 变量（纯冷灰）与 `warm.*`（暖灰）的色差。
- [x] **1.3 统一基础交互件**
  - 对齐 `src/components/ui/shadcn/button.tsx`（补充 `xs` `h-7` / `sm` `h-8` / `icon-sm` `h-7 w-7`，采用 `rounded-[7px]` / `rounded-md`）。
  - 对齐 `src/components/ui/shadcn/input.tsx` 与 `textarea.tsx`（`h-8 rounded-[7px] border-[#E6E6E3] focus-visible:border-[#1C1C1C]`）。
  - 让 `ToolKit.tsx` 的 `BTN` / `buttonClass` 底层复用同一套 Button 规范，避免双套类名漂移。
  - 新增通用确认弹窗辅助组件（基于 `src/components/ui/shadcn/alert-dialog.tsx`），替代 `window.confirm`。
  - 检查并导出到 `src/components/ui/index.ts`。
- [x] **1.4 验证**：`npx tsc --noEmit -p tsconfig.json` 通过。

---

### Phase 2：全局 `Resizable` 壳体与 `WorkspaceSidebar` 统一（对齐「左侧栏 ↔ 右侧内容」）
**目标**：彻底打通外层可调分栏，让所有侧栏长成同一个体系。

- [x] **2.1 扩展 `uiPrefsStore.ts`**
  - 新增全局侧栏宽度持久化字段（如 `workspaceSidebarPx` 或按面板 ratio 存储）及重置方法，供 `SettingsModal` 的 `onResetSidebarWidth` 与 `Resizable` 共用。
- [x] **2.2 改造 `DashboardLayout.tsx` 为 `ResizablePanelGroup`**
  - 将 `sidebarWidth` 固定像素容器替换为 `ResizablePanelGroup`（左侧二级侧栏 `ResizablePanel` + `ResizableHandle` + 右侧 `<main>` `ResizablePanel`）。
  - 保留双栏（目录树 + 列表）展开/收起能力，支持 `⌘B` 调用 panel API 折叠/展开；同时支持用户直接拖拽调节「列表栏 ↔ 主内容区」比例。
  - 移除硬编码对 `isAiChatActive` 的侧栏禁用限制，使智聊纳入统一的左侧栏管控。
- [x] **2.3 抽象统一侧栏骨架组件（如 `src/components/layout/WorkspaceSidebar.tsx`）**
  - 统一规范：可选二级分类树（`#F3F3F1`，`h-11` 顶栏）+ 三级列表栏（`#F9F9F8`，`h-11` 搜索/新建头 + `p-1.5` 列表区 + 可选 `h-9` 底栏）。
  - 将 `NotesSidebar.tsx`、`SnippetsSidebar.tsx`、工具箱侧栏、电脑配置侧栏迁入该规范，修复 `NotesSidebar`/`SnippetsSidebar` 中 `h-12` 与 `h-11` 高度不齐的问题；清理 `NotesSidebar.tsx` 的 3 处 `window.confirm`。
- [x] **2.4 统一内部双栏 `SplitPane.tsx`**
  - 将 `SplitPane.tsx` 内部实现迁移到 shadcn `Resizable`（保持 `storageKey` 兼容 `uiPrefsStore.splitRatios`），移动端 `< md` 自动退化为上下排列。
- [x] **2.5 验证**：验证笔记、代码、工具箱、电脑配置在拖拽分栏、`⌘B` 折叠、`⌥⌘D` 展开目录树时无跳变、无裁剪。

---

### Phase 3：智聊模块（`ai-chat`）全面对齐主设计（解决核心割裂感）
**目标**：让智聊与笔记在侧栏、控件、浮层、顶栏、配色上完全一致。

- [x] **3.1 智聊左侧栏接入全局 `WorkspaceSidebar` + `Resizable`**
  - 将 `AiChatTool.tsx` 内部写死的 `w-[268px]` 会话侧栏拆出为 `AiChatSidebar.tsx`，接入 `DashboardLayout` 的 `ResizablePanel` 体系：
    - `⌘B` 可折叠/展开智聊会话列表；
    - 拖拽 `ResizableHandle` 可自由调节「会话列表 ↔ 对话主区」比例；
    - 顶部搜索框 + `+ 新对话` 按钮使用与笔记页完全一致的 `h-11` 头部、`h-7` 搜索框和 `#1C1C1C` 按钮；
    - 分类切换改用 `Segmented`（`全部` / `预设助手` / `收藏`），列表卡片改用 `bg-white ring-1 ring-black/[0.08] shadow-xs rounded-lg`；
    - 底部信息条对齐 `h-9 border-t border-[#E6E6E3]`。
- [x] **3.2 智聊主区与输入台暖灰化**
  - 清理 `AiChatTool.tsx`、`ChatThreadView.tsx`、`ChatComposerExtras.tsx` 中的 `zinc-*` 与 `#0b4757`（替换为 `#FFFFFF` / `#FBFBFA` / `#F3F3F1` / `#E6E6E3` / `#191918` / `#1C1C1C`）。
  - 非空会话顶栏对齐 `ToolShell` 的 `h-10 border-b border-[#E6E6E3]` 规范，右侧导出/清空按钮统一用标准 `Button`（`ghost` / `xs`）。
  - 空状态预设卡片与快捷提问胶囊对齐暖灰阶 `border-[#E6E6E3] hover:bg-[#F3F3F1]`。
- [x] **3.3 智聊输入台 3 个选择器迁入 `Popover`**
  - 重构 `ModelPicker.tsx`、`AppToolsPicker.tsx`、`RefNotesPicker.tsx`：
    - 底层改用 `@/components/ui/shadcn/popover`（`side="top"`、`align="start"`）；
    - 移除手写的 `document.addEventListener('mousedown')`；
    - 面板统一 `rounded-[10px] border-[#E6E6E3] bg-white shadow-[0_20px_50px_-12px_rgba(25,25,24,0.16)]`。
- [x] **3.4 验证**：对比「笔记页」与「智聊页」截图，确认左右边线、顶栏高度、侧栏宽度/拖拽、按钮圆角、搜索框风格完全统一。

---

### Phase 4：工具箱 14 个存量工具页 + 翻译页迁移
**目标**：清零所有旧版 `slate-*`、`brand-*` 与 `.tool-button-*`。

- [x] **4.1 迁移第一批编码/数据工具**
  - `JsonFormatTool.tsx`、`JsonDiffTool.tsx`、`JsonI18nTool.tsx`、`DataConvertTool.tsx`、`EncodeTool.tsx`、`FileHashTool.tsx`、`TimestampTool.tsx`
- [x] **4.2 迁移第二批开发/图像/网络工具**
  - `QrCodeTool.tsx`、`ImageConvertTool.tsx`、`ImageBatchPanel.tsx`、`WebsocketTool.tsx`、`RegexpTool.tsx`、`PasswordTool.tsx`、`NetProbeTool.tsx`
- [x] **4.3 迁移翻译中心**
  - `TextTranslateTool.tsx` 与 `OcrProgressBar.tsx`：替换 `.tool-button-*` 与 `slate-*`，双语分栏改用统一 `Resizable` 封装。
- [x] **4.4 删除废弃样式**
  - 确认全仓引用清零后，从 `src/index.css` 删除 `.tool-button-primary`、`.tool-button-secondary`、`.tool-button-accent`、`.tool-input`、`.tool-textarea`、`.tool-label`、`.tool-chip` 等历史遗留类。

---

### Phase 5：独立模块（日历 / 行情）与独立小窗（剪贴板 / 草稿纸）收敛
**目标**：消灭最后一批「原生 `<select>` + 自成体系配色」。

- [x] **5.1 `CalendarTool.tsx`**
  - 4 处原生 `<select>` 全部替换为 `@/components/ui/Select`。
  - 剥离 `#475569`、`#CBD5E1`、`#2563EB`、`#1E293B` 等冷蓝灰色值，外框/表单/按钮统一到暖灰炭黑体系（保留日程颜色标签）。
- [x] **5.2 `MarketBoard.tsx` & `ReportRenderer.tsx` & `MarketBoardTables.tsx`**
  - 价格预警原生 `<select>` 替换为 `Select`。
  - 将外层面板、标签、按钮中的 `zinc-*` 收口至暖灰阶（保留涨跌红绿功能色）。
  - 侧栏/详情区域评估接入 `Resizable` 以支持比例调节。
- [x] **5.3 独立小窗统一**
  - `src/components/clipboard/ClipboardPanel.tsx` 与 `src/components/scratch/ScratchpadApp.tsx`：清理 `slate-*` / `sky-*`，对齐主窗体的 `#FFFFFF` / `#FBFBFA` / `#E6E6E3` / `#191918` 规范。

---

### Phase 6：防回退护栏与整体验收
**目标**：保证后续开发不会再长出第四套样式。

- [x] **6.1 写入工程约束到 `AGENTS.md`**
  - 明确规定：
    1. 禁止新增原生 `<select>`、`window.confirm`、以及用于结构/表面/文字的 `slate-*`、`zinc-*`、`sky-*`；
    2. 按钮、下拉、弹窗、浮层、双栏分屏必须从 `@/components/ui` 取用（`Button`、`Select`、`Popover`、`Dialog`/`AlertDialog`、`Resizable`、`ToolShell`、`ToolCard`）。
- [x] **6.2 全局静态扫描**
  - `grep` 确认 `src/components/` 下无残留 `<select`、`window.confirm`、`.tool-button-`、`slate-`、`zinc-`。
  - 执行 `npx tsc --noEmit -p tsconfig.json` 与 `npx vite build`。
- [x] **6.3 逐模块视觉走查**
  - 逐一检查：笔记、智聊、翻译、代码片段、电脑配置、行情、工具箱（含局域网互传/JSON/二维码/WS）、日历、设置弹窗、剪贴板小窗、草稿纸小窗，确认拖拽 `Resizable`、按钮高度圆角、下拉浮层样式高度统一。

---

### 现状：展示页 + 门禁

文字约束挡不住新增组件，所以补了两道硬的：

- **展示页**：左栏「设计」入口（路由 `design-system`，`src/components/design-system/`）。所有标准组件按分组渲染真实效果，并标注唯一导入路径。新增组件必须登记 `registry.ts` 并在对应分组渲染。
- **门禁**：`npm run check:ui`（`scripts/check-ui.mjs`）。核对组件登记，拦截原生 `<select>`、`window.confirm`、冷灰色阶与已废弃的 `.tool-*` 类，违规直接失败。

约定写在 `AGENTS.md` 六·二。设置页的 `SettingsPrimitives` 与 `proxy/motion`、`motion-lab` 的动效组件暂未收编，门禁只统计不拦截。
