import {
  peekLegacyLocalJson,
  purgeLegacyLocalKeys,
} from '../store/migrateLocalKey'

/**
 * 阅读位置书签：记下「这篇里我读到哪了」，一篇可以有好几个。
 *
 * 存的是**锚点**而不是滚动像素（scrollTop）。滚动像素只在当时的窗口宽度、
 * 当时的缩放倍率下成立 —— 换个窗口、调一下倍率，甚至只是正文被编辑过几行，
 * 同一个 scrollTop 就落到别的段落上了。锚点描述的是「哪个标题往下多远」，
 * 这三件事都变不了它。
 */
export interface ReadingBookmark {
  /** 单条书签的标识，用于删除与定位 */
  id: string
  /** 所在章节的标题文本。位置对不上时（标题被改了）靠它兜底认领 */
  heading: string
  level: number
  /**
   * 从该标题顶部往下读了多少，0~1 之间的比例。
   * 用比例而不是绝对像素，正文在这一节里增删几行也不会整个偏掉。
   */
  offset: number
  /** 整篇的阅读进度 0~100，仅用于展示 */
  percent: number
  /** 用户写的备注，可空。同一节里的多条书签靠它区分 */
  note?: string
  /**
   * 这一块是正文里的第几个顶层块（0 起）。用来在正文左侧标出「这儿有书签」。
   *
   * 与 heading/offset 是一套双保险：序号定位快，但正文里插删段落会让它错位，
   * 所以配一个 blockText 做校验 —— 与 readingBookmark 里「下标 + 标题文本」同思路。
   * 老数据没有这两个字段，正文标记不显示，但跳转照旧可用（不依赖它们）。
   */
  blockIndex?: number
  /** 该块开头的若干字符，用来校验 blockIndex 是否还指向原来那一块 */
  blockText?: string
  /**
   * 创建/最后更新的时刻，云端合并时靠它判「哪台设备的这条更新」。
   *
   * 单独记一个而不复用 updatedAt —— 跟 folderMovedAt 同一个理由：
   * 记一次书签若推进 updatedAt，这篇会被顶到列表最前，还会白白触发一次内容合并。
   */
  at: number
}

export interface NoteItem {
  id: string
  title: string
  content: string
  createdAt: number
  updatedAt: number
  // 来源磁盘文件(通过文件关联/导入打开时记录,用于去重与磁盘更新检测)
  sourcePath?: string
  sourceMtime?: number
  /** 书签/置顶：为 true 时固定排在文档列表最前 */
  bookmarked?: boolean
  /** 所属文件夹，null/undefined 表示未分类 */
  folderId?: string | null
  /**
   * 归类最后一次变动的时刻，专供合并判定「哪边的归类更新」。
   *
   * 单独记一个而不复用 updatedAt —— 归类若推进 updatedAt 会把文档顶到列表最前，
   * 那是刻意避免的；没有它则合并只能盲选，远端拖进新文件夹的动作会丢失。
   */
  folderMovedAt?: number
  /**
   * 回收站标记：有值即视为已删除，只在回收站视图中出现。
   *
   * 复用 notes 数组而不是另开一个 trash 数组，是为了 Cloudflare 同步：
   * 上传时 toSyncPayload 会把回收站条目剥成「只留 id + deletedAt」的骨架，
   * 靠这个标记告诉别的设备「这篇已被删」，否则对面那份活着的旧副本会把它复活。
   * 若把回收站放到独立数组里，剔除动作就会连这个凭据一起丢掉。
   *
   * 正文本身不上传 —— 回收站按「本机保留即可」定位。
   */
  deletedAt?: number
  /**
   * 阅读位置书签，一篇可以有好几个。参与 Cloudflare 同步，按各自的 at 时间戳
   * 逐条合并（见 mergeNotes）。空数组或 undefined 都表示「这篇没记过位置」。
   */
  readingBookmarks?: ReadingBookmark[]
}

/** 知识库文件夹。参与 Cloudflare 合并，以 id 对齐、同名不算同一个（见 mergeFolders） */
export interface FolderItem {
  id: string
  name: string
  createdAt: number
  /** 重命名的时刻。合并时用它判「谁更新」，不参与侧栏排序 */
  updatedAt?: number
  /**
   * 删除墓碑。删文件夹不再是从数组里抹掉，而是打上这个标记 ——
   * 否则合并时无法区分「A 机删了它」和「B 机刚建的它」，
   * 删除动作会被另一台的旧副本当成新增又带回来。
   */
  deletedAt?: number
}

export interface NotesState {
  notes: NoteItem[]
  folders: FolderItem[]
  activeId: string | null
  /**
   * 整份状态最后一次落盘的时刻，由 saveNotesState / saveNotesStateSync 盖章。
   *
   * electron-store 与一次性 legacy peek 两份副本靠它判新旧。不能只看笔记的
   * updatedAt —— 彻底删除一篇笔记后它从数组里消失、文件夹改名写的是
   * folder.updatedAt、只加阅读书签写的是 bookmark.at，这些动作都不会让
   * 剩余笔记的 updatedAt 变大，旧口径会挑中那份「还留着已删笔记」的旧副本。
   */
  savedAt?: number
}

const STORE_KEY = 'fehelper-markdown-notes'
/** 仅供一次性迁移：peekLegacy / purgeLegacy，业务路径不再读写 */
const LEGACY_LOCAL_KEY = 'fehelper-markdown-notes'

/** 永久保留的默认样板笔记 id —— 绝不允许从列表删除，固定排在最底下 */
export const PERMANENT_SAMPLE_NOTE_ID = 'note_permanent_sample'

export const DEFAULT_CONTENT = `# ✨ Markdown 全特性与工具支持全景样板

欢迎使用现代 Markdown 工作台！本文档汇总了当前编辑器原生支持的**所有排版元素、快捷指令、格式化语法与开发工具特性**，方便您随时查阅与对照渲染效果。

[TOC]

---

## 一、 丰富排版与行内格式 (Typography)

* **粗体文本**：\`**加粗强调**\` ➔ **极客加粗文本**
* *斜体文本*：\`*斜体着重*\` ➔ *优雅倾斜字型*
* ~~删除线~~：\`~~删除线~~\` ➔ ~~已废弃或已完成任务~~
* <u>下划线</u>：\`<u>下划线</u>\` ➔ <u>重要重点提示</u>
* <mark>高亮标记</mark>：\`<mark>高亮文本</mark>\` ➔ <mark>醒目背景记号</mark>
* 上标与下标：\`x<sup>2</sup>\` ➔ x<sup>2</sup> + y<sup>2</sup> = r<sup>2</sup>；\`H<sub>2</sub>O\` ➔ H<sub>2</sub>O (水分子)
* 行内代码：\`\` \`const version = '2.0.0';\` \`\` ➔ \`const version = '2.0.0';\`（自动适配当前品牌主题色）
* 外部超链接：\`[devNotes 官方仓库](https://github.com)\` ➔ [devNotes 官方仓库](https://github.com)（点击可在系统外部浏览器中安全打开）

---

## 二、 交互式任务清单 (Task Lists / GFM)

支持鼠标直接点击切换完成状态，删除线伴随丝滑贝塞尔曲线划过：

- [x] 搭建现代流式分屏工作台布局与智能侧栏
- [x] 接入 Shiki 现代代码高亮引擎与 20 套深浅主题色板
- [x] 修复选中文本背景高亮与光标品牌色跟随
- [x] 支持 [TOC] 嵌入式目录大纲平滑跳转
- [x] 容器面板语法 ::: info 与手风琴折叠卡片 ::: accordion
- [ ] 接入多标签页快捷拖拽排序 (Tabs Drag & Drop)
- [ ] 支持本地 Markdown 批量导出为 PDF 与长图

---

## 三、 结构化多级列表 (Nested Lists)

### 1. 无序嵌套列表
* 核心工程架构
  * 前端基础设施
    * Vite 构建体系与 TailwindCSS 原子样式
    * Milkdown 所见即所得编辑引擎
  * 跨平台桌面端
    * Electron 主进程与 Preload 桥接安全隔离

### 2. 有序编号列表
1. 需求分析与架构评审
2. 交互原型与设计系统制定
3. 核心功能编码与模块测试
4. 打包分发与自动升级部署

---

## 四、 高级信息面板与容器语法 (Containers & Callouts)

同时支持两套主流语法，编辑器自动即时编译为高保真彩色卡片：

### 1. 容器块语法 (::: info / warning / tip / danger)

::: info 架构核心设计原则
工具的终极形态是“透明”——在开发者专注思考与创作时隐退于幕后，在需要辅助时一键触达。
:::

::: tip 生产力加速技巧
推荐使用 \`⌘K\` 唤出全局指令面板，可极速穿梭于各类开发小工具之间。
:::

::: warning 兼容性注意事项
在所见即所得模式下编辑时，系统会自动将扩展容器解析为标准结构，防止源码被误伤。
:::

::: danger 风险敏感操作
清空本地知识库快照属于不可逆行为，请提前在设置中配置 Cloudflare 云端同步。
:::

### 2. 手风琴折叠卡片 (::: accordion)

::: accordion 为什么选择多内核编辑器设计？
Milkdown（所见即所得）为日常写作与快速记录提供沉浸无干扰的排版视野；Cherry（双栏模式）为复杂语法精准排错与对照提供硬核支持。两者互为补充，自由切换。
:::

### 3. GitHub 标准 Alert 语法 (> [!NOTE])

> [!NOTE]
> **GitHub 官方标准**：在任何不支持扩展的纯文本环境中也能优雅降级为标准引用块。

> [!TIP]
> **最佳实践技巧**：推荐使用 \`⌘K\` 唤出全局指令面板，可极速穿梭于各类开发小工具之间。

> [!WARNING]
> **注意事项警告**：编辑含专有语法的历史文档时，请确保在标准 Markdown 规范下保存。

> [!CAUTION]
> **风险操作警示**：清空本地知识库快照属于不可逆行为，请提前在设置中配置 Cloudflare 云端同步。

### 4. 折叠内容用 ::: accordion

::: accordion 点这里展开（手风琴）
这里是折叠在面板内部的隐藏内容，支持存放较长的日志、排查记录或配置清单，保持笔记正文清爽整洁。
:::

---

## 五、 矢量图表与多维时间线 (Mermaid Diagrams & Timeline)

编辑器内置集成实时 Mermaid 矢量编译器，会自动将图表编译为高清矢量 SVG，并在右上角提供一键折叠/展开源码开关：

### 1. 架构流向流程图 (Flowchart)

\`\`\`mermaid
graph TD
    A[用户输入 Markdown] --> B{解析引擎判断}
    B -->|标准语法| C[Milkdown ProseMirror AST]
    B -->|代码块| D[Shiki 语法染色]
    B -->|图表/时间线| E[Mermaid 矢量编译器]
    C --> F[高保真交互画布]
    D --> F
    E --> F
\`\`\`

### 2. 交互式时序图 (Sequence Diagram)

\`\`\`mermaid
sequenceDiagram
    autonumber
    actor 开发者 as 💻 开发者
    participant 侧栏 as 📂 智能侧栏
    participant 编辑器 as 📝 工作台
    participant 云端 as ☁️ Cloudflare

    开发者->>侧栏: 选中知识库文档
    侧栏->>编辑器: 加载文档并挂载 ProseMirror
    开发者->>编辑器: 敲字编辑正文
    编辑器-->>云端: 防抖自动同步 (Auto Sync)
\`\`\`

### 3. 项目演进时间线 (Timeline)

\`\`\`mermaid
timeline
    title 2026 技术演进与架构重构里程碑
    2026 Q1 : 所见即所得编辑内核升级 : 品牌色治理与主题接入
    2026 Q2 : 动态双栏协同分屏工作台 : 性能调优 300%
    2026 Q3 : 全语法特性与矢量图表支持 : 多端增量云备份
\`\`\`

---

## 六、 多语言 Shiki 代码块高亮 (Code Blocks)

当前内置支持 TypeScript、JavaScript、Python、Rust、JSON、HTML、CSS、SQL、Bash、YAML 等 50+ 种编程语言高亮，并在右上角提供**一键复制代码**与**语言下拉切换**按钮：

\`\`\`typescript
interface WorkspaceConfig {
  /** 当前活动的主题标识 */
  theme: 'tokyo-night' | 'one-dark' | 'nordic-snow' | 'ocean';
  /** 是否开启双栏协同分屏 */
  splitView: boolean;
  /** 自动云备份配置 */
  cloudSync: {
    provider: 'cloudflare';
    intervalMinutes: number;
  };
}

export function initializeDevNotes(): Promise<boolean> {
  console.log('⚡ devNotes 2.0 就绪，享受沉浸式编码与写作');
  return Promise.resolve(true);
}
\`\`\`

\`\`\`json
{
  "project": "devNotes",
  "status": "production",
  "capabilities": ["wysiwyg", "code-block-highlight", "cloud-sync", "mermaid"]
}
\`\`\`

---

## 七、 数据表格排版 (GFM Tables)

| 功能特性模块 | 所属分类 | 支持引擎 | 实时状态 |
| :--- | :---: | :---: | ---: |
| 所见即所得编辑 | 核心能力 | Milkdown | 🟢 完全支持 |
| 双栏源码对比 | 核心能力 | Cherry | 🟢 完全支持 |
| 语法高亮引擎 | 开发辅助 | Shiki Core | 🟢 50+ 语言 |
| 矢量图表与时间线 | 扩展渲染 | Mermaid | 🟢 流程图/时序图/时间线 |
| 多端云端备份 | 效率工具 | Cloudflare | 🟢 毫秒级增量 |

---

## 八、 编辑器快捷交互说明书 (Cheatsheet)

1. **斜杠菜单 (Slash Command)**：在空行输入 \`/\`，可快速唤起插入块菜单（标题、代码块、引用、任务列表等）。
2. **划词悬浮浮条 (Selection Toolbar)**：选中文本时自动在上方浮现微型格式化面板（加粗、斜体、删除线、下划线、高亮色）。
3. **块级悬停手柄 (Block Handle)**：光标所在行左侧会自动浮现操作手柄，支持快捷拖动、新建与删除当前块。
4. **代码块右上角**：代码块右上角支持一键复制代码与语言下拉切换。
5. **全局快捷键速查**：
   * <kbd>⌘K</kbd> / <kbd>Ctrl+K</kbd>：唤出全局功能指令面板
   * <kbd>⌘B</kbd> / <kbd>Ctrl+B</kbd>：折叠 / 展开左侧文档目录
   * <kbd>⌘D</kbd> / <kbd>Ctrl+D</kbd>：快捷切换深色 / 浅色模式
   * <kbd>⌘F</kbd> / <kbd>Ctrl+F</kbd>：调出编辑器内查找替换面板
   * <kbd>⌘E</kbd> / <kbd>Ctrl+E</kbd>：导出当前笔记为 <kbd>.md</kbd> 本地文件
   * <kbd>⌘S</kbd> / <kbd>Ctrl+S</kbd>：立刻保存当前笔记（默认不自动保存，见「设置 → 通用 → 笔记保存」）
`

function createId() {
  return `note_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`
}

/**
 * 校验并夹取一条阅读书签。结构与范围都对不上时返回 null（当作没记过）。
 *
 * 从磁盘 / 云端读回来的都是不可信数据：别的版本可能写进过别的形状，
 * 或者用户手改过 store 文件。位置类数据一旦越界，跳转就会落到莫名其妙的地方，
 * 与其带着坏数据跑，不如认成「没有这条」。
 */
export function normalizeReadingBookmark(raw: unknown): ReadingBookmark | null {
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Partial<ReadingBookmark>
  if (typeof data.id !== 'string' || !data.id) return null
  if (typeof data.heading !== 'string') return null
  if (typeof data.offset !== 'number' || !Number.isFinite(data.offset)) return null
  if (typeof data.at !== 'number' || !Number.isFinite(data.at)) return null
  return {
    id: data.id,
    heading: data.heading,
    level: typeof data.level === 'number' && data.level >= 1 ? Math.min(6, data.level) : 1,
    // 夹到 0~1：越界值（比如手改出来的 3.7）会让跳转直接冲出这一节
    offset: Math.min(1, Math.max(0, data.offset)),
    percent:
      typeof data.percent === 'number' && Number.isFinite(data.percent)
        ? Math.min(100, Math.max(0, Math.round(data.percent)))
        : 0,
    ...(typeof data.note === 'string' && data.note.trim() ? { note: data.note.slice(0, 200) } : {}),
    // 两个块标识要么都有、要么都没有 —— 缺一个就没法可靠定位，不如不标
    ...(typeof data.blockIndex === 'number' &&
    Number.isInteger(data.blockIndex) &&
    data.blockIndex >= 0 &&
    typeof data.blockText === 'string'
      ? { blockIndex: data.blockIndex, blockText: data.blockText.slice(0, 80) }
      : {}),
    at: data.at,
  }
}

/** 校验一组书签，丢掉坏的、按 id 去重（同 id 保留后出现的那个） */
export function normalizeReadingBookmarks(raw: unknown): ReadingBookmark[] {
  if (!Array.isArray(raw)) return []
  const byId = new Map<string, ReadingBookmark>()
  raw.forEach((item) => {
    const bookmark = normalizeReadingBookmark(item)
    if (bookmark) byId.set(bookmark.id, bookmark)
  })
  return Array.from(byId.values())
}

export function createEmptyNote(partial?: Partial<NoteItem>): NoteItem {
  const now = Date.now()
  return {
    id: partial?.id || createId(),
    title: partial?.title || '未命名笔记',
    content: partial?.content ?? DEFAULT_CONTENT,
    createdAt: partial?.createdAt ?? now,
    updatedAt: partial?.updatedAt ?? now,
    sourcePath: partial?.sourcePath,
    sourceMtime: partial?.sourceMtime,
    bookmarked: partial?.bookmarked,
    folderId: partial?.folderId ?? null,
    deletedAt: partial?.deletedAt,
    readingBookmarks: partial?.readingBookmarks,
  }
}

/** 新建文件夹 */
export function createFolder(name: string): FolderItem {
  const now = Date.now()
  return {
    id: createId().replace('note_', 'folder_'),
    name: name.trim().slice(0, 40) || '新建文件夹',
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * 未删除的文件夹。侧栏、新建文档时的归属选择、以及「这个 folderId 还有效吗」
 * 这类判断都应该走它，而不是裸 folders —— 墓碑条目仍留在数组里等待合并。
 */
export function visibleFolders(folders: FolderItem[]): FolderItem[] {
  return folders.filter((folder) => !folder.deletedAt)
}

/** 未删除的文档（绝大多数读写路径都应该基于它，而不是裸 notes） */
export function visibleNotes(notes: NoteItem[]): NoteItem[] {
  return notes.filter((note) => !note.deletedAt)
}

/** 回收站里的文档，最近删除的在前 */
export function trashedNotes(notes: NoteItem[]): NoteItem[] {
  return notes
    .filter((note) => Boolean(note.deletedAt))
    .sort((a, b) => (b.deletedAt || 0) - (a.deletedAt || 0))
}

/**
 * 文档列表的统一排序：书签组永远在最上，其余按更新时间倒序，
 * 永久保留的默认样板笔记固定排在列表最底部。
 * 侧栏列表与「下一篇文章是谁」这类顺移逻辑共用同一口径，避免两处各写一份。
 */
export function sortNotes(notes: NoteItem[]): NoteItem[] {
  return [...notes].sort((a, b) => {
    const aPermanent = a.id === PERMANENT_SAMPLE_NOTE_ID
    const bPermanent = b.id === PERMANENT_SAMPLE_NOTE_ID
    // 永久样板笔记固定在最后：a 永久时排后，b 永久时排前
    if (aPermanent !== bPermanent) return aPermanent ? 1 : -1
    if (Boolean(a.bookmarked) !== Boolean(b.bookmarked)) return a.bookmarked ? -1 : 1
    return b.updatedAt - a.updatedAt
  })
}

export function deriveTitleFromMarkdown(content: string, fallback = '未命名笔记') {
  const lines = content.split(/\r?\n/)
  for (const line of lines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const heading = trimmed.match(/^#{1,6}\s+(.+)$/)
    if (heading?.[1]) {
      return heading[1].trim().slice(0, 80) || fallback
    }
    return trimmed.replace(/^[-*+>\s`#]+/, '').slice(0, 80) || fallback
  }
  return fallback
}

export function normalizeState(raw: unknown): NotesState {
  if (!raw || typeof raw !== 'object') {
    const note = createEmptyNote()
    return { notes: [note], folders: [], activeId: note.id }
  }

  const data = raw as Partial<NotesState>
  const notes = Array.isArray(data.notes)
    ? data.notes
        .filter((item): item is NoteItem => Boolean(item && typeof item.id === 'string'))
        .map((item) => {
          let content = typeof item.content === 'string' ? item.content : ''
          let title = item.title || deriveTitleFromMarkdown(content)
          // 若为旧版简陋初始欢迎词，或未包含时间线/面板/TOC的早期样板，平滑升级为最新完整样板
          if (
            content.startsWith('### 欢迎使用 Markdown 笔记\n\n这是一款基于现代设计语言') ||
            (content.startsWith('# ✨ Markdown 全特性与工具支持全景样板') &&
              !content.includes('<kbd>'))
          ) {
            content = DEFAULT_CONTENT
            title = '✨ Markdown 全特性与工具支持全景样板'
          }
          // 校验并夹取一次，下面复用 —— 连写两遍会白算一次，且第二个还要靠断言压类型
          const readingBookmarks = normalizeReadingBookmarks(item.readingBookmarks)
          return {
            id: item.id,
            title,
            content,
            createdAt: item.createdAt || Date.now(),
            updatedAt: item.updatedAt || Date.now(),
            // 下面这些字段必须显式透传,否则保存重载后全部丢失
            ...(typeof item.sourcePath === 'string' ? { sourcePath: item.sourcePath } : {}),
            ...(typeof item.sourceMtime === 'number' ? { sourceMtime: item.sourceMtime } : {}),
            ...(item.bookmarked ? { bookmarked: true } : {}),
            ...(typeof item.folderId === 'string' ? { folderId: item.folderId } : {}),
            ...(typeof item.folderMovedAt === 'number' ? { folderMovedAt: item.folderMovedAt } : {}),
            ...(typeof item.deletedAt === 'number' ? { deletedAt: item.deletedAt } : {}),
            // 空数组不写出去，省得每篇笔记都挂一个空字段
            ...(readingBookmarks.length ? { readingBookmarks } : {}),
          }
        })
    : []

  /* 老数据里没有 folders 字段，兜成空数组即可；id 重复的脏数据一并清掉。
     注意删墓碑（deletedAt）要原样留着 —— 它是合并时判断「这个文件夹是被删了
     还是对面刚建」的唯一凭据，清掉就会让删除在下次同步时被复活。 */
  const seenFolderIds = new Set<string>()
  const folders: FolderItem[] = Array.isArray(data.folders)
    ? data.folders.reduce<FolderItem[]>((acc, item) => {
        // 去重必须在这里做：放在 map 里、靠 filter 读 Set 是无效的 ——
        // filter 早于 map 执行，那个 Set 在过滤阶段永远是空的
        if (!item || typeof item.id !== 'string' || seenFolderIds.has(item.id)) return acc
        seenFolderIds.add(item.id)
        const createdAt = typeof item.createdAt === 'number' ? item.createdAt : Date.now()
        acc.push({
          id: item.id,
          // 墓碑的名字已无意义（侧栏不显示它），保留只为让合并能比对
          name: (typeof item.name === 'string' && item.name.trim()) || '未命名文件夹',
          createdAt,
          updatedAt: typeof item.updatedAt === 'number' ? item.updatedAt : createdAt,
          ...(typeof item.deletedAt === 'number' ? { deletedAt: item.deletedAt } : {}),
        })
        return acc
      }, [])
    : []

  /* 指向已不存在文件夹的文档一律落回未分类，避免侧栏出现永远点不到的归属。
     回收站里的文档一并清 —— 它带着的 folderId 指向的文件夹已经没了，
     保留下来既还原不回原处、又会让侧栏多显示一条无意义的「原属」标注。
     墓碑指向的文件夹等同于「不存在」，所以这里用 visibleFolders 而不是 folders */
  const folderIds = new Set(visibleFolders(folders).map((folder) => folder.id))
  const notesWithValidFolder = notes.map((note) =>
    note.folderId && !folderIds.has(note.folderId) ? { ...note, folderId: null } : note
  )

  // 落盘时间原样透传，否则每次读盘都会把新旧判断的依据丢掉
  const savedAt = typeof data.savedAt === 'number' ? data.savedAt : undefined

  const alive = visibleNotes(notesWithValidFolder)
  // 全部文档都被删进回收站时，activeId 允许为空 —— 此时编辑器显示空状态
  if (alive.length === 0 && notesWithValidFolder.length === 0) {
    const note = createEmptyNote()
    return { notes: [note], folders, activeId: note.id, ...(savedAt !== undefined ? { savedAt } : {}) }
  }

  const activeId =
    data.activeId && alive.some((note) => note.id === data.activeId) ? data.activeId : null

  return { notes: notesWithValidFolder, folders, activeId, ...(savedAt !== undefined ? { savedAt } : {}) }
}

async function readFromElectron(): Promise<NotesState | null> {
  try {
    if (!window.electronAPI?.storeGet) return null
    const raw = await window.electronAPI.storeGet(STORE_KEY)
    return raw == null ? null : normalizeState(raw)
  } catch {
    return null
  }
}

/**
 * 一次性 peek 旧 localStorage 里的笔记（迁移期）。不写回、不删 key。
 *
 * 供 NotesContext 启动时「若还有未迁完的 legacy」同步预热；迁完后通常为空，
 * UI 等到 hydrate 再填。旧名保留作别名，避免调用方大面积改 import。
 */
export function peekLegacyNotesState(): NotesState | null {
  const raw = peekLegacyLocalJson<unknown>(LEGACY_LOCAL_KEY)
  if (raw === undefined) return null
  return normalizeState(raw)
}

/** @deprecated 语义已变为 legacy one-time peek，请优先用 peekLegacyNotesState */
export const readNotesStateFromLocalStorage = peekLegacyNotesState

/**
 * 状态的「新鲜度」：优先看落盘时盖的 savedAt。
 *
 * 用来在 electron-store 与一次性 legacy peek 之间挑新的那份。
 * 老版本同步兜底写在 localStorage，进程被 kill 时可能比 store 新；
 * 迁完后 legacy 会被 purge，这条比较只对升级那一次生效。
 *
 * 老版本写下的数据没有 savedAt，退回按笔记时间戳推算 —— 那套口径识别不了
 * 「删掉一篇」这类让最大值回退的改动，只对老数据生效，读一次之后就会被
 * saveNotesState 盖上新的 savedAt。
 */
function stateFreshness(state: NotesState): number {
  if (typeof state.savedAt === 'number') return state.savedAt
  const noteStamps = state.notes.reduce((max, note) => {
    const stamp = Math.max(note.updatedAt || 0, note.deletedAt || 0, note.folderMovedAt || 0)
    return stamp > max ? stamp : max
  }, 0)
  const folderStamps = state.folders.reduce(
    (max, folder) => Math.max(max, folder.updatedAt || 0, folder.deletedAt || 0),
    0
  )
  return Math.max(noteStamps, folderStamps)
}

/**
 * 确保状态里始终包含一篇永久保留的默认样板笔记。
 * 缺失时追加一篇（内容用 DEFAULT_CONTENT、标题用完整样板名），
 * 并固定其 id，后续删除/彻底删除/清空回收站都不会碰它。
 */
function ensurePermanentSample(state: NotesState): NotesState {
  const hasPermanent = state.notes.some((n) => n.id === PERMANENT_SAMPLE_NOTE_ID)
  if (hasPermanent) return state
  const sample = createEmptyNote({
    id: PERMANENT_SAMPLE_NOTE_ID,
    title: '✨ Markdown 全特性与工具支持全景样板',
    content: DEFAULT_CONTENT,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  })
  return {
    ...state,
    notes: [...state.notes, sample],
  }
}

export async function loadNotesState(): Promise<NotesState> {
  const fromElectron = await readFromElectron()
  const fromLegacy = peekLegacyNotesState()

  // 两份都有时挑新的：legacy 更新说明上次进程被 kill、store 没跟上，迁进 store 后删掉旧 key
  if (fromElectron && fromLegacy) {
    if (stateFreshness(fromLegacy) > stateFreshness(fromElectron)) {
      await saveNotesState(fromLegacy)
      purgeLegacyLocalKeys([LEGACY_LOCAL_KEY])
      return ensurePermanentSample(fromLegacy)
    }
    purgeLegacyLocalKeys([LEGACY_LOCAL_KEY])
    return ensurePermanentSample(fromElectron)
  }

  if (fromElectron) {
    purgeLegacyLocalKeys([LEGACY_LOCAL_KEY])
    return ensurePermanentSample(fromElectron)
  }

  if (fromLegacy) {
    await saveNotesState(fromLegacy)
    purgeLegacyLocalKeys([LEGACY_LOCAL_KEY])
    return ensurePermanentSample(fromLegacy)
  }

  const note = createEmptyNote()
  const initial = { notes: [note], folders: [], activeId: note.id }
  void saveNotesState(initial)
  return ensurePermanentSample(initial)
}

/**
 * 落盘结果。调用方靠它决定状态栏显示「已保存」还是「保存失败」，别再无条件吞错。
 */
export interface NotesSaveResult {
  ok: boolean
  /** 已无 localStorage 镜像；仅当连 store API 都没有时为 true */
  localFailed: boolean
  remoteFailed: boolean
}

/**
 * 把状态写进本机磁盘（electron-store）。
 *
 * 紧急同步兜底走 saveNotesStateSync（storeSetSync），日常保存不必再背第二份。
 *
 * state 上带的 savedAt 会被忽略，由这里按写入时刻重新盖章 —— 防止调用方拿着
 * 一份旧对象「原样存回去」时把新鲜度也带成旧值。
 */
export async function saveNotesState(state: NotesState): Promise<NotesSaveResult> {
  const payload = normalizeState({ ...state, savedAt: Date.now() })

  let remoteFailed = false
  if (window.electronAPI?.storeSet) {
    try {
      await window.electronAPI.storeSet(STORE_KEY, payload)
    } catch {
      remoteFailed = true
    }
  } else {
    remoteFailed = true
  }

  // 不再有 localStorage 镜像；localFailed 仅表示「连 store API 都没有」
  const localFailed = !window.electronAPI?.storeSet && remoteFailed
  return { ok: !remoteFailed, localFailed, remoteFailed }
}

/**
 * 同步落盘（storeSetSync → 主进程）。
 *
 * 给来不及 await 的场合用：pagehide、窗口隐藏、主进程通知退出。这些时机里
 * 异步函数的续段可能根本不会被执行，只有同步 IPC 能保证内容不丢。
 *
 * 返回是否写成功：失败必须让调用方知道，否则它会把异步那次也当成「正在补写」
 * 而不去报告失败。
 */
export function saveNotesStateSync(state: NotesState): boolean {
  try {
    const payload = normalizeState({ ...state, savedAt: Date.now() })
    return window.electronAPI?.storeSetSync?.(STORE_KEY, payload) ?? false
  } catch {
    return false
  }
}
