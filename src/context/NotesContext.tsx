import { platform } from '../platform'
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  createEmptyNote,
  createFolder,
  deriveTitleFromMarkdown,
  loadNotesState,
  readNotesStateFromLocalStorage,
  saveNotesState,
  saveNotesStateSync,
  type NotesSaveResult,
  sortNotes,
  trashedNotes,
  visibleFolders,
  visibleNotes,
  DEFAULT_CONTENT,
  PERMANENT_SAMPLE_NOTE_ID,
  type FolderItem,
  type NoteItem,
  type NotesState,
  type ReadingBookmark,
} from '../utils/notesStore'
import {
  loadNotesSaveSettings,
  saveNotesSaveSettings,
  type NotesSaveSettings,
} from '../utils/notesSettings'
import {
  loadCloudflareConfig,
  saveCloudflareConfig,
  pushToCloudflare,
  pullFromCloudflare,
  applySettings,
  smartMergeNotes,
  testCloudflareConnection,
  loadBackupSnapshots,
  saveBackupSnapshots,
  createSnapshotFromState,
  SNAPSHOTS_STORE_KEY,
  DEFAULT_CF_CONFIG,
  type CloudflareSyncConfig,
  type SyncResult,
  type BackupSnapshot,
} from '../utils/cloudflareSync'
import { clearSyncSecrets } from '../utils/syncSecrets'
import { flushPendingEditorChanges, requestNewNoteFocus } from '../utils/editorBus'

/** 同步口令的安全存储状态，供设置页展示（口令本体永远不回传到组件树） */
export interface SyncSecretsInfo {
  remembered: boolean
  available: boolean
  /** 旧版配置里被清理掉的账号级凭据字段（如 kvApiToken） */
  legacyDropped: string[]
}

export type SaveStatus = 'idle' | 'unsaved' | 'saving' | 'saved' | 'error'
export type CfSyncStatus = 'idle' | 'syncing' | 'success' | 'error'

// 与 electron/preload.ts 的 OpenFilePayload 保持一致(渲染层不直接 import electron 模块)
interface OpenFilePayload {
  path: string
  name: string
  content?: string
  mtimeMs?: number
  error?: string
}

/** 侧栏当前在看哪个列表 —— 决定 filteredNotes 的内容与空状态文案 */
export type NoteScope =
  | { type: 'all' }
  /** 只看被收藏的文档（跨文件夹，与「全部」同级） */
  | { type: 'bookmarks' }
  | { type: 'folder'; folderId: string }
  | { type: 'trash' }

interface NotesContextType {
  ready: boolean
  notes: NoteItem[]
  activeId: string | null
  activeNote: NoteItem | null
  saveStatus: SaveStatus
  message: string
  keyword: string
  setKeyword: (kw: string) => void
  /** 当前视图范围内的文档（已排除回收站 / 已按书签分组排序） */
  filteredNotes: NoteItem[]
  /** 回收站里的文档，最近删除的在前 */
  trashed: NoteItem[]
  /** 全部未删除文档（跨文件夹，供「全部文档」与计数使用） */
  aliveCount: number
  scope: NoteScope
  setScope: (scope: NoteScope) => void
  folders: FolderItem[]
  handleCreateFolder: (name?: string) => string
  handleRenameFolder: (id: string, name: string) => void
  handleDeleteFolder: (id: string) => void
  handleToggleBookmark: (id: string) => void
  handleMoveToFolder: (id: string, folderId: string | null) => void
  /** 新增或更新一条阅读位置书签（同 id 覆盖） */
  handleSaveReadingBookmark: (noteId: string, bookmark: ReadingBookmark) => void
  /** 删除一条阅读位置书签 */
  handleDeleteReadingBookmark: (noteId: string, bookmarkId: string) => void
  // 回收站
  handleRestoreFromTrash: (id: string) => void
  handlePurgeFromTrash: (id: string) => void
  handleEmptyTrash: () => void
  handleCreate: (folderId?: string | null) => void
  handleOpenSampleNote: () => void
  handleSelect: (id: string) => void
  /** 软删除：移入回收站 */
  handleDelete: (id: string) => void
  /** 直接从回收站删除，不再二次确认（供右键「彻底删除」在已确认后调用） */
  handlePurge: (id: string) => void
  /** 把回收站里的一篇文档按原 id 放回 */
  handleRestore: (id: string) => void
  handleRename: (id: string, title: string) => void
  handleContentChange: (content: string, targetNoteId?: string) => void
  handleExport: (note?: NoteItem) => Promise<void>
  handleImport: () => Promise<void>
  insertText: (prefix: string, suffix?: string) => void
  registerInsertHandler: (fn: (prefix: string, suffix?: string) => void) => void
  /** 当前文档正文的「被外部换过几次」。编辑器据此决定要不要整篇重载 */
  contentRevision: number
  /** 立刻把当前状态写进本机磁盘（⌘S / 切文档前 / 隐藏窗口前都会走到） */
  /** saved = 确实写了；clean = 本来就没有未保存改动；error = 写盘失败 */
  saveNow: () => Promise<'saved' | 'clean' | 'error'>
  /** 保存策略（是否自动保存、间隔多久） */
  notesSave: NotesSaveSettings
  updateNotesSave: (partial: Partial<NotesSaveSettings>) => Promise<void>
  // Cloudflare 同步能力
  cfConfig: CloudflareSyncConfig
  cfSyncStatus: CfSyncStatus
  cfSyncMessage: string
  updateCfConfig: (cfg: Partial<CloudflareSyncConfig>, remember?: boolean) => Promise<void>
  triggerCfTest: (customConfig?: CloudflareSyncConfig) => Promise<{ ok: boolean; message: string }>
  triggerCfBackup: () => Promise<SyncResult>
  triggerCfPull: (mode?: 'merge' | 'overwrite') => Promise<SyncResult>
  /** 同步口令的安全存储状态：是否被本机记住、系统是否支持钥匙串、旧版泄漏字段 */
  syncSecretsInfo: SyncSecretsInfo
  setSyncRemember: (remember: boolean) => Promise<void>
  /** 旧版明文保存过 Cloudflare API Token，需要用户在控制台作废；调用后弹窗不再提示 */
  dismissLegacyCredentialNotice: () => void
  // 自动备份快照能力
  snapshots: BackupSnapshot[]
  restoreSnapshot: (id: string) => Promise<boolean>
  deleteSnapshot: (id: string) => Promise<void>
  clearAllSnapshots: () => Promise<void>
  createManualSnapshot: () => Promise<BackupSnapshot>
  /** 外部强制重新加载笔记与目录（如全量导入后调用） */
  reloadNotes: () => Promise<void>
}

const NotesContext = createContext<NotesContextType | null>(null)

interface NotesProviderProps {
  children: React.ReactNode
  // 外部打开 md 文件导入成功后的导航回调(如切换到笔记 tab)
  onFileOpenNavigate?: () => void
}

export function NotesProvider({ children, onFileOpenNavigate }: NotesProviderProps) {
  // 首屏：legacy 一次性 peek（迁完后为空，等到 hydrate）；有未迁完的旧数据时仍可立刻渲染
  const [cachedState] = useState<NotesState | null>(() => readNotesStateFromLocalStorage())

  const [ready, setReady] = useState(() => cachedState !== null)
  const [notes, setNotes] = useState<NoteItem[]>(() => cachedState?.notes ?? [])
  // 含墓碑的完整列表（合并与持久化需要它），对外暴露的是过滤后的 folders
  const [allFolders, setAllFolders] = useState<FolderItem[]>(() => cachedState?.folders ?? [])
  const [activeId, setActiveId] = useState<string | null>(() => cachedState?.activeId ?? null)
  const [keyword, setKeyword] = useState('')
  const [scope, setScope] = useState<NoteScope>({ type: 'all' })
  const [saveStatus, setSaveStatus] = useState<SaveStatus>('saved')
  const [message, setMessage] = useState('已保存')
  // 保存策略：是否自动落盘、停手多久落盘。默认关，见 notesSettings.ts
  const [notesSave, setNotesSave] = useState<NotesSaveSettings>({
    autoSaveEnabled: false,
    autoSaveDelayMs: 1500,
  })
  /*
   * 每篇文档正文的「被外部换过几次」。
   *
   * 编辑器靠它判断要不要整篇重载：自己敲字不计数，只有云端拉取、快照恢复、
   * 文件刷新这类「正文被外部换掉」才 +1。用计数器而不是比较 value 字符串，
   * 是因为后者会把「编辑器刚吐出去的 markdown 回流」也当成外部修改，
   * 触发一次整篇 replaceAll —— 文档被重新解析再序列化，格式全变一遍。
   */
  const [contentRevisions, setContentRevisions] = useState<Record<string, number>>({})

  // Cloudflare 备份与同步状态
  const [cfConfig, setCfConfig] = useState<CloudflareSyncConfig>(DEFAULT_CF_CONFIG)
  const [cfSyncStatus, setCfSyncStatus] = useState<CfSyncStatus>('idle')
  const [cfSyncMessage, setCfSyncMessage] = useState<string>('')
  const [snapshots, setSnapshots] = useState<BackupSnapshot[]>([])
  const [syncSecretsInfo, setSyncSecretsInfo] = useState<SyncSecretsInfo>({
    remembered: false,
    available: false,
    legacyDropped: [],
  })
  /* 定时备份的回调在 interval 闭包里，读 ref 才能拿到最新的「是否记住口令」 */
  const secretsInfoRef = useRef(syncSecretsInfo)
  secretsInfoRef.current = syncSecretsInfo

  const saveTimerRef = useRef<number | null>(null)
  const cfAutoSyncTimerRef = useRef<number | null>(null)
  /** 云端推送是否正在进行：定时备份与编辑后防抖两路共用，避免并发整库序列化 */
  const syncInFlightRef = useRef(false)
  const stateRef = useRef<NotesState>(cachedState || { notes: [], folders: [], activeId: null })
  const insertHandlerRef = useRef<((prefix: string, suffix?: string) => void) | null>(null)
  const onFileOpenNavigateRef = useRef<(() => void) | undefined>(undefined)
  const importExternalFileRef = useRef<(file: OpenFilePayload) => void>(() => {})
  /**
   * 有没有还没写进磁盘的改动。
   *
   * 与「自动保存开没开」无关：自动保存开着时它代表「防抖定时器还没到点」，
   * 关着时代表「攒着等 ⌘S」。saveNow / flushSync 两个入口都只认它 ——
   * 只看「用户有没有手动改过」会让「自动保存开着、退出时定时器被清掉」
   * 这种情况把待写的改动一起丢掉。
   */
  const pendingSaveRef = useRef(false)
  /**
   * 落盘序号：每发起一次写盘 +1，完成时只有「仍是最后一次」的那次才能清 pending。
   *
   * 没有它时，一个慢的旧写入（比如切文档触发的同步写入）返回后会无条件把
   * pendingSaveRef 清成 false —— 期间用户敲的新内容就被当成「已落盘」，
   * 退出时 flushSync 看到 false 直接返回，最后一段编辑凭空消失。
   */
  const saveSeqRef = useRef(0)
  /** 保存策略的 ref 副本：persist 每次输入都会走，不能因为闭包过期读到旧策略 */
  const notesSaveRef = useRef<NotesSaveSettings>(notesSave)

  const applySaveStatus = useCallback((status: SaveStatus, text: string) => {
    setSaveStatus(status)
    setMessage(text)
  }, [])

  const reportSaveResult = useCallback(
    (result: NotesSaveResult) => {
      if (!result.ok) {
        applySaveStatus(
          'error',
          result.localFailed
            ? '保存失败：本机存储不可用'
            : '保存失败：本机磁盘写入失败'
        )
        return
      }
      applySaveStatus('saved', '已保存')
    },
    [applySaveStatus]
  )

  const appendSnapshot = useCallback(
    async (
      state: NotesState,
      trigger: 'auto' | 'manual' | 'startup' | 'rollback_guard'
    ): Promise<BackupSnapshot> => {
      const snap = createSnapshotFromState(state, trigger)
      /*
       * rollback_guard 是 restoreSnapshot 之前的兜底快照，用完就应该释放。
       *
       * 本地多版本快照库已经下线（以云端为准，见 loadBackupSnapshots），这个 guard
       * 只是为了「恢复后想反悔」能找回一次当时的状态。以前它和普通快照一样进
       * snapshots 数组常驻，于是恢复一次就永久背着一份整库深拷贝；而且没有任何 UI
       * 消费它（BackupPanel 已不读 snapshots）。这里只把它写进存储兜底，不进内存列表。
       */
      if (trigger === 'rollback_guard') {
        platform.store.set?.(SNAPSHOTS_STORE_KEY, [snap]).catch(() => {})
        return snap
      }
      setSnapshots((prev) => {
        // 如果是自动定时/编辑备份，且与最新快照笔记内容完全一致，避免冗余快照
        if (trigger === 'auto' && prev.length > 0) {
          const latest = prev[0]
          if (
            latest.state.notes.length === state.notes.length &&
            JSON.stringify(latest.state.notes) === JSON.stringify(state.notes)
          ) {
            return prev
          }
        }
        const maxCount = cfConfig.maxSnapshots || 20
        const nextList = [snap, ...prev.filter((item) => item.id !== snap.id)].slice(0, maxCount)
        void saveBackupSnapshots(nextList)
        return nextList
      })
      const now = Date.now()
      setCfConfig((prev) => {
        const next = { ...prev, lastBackupTime: now }
        void saveCloudflareConfig(next)
        return next
      })
      return snap
    },
    [cfConfig.maxSnapshots]
  )

  const reloadNotes = useCallback(async () => {
    const state = await loadNotesState()
    setNotes(state.notes)
    setAllFolders(state.folders)
    if (state.activeId) setActiveId(state.activeId)
    else if (state.notes.length > 0) setActiveId(state.notes[0].id)
    stateRef.current = state
  }, [])

  useEffect(() => {
    let cancelled = false
    /*
     * 安全网：任何一路读盘卡住（IPC 无回执、钥匙串命令阻塞、超大 store 读取慢）
     * 都不能让「正在载入文档」永久转圈 —— 超时就先按当前内存态进入可编辑状态。
     * 这是「永远卡在载入」这类问题的最终兜底，比逐路加超时简单且不会漏掉新增的加载项。
     */
    const readyWatchdog = window.setTimeout(() => {
      if (!cancelled) setReady(true)
    }, 8000)
    ;(async () => {
      try {
        /*
       * 4 个读盘操作完全独立，改成并行：
       * 之前串行等待约 200–500ms（每次 electron-store IPC 一个来回），
       * 并行后总时长降为最慢那次的单次耗时。
       */
      const [state, saveSettings, storedSnapshots, cfg] = await Promise.all([
        loadNotesState(),
        loadNotesSaveSettings(),
        loadBackupSnapshots(),
        loadCloudflareConfig(),
      ])
      if (cancelled) return

      // 笔记数据：若与预热数据有差量再做更新，避免无意义的二次整树重渲染
      const current = stateRef.current
      if (
        !current.notes.length ||
        state.notes.length !== current.notes.length ||
        state.activeId !== current.activeId ||
        state.folders.length !== current.folders.length
      ) {
        setNotes(state.notes)
        setAllFolders(state.folders)
        setActiveId(state.activeId)
        stateRef.current = state
      }
      setReady(true)

      // 保存策略
      notesSaveRef.current = saveSettings
      setNotesSave(saveSettings)

      // 历史快照
      setSnapshots(storedSnapshots)

      // Cloudflare 同步配置（口令由主进程钥匙串提供，明文配置里没有）
      setCfConfig(cfg.config)
      setSyncSecretsInfo({
        remembered: cfg.remembered,
        available: cfg.secretsAvailable,
        legacyDropped: cfg.dropped,
      })

      // 启动时自动同步拉取
      if (cfg.config.enabled && cfg.config.autoSyncOnStartup && cfg.config.workerUrl) {
        setCfSyncStatus('syncing')
        setCfSyncMessage('正在从 Cloudflare 同步...')
        const res = await pullFromCloudflare(cfg.config)
        if (cancelled) return
        if (res.success && res.remoteState) {
          // 开机同步正是「换台机器接着用」的场景，设置要一并落回本地
          let appliedSettings = 0
          if (res.remoteSettings) {
            appliedSettings = await applySettings(res.remoteSettings)
          }
          const { mergedState, addedFromRemote, updatedFromRemote, removedFolders } =
            smartMergeNotes(stateRef.current, res.remoteState)
          // 走 applyExternalState：合并可能把活动文档的正文换成云端版本，
          // 编辑器要靠 revision 知道该整篇重载
          await applyExternalState(mergedState)
          const now = Date.now()
          const updatedCfg = { ...cfg.config, lastSyncTime: now }
          setCfConfig(updatedCfg)
          await saveCloudflareConfig(updatedCfg, cfg.remembered)
          setCfSyncStatus('success')
          setCfSyncMessage(
            `启动同步完成：新增 ${addedFromRemote} 篇，更新 ${updatedFromRemote} 篇` +
              // 文件夹在别处被删会让一批文档落回未分类，值得单独说一句
              (removedFolders > 0 ? `，${removedFolders} 个文件夹已被其他设备删除` : '') +
              (appliedSettings > 0 ? `，已恢复 ${appliedSettings} 项设置` : '')
          )
        } else {
          setCfSyncStatus('idle')
        }
      }
      } catch (e) {
        // 读盘失败也要退出载入态：先展示空/缓存态，别把用户锁在转圈里
        console.error('[NotesContext] 初始化读盘失败', e)
        if (!cancelled) setReady(true)
      } finally {
        window.clearTimeout(readyWatchdog)
      }
    })()

    return () => {
      cancelled = true
      window.clearTimeout(readyWatchdog)
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
      }
      if (cfAutoSyncTimerRef.current) {
        window.clearTimeout(cfAutoSyncTimerRef.current)
      }
    }
  }, [])

  /*
   * 周期性定时自动备份：双路（定时 / 编辑后 3s 防抖）共用一把 in-flight 锁。
   * 笔记库大时一次推送要几秒，两路叠着跑会同时序列化整库、并发打同一个
   * 云端接口 —— UI 卡、还被服务端限流。正在跑就跳过这一轮，下一轮自然会来。
   */
  useEffect(() => {
    if (!cfConfig.autoBackupEnabled) return

    const intervalMinutes = Math.max(1, cfConfig.autoBackupIntervalMinutes || 10)
    const intervalMs = intervalMinutes * 60 * 1000

    const timer = window.setInterval(async () => {
      if (!stateRef.current.notes.length) return
      /* 备份只写 Cloudflare：本地快照已下线，见 loadBackupSnapshots 的注释 */
      if (cfConfig.enabled && cfConfig.workerUrl && cfConfig.workerToken) {
        if (syncInFlightRef.current) return
        syncInFlightRef.current = true
        try {
          const res = await pushToCloudflare(stateRef.current, cfConfig)
          if (res.success) {
            setCfConfig((prev) => {
              const next = { ...prev, lastSyncTime: Date.now(), lastBackupTime: Date.now() }
              void saveCloudflareConfig(next, secretsInfoRef.current.remembered)
              return next
            })
            setCfSyncMessage(res.message)
          } else {
            setCfSyncStatus('error')
            setCfSyncMessage(res.message)
          }
        } finally {
          syncInFlightRef.current = false
        }
      }
    }, intervalMs)

    return () => window.clearInterval(timer)
  }, [
    cfConfig.autoBackupEnabled,
    cfConfig.autoBackupIntervalMinutes,
    cfConfig.enabled,
    cfConfig.workerUrl,
    cfConfig.workerToken,
  ])

  // 当笔记被修改，若开启 autoSync，则防抖 3 秒自动上报到 Cloudflare 并生成本地备份快照
  const scheduleAutoSync = useCallback(
    (nextState: NotesState) => {
      if (cfAutoSyncTimerRef.current) {
        window.clearTimeout(cfAutoSyncTimerRef.current)
        cfAutoSyncTimerRef.current = null
      }

      cfAutoSyncTimerRef.current = window.setTimeout(async () => {
        // 编辑后自动同步：本地快照已下线，只做云端推送（加密在 pushToCloudflare 内完成）
        if (!cfConfig.enabled || !cfConfig.autoSync) return
        if (!cfConfig.workerUrl || !cfConfig.workerToken) return
        // 与定时备份共用 in-flight 锁：正在推就跳过，避免并发序列化整库 + 打爆接口
        if (syncInFlightRef.current) return

        setCfSyncStatus('syncing')
        setCfSyncMessage('自动备份至 Cloudflare...')
        syncInFlightRef.current = true
        let res: SyncResult
        try {
          res = await pushToCloudflare(nextState, cfConfig)
        } finally {
          syncInFlightRef.current = false
        }
        if (res.success) {
          setCfSyncStatus('success')
          setCfSyncMessage('已自动同步到云端')
          const now = Date.now()
          setCfConfig((prev) => {
            const next = { ...prev, lastSyncTime: now, lastBackupTime: now }
            void saveCloudflareConfig(next, secretsInfoRef.current.remembered)
            return next
          })
        } else {
          setCfSyncStatus('error')
          setCfSyncMessage(res.message)
        }
      }, 3000)
    },
    [cfConfig]
  )

  /*
   * 落盘。
   *
   * immediate 给「一次点击就是一个完整动作」的操作用（新建、删除、改名、归类…）：
   * 这些不该被防抖吞掉，延迟窗口内退出会把整个动作丢掉。
   *
   * 其余（正文编辑）走保存策略：
   *   - 自动保存开：停手 autoSaveDelayMs 才写一次，期间继续打字则顺延
   *   - 自动保存关：只标记「有未保存的修改」，等切文档 / 隐藏窗口 / 退出 / ⌘S
   *
   * 默认不自动保存：边写边落盘会让「改一个小东西」也触发整份状态重写，
   * 磁盘与 CPU 持续占用，也与云同步的自动拉取叠成「正文被整篇换掉」的观感。
   */
  /**
   * 所有异步写盘的唯一入口（persist 的定时器、saveNow、applyExternalState、
   * flushSync 的补写都走它）。
   *
   * 返回落盘结果，写失败时把 pending 还回去 —— 改动仍在内存里，别让用户以为落了盘。
   * 只有「仍是最后一次发起」的写入才准动 pending 与状态栏：慢的旧写入回来时，
   * 期间用户可能又改了内容（pending 已被重新置 true），它不能替新改动宣布「已保存」。
   *
   * quiet：不自己改状态栏，由调用方（flushSync）带着更完整的结果去汇报 ——
   * 否则「已保存」会在同步那份写失败之后把它盖掉。
   */
  const writeState = useCallback(
    async (next: NotesState, quiet = false): Promise<NotesSaveResult> => {
      const seq = ++saveSeqRef.current
      if (!quiet) applySaveStatus('saving', '保存中...')
      const result = await saveNotesState(next)
      if (seq !== saveSeqRef.current) {
        // 已经有更新的写入在后面，状态交给它；这里只在失败时把 pending 补回来
        if (!result.ok) pendingSaveRef.current = true
        return result
      }
      pendingSaveRef.current = !result.ok
      if (!quiet) {
        reportSaveResult(result)
      } else if (!result.ok) {
        applySaveStatus('error', '保存失败：本机磁盘写入失败')
      }
      if (result.ok) scheduleAutoSync(next)
      return result
    },
    [applySaveStatus, reportSaveResult, scheduleAutoSync]
  )

  const persist = useCallback(
    (next: NotesState, immediate = false) => {
      stateRef.current = next
      // 只要有改动就标记待落盘：自动保存开着时会由下面的定时器清掉，
      // 关着时一直挂到 saveNow / flushSync。退出路径靠它决定要不要写。
      pendingSaveRef.current = true

      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }

      const run = () => {
        void writeState(next)
      }

      if (immediate) {
        void run()
        return
      }

      const { autoSaveEnabled, autoSaveDelayMs } = notesSaveRef.current
      if (!autoSaveEnabled) {
        applySaveStatus('unsaved', '有未保存的修改')
        return
      }

      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null
        run()
      }, autoSaveDelayMs)
    },
    [writeState]
  )

  /**
   * 立刻把当前状态写进本机磁盘。
   *
   * 三个调用方：⌘S、切换文档前、以及主进程通知退出/隐藏窗口时。
   * 没有未保存修改时直接返回，不打扰状态栏。
   *
   * 返回 what 供调用方给反馈：saved 真写了、clean 本来就没改动、error 写失败。
   */
  const saveNow = useCallback(async (): Promise<'saved' | 'clean' | 'error'> => {
    flushPendingEditorChanges()
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!pendingSaveRef.current) return 'clean'

    const result = await writeState(stateRef.current)
    return result.ok ? 'saved' : 'error'
  }, [writeState])

  /**
   * 同步兜底落盘，供来不及 await 的时机（pagehide / 窗口隐藏 / 退出通知）。
   *
   * 先走 storeSetSync 保证紧急路径写完；异步 storeSet 照常发起补写。
   * 同步写失败时不能把它当成功：pending 留着，让主进程的退出等待照常兜底，
   * 状态栏也如实显示失败。
   */
  const flushSync = useCallback(() => {
    flushPendingEditorChanges()
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current)
      saveTimerRef.current = null
    }
    if (!pendingSaveRef.current) return

    const synced = saveNotesStateSync(stateRef.current)
    if (!synced) {
      // 此刻还没有更晚的写入在跑（序号尚未推进），先把失败摆出来；
      // 下面那次补写若被新写入顶掉，汇报权会自动让给它
      applySaveStatus('error', '保存失败：同步写入失败')
    }
    // 异步那次接着补写 electron-store；它自己的结果会经 writeState 汇报
    void writeState(stateRef.current, true)
  }, [applySaveStatus, writeState])

  /*
   * 隐藏 / 退出前把未保存的正文落盘。
   *
   * 自动保存关着时这是唯一的兜底，三条来路互补：
   *   - notes:flush-request：主进程在 before-quit 与窗口隐藏时发来（见 main.ts），
   *     覆盖「点托盘退出」这种渲染层收不到 pagehide 的路径
   *   - pagehide / beforeunload：窗口真的被关掉时
   *   - visibilitychange：窗口被隐藏时
   */
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flushSync()
    }
    window.addEventListener('pagehide', flushSync)
    window.addEventListener('beforeunload', flushSync)
    document.addEventListener('visibilitychange', onVisibility)
    const off = platform.notes.onFlushRequest?.(flushSync)
    return () => {
      window.removeEventListener('pagehide', flushSync)
      window.removeEventListener('beforeunload', flushSync)
      document.removeEventListener('visibilitychange', onVisibility)
      off?.()
    }
  }, [flushSync])

  /** 保存策略变更。关掉自动保存时把待写的防抖定时器收回，标成未保存 */
  const updateNotesSave = useCallback(
    async (partial: Partial<NotesSaveSettings>) => {
      const next = { ...notesSaveRef.current, ...partial }
      notesSaveRef.current = next
      setNotesSave(next)
      await saveNotesSaveSettings(next)

      if (!next.autoSaveEnabled) {
        if (saveTimerRef.current) {
          window.clearTimeout(saveTimerRef.current)
          saveTimerRef.current = null
        }
        // 收回定时器时可能正有一次没写完的改动：状态要跟着改成未保存，
        // 否则界面停在「已保存」上，用户以为落盘了
        if (pendingSaveRef.current) {
          applySaveStatus('unsaved', '有未保存的修改')
        }
        return
      }

      // 刚打开自动保存，而此前攒着未保存的修改：立刻补一次，别等下一次输入
      if (pendingSaveRef.current) await saveNow()
    },
    [saveNow]
  )

  const updateState = useCallback(
    (updater: (prev: NotesState) => NotesState, immediate = false) => {
      const prev = stateRef.current
      const next = updater(prev)
      setNotes(next.notes)
      setAllFolders(next.folders)
      setActiveId(next.activeId)
      persist(next, immediate)
    },
    [persist]
  )

  /**
   * 给正文被换掉的文档累加 revision。
   *
   * 按 id 逐篇比：只有 content 真的变了的才计数。云端合并常常只动其中几篇，
   * 全量计数会让没变的文档也白重载一次。
   */
  const bumpRevisions = useCallback((prev: NotesState, next: NotesState) => {
    const changed: string[] = []
    prev.notes.forEach((oldNote) => {
      const fresh = next.notes.find((note) => note.id === oldNote.id)
      if (!fresh || fresh.content !== oldNote.content) changed.push(oldNote.id)
    })
    if (!changed.length) return

    setContentRevisions((rev) => {
      const updated = { ...rev }
      // 已不存在的文档顺手摘掉：这个表原来只增不减，长期编辑上千篇后
      // 每次 bump 都要整体复制一张越来越大的表
      for (const id of Object.keys(updated)) {
        if (!next.notes.some((note) => note.id === id)) delete updated[id]
      }
      changed.forEach((id) => {
        updated[id] = (updated[id] ?? 0) + 1
      })
      return updated
    })
  }, [])

  /**
   * 用一份来自外部的状态整体替换当前状态（云端拉取 / 快照恢复 / 文件刷新）。
   *
   * 与 updateState 的区别有三处：
   *  1. bumpRevisions：编辑器要能分清「这篇正文不是用户自己敲的」。少了这个
   *     信号，正文被换成旧版时编辑器会以为自己刚吐过这份 markdown 而跳过重载 ——
   *     屏幕上是旧内容、磁盘上是新内容，接着用户在旧内容上继续敲，再把整篇
   *     推回去，格式与内容一起错乱。
   *  2. 必须作废还在排队的自动保存定时器：它的回调闭包攥着**排期时**的旧状态，
   *     不清掉就会在几秒后用旧状态覆盖刚写进来的外部数据（并把旧数据推上云）。
   *     这份外部状态紧接着会整份落盘，所以 pending 也一并清掉。
   *  3. 返回这次落盘的结果，调用方（恢复快照）要据此决定能不能报「成功」。
   */
  const applyExternalState = useCallback(
    async (next: NotesState) => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current)
        saveTimerRef.current = null
      }
      pendingSaveRef.current = false
      bumpRevisions(stateRef.current, next)
      setNotes(next.notes)
      setAllFolders(next.folders)
      setActiveId(next.activeId)
      stateRef.current = next
      return writeState(next)
    },
    [bumpRevisions, writeState]
  )

  /* 活动文档必须还在（不是回收站里的）：被删进回收站的那一瞬 activeId 会被顺移，
     但同步合并等路径可能把 activeId 指到一篇已删文档上，这里兜一层 */
  const activeNote = useMemo(() => {
    if (!activeId) return null
    const found = notes.find((note) => note.id === activeId)
    return found && !found.deletedAt ? found : null
  }, [notes, activeId])

  const trashed = useMemo(() => trashedNotes(notes), [notes])

  const aliveCount = useMemo(() => visibleNotes(notes).length, [notes])

  /* 对外只给未删除的文件夹：墓碑是实现细节，UI 不该看见它们 */
  const folders = useMemo(() => visibleFolders(allFolders), [allFolders])

  /*
   * 当前所在的文件夹被删掉时把视图退回「全部」。
   *
   * 放在这里而不是各个删除动作里 —— 文件夹消失的路径不止一条：
   * 本机删除、云同步合并时对端删的、覆盖式拉取整份换掉。
   * 只盯着本机那条会让用户在同步之后停在一个已经不存在的文件夹里。
   */
  useEffect(() => {
    if (scope.type !== 'folder') return
    if (!folders.some((folder) => folder.id === scope.folderId)) {
      setScope({ type: 'all' })
    }
  }, [folders, scope])

  /**
   * 侧栏列表数据源。范围（全部 / 书签 / 某文件夹 / 回收站）先过一遍，
   * 再套关键词，最后统一按「书签优先 + 更新时间倒序」排。
   * 关键词命中标题或正文，与旧行为一致。
   */
  const filteredNotes = useMemo(() => {
    const base =
      scope.type === 'trash'
        ? trashed
        : visibleNotes(notes).filter((note) => {
            if (scope.type === 'folder') return note.folderId === scope.folderId
            // 书签视图跨文件夹，只按收藏与否筛
            if (scope.type === 'bookmarks') return Boolean(note.bookmarked)
            return true
          })

    const q = keyword.trim().toLowerCase()
    const matched = q
      ? base.filter(
          (note) =>
            note.title.toLowerCase().includes(q) || note.content.toLowerCase().includes(q)
        )
      : base

    // 回收站按删除时间排（trashedNotes 已经排好），其余走统一口径
    return scope.type === 'trash' ? matched : sortNotes(matched)
  }, [notes, trashed, scope, keyword])

  const handleCreate = useCallback(
    (folderId?: string | null) => {
      const newDoc = createEmptyNote({
        title: '未命名笔记 ' + (visibleNotes(notes).length + 1),
        // 正文保持空白，配合文档顶部的可编辑标题栏与空行占位提示，不再强塞占位正文要用户手动删
        content: '',
        folderId: folderId ?? null,
        /*
         * 在书签视图里新建就顺手加书签。否则新文档不带书签、被当前视图过滤掉，
         * 用户点了「新建」却什么也没出现，像是按钮坏了。
         */
        bookmarked: scope.type === 'bookmarks' ? true : undefined,
      })
      updateState(
        (prev) => ({
          ...prev,
          notes: [newDoc, ...prev.notes],
          activeId: newDoc.id,
        }),
        true
      )
      requestNewNoteFocus(newDoc.id)
    },
    [notes, scope, updateState]
  )

  /** 快速打开或创建「全功能与工具支持全景样板」文档 */
  const handleOpenSampleNote = useCallback(() => {
    const existing = stateRef.current.notes.find(
      (n) =>
        n.title.includes('全景样板') ||
        n.title.includes('全特性') ||
        n.content.includes('Markdown 全特性与工具支持全景样板')
    )
    // 书签视图下「样板」也该留在当前列表里，否则打开后它不出现，像是没生效
    const bookmarkIt = scope.type === 'bookmarks'

    if (existing) {
      updateState(
        (prev) => ({
          ...prev,
          activeId: existing.id,
          notes: bookmarkIt
            ? prev.notes.map((n) => (n.id === existing.id ? { ...n, bookmarked: true } : n))
            : prev.notes,
        }),
        true
      )
      return
    }

    const sampleDoc = createEmptyNote({
      title: '✨ Markdown 全特性与工具支持全景样板',
      content: DEFAULT_CONTENT,
      bookmarked: bookmarkIt ? true : undefined,
    })
    updateState(
      (prev) => ({
        ...prev,
        notes: [sampleDoc, ...prev.notes],
        activeId: sampleDoc.id,
      }),
      true
    )
  }, [scope, updateState])

  const handleSelect = useCallback(
    (id: string) => {
      if (id === activeId) return

      /*
       * 切笔记不同步写整份 state —— 之前 immediate=true 意味着每次点笔记
       * 都要序列化全量 notes 并走 electron-store IPC，笔记量大时延迟明显。
       *
       * 新方案：
       *   1. 若有未落盘的编辑内容，先发起一次写盘（异步，不等它完成）
       *   2. 只在内存里更新 activeId，UI 立刻响应
       *   activeId 已在 notes state 里，由后续 saveNotesState / flushSync 一并落盘，
       *   不必再单独写一份轻量备份。
       */
      if (pendingSaveRef.current) {
        void writeState(stateRef.current)
      }
      stateRef.current = { ...stateRef.current, activeId: id }
      setActiveId(id)
    },
    [activeId, writeState]
  )

  /**
   * 删除 = 软删除（移入回收站）。不再要求「至少保留一篇」——
   * 删光了列表空着也没关系，回收站里都还在；要真正腾空间走回收站的彻底删除。
   *
   * activeId 顺移到「原位置的下一个可见文档」（不足则取上一个），
   * 而不是整个知识库排完序的第一篇 —— 后者会让删完瞬间跳到某个书签文档上，
   * 与用户当时列表里看到的位置对不上。
   */
  const handleDelete = useCallback(
    (id: string) => {
      // 永久保留的默认样板不允许从列表删除
      if (id === PERMANENT_SAMPLE_NOTE_ID) return
      const target = stateRef.current.notes.find((note) => note.id === id)
      if (!target || target.deletedAt) return

      updateState((prev) => {
        const nextNotes = prev.notes.map((note) =>
          note.id === id
            ? { ...note, deletedAt: Date.now(), bookmarked: false }
            : note
        )

        let nextActive = prev.activeId
        if (prev.activeId === id) {
          // 按当前列表口径排出「删除前」的视图顺序，定位被删文档当时在第几位
          const orderBefore = sortNotes(
            visibleNotes(prev.notes).filter((note) => note.folderId === target.folderId)
          )
          const goneIndex = orderBefore.findIndex((note) => note.id === id)
          const nextInPlace = orderBefore[goneIndex + 1]
          const prevInPlace = orderBefore[goneIndex - 1]
          const fallback = sortNotes(visibleNotes(nextNotes))[0]
          // 优先「原位置下一项」，被删的正好是最后一项才回退到上一项
          nextActive = (nextInPlace || prevInPlace || fallback)?.id ?? null
        }
        return { ...prev, notes: nextNotes, activeId: nextActive }
      }, true)
    },
    [updateState]
  )

  /** 从回收站彻底删除（调用方负责先确认） */
  const handlePurge = useCallback(
    (id: string) => {
      // 永久保留的默认样板不允许被彻底删除
      if (id === PERMANENT_SAMPLE_NOTE_ID) return
      updateState((prev) => {
        const nextNotes = prev.notes.filter((note) => note.id !== id)
        // 彻底删掉的正好是当前活动文档时顺移，否则 activeId 会悬空一整个会话
        const nextActive =
          prev.activeId === id
            ? sortNotes(visibleNotes(nextNotes))[0]?.id ?? null
            : prev.activeId
        return { ...prev, notes: nextNotes, activeId: nextActive }
      }, true)
    },
    [updateState]
  )

  /**
   * 还原：清掉 deletedAt 并激活它。软删除保留了 folderId，所以归属原样回去。
   *
   * 刻意**不**离开回收站视图 —— 还原常常是连着做的（清一批误删的），
   * 每还原一篇就被踢回「全部」得重新点进来，很难用。
   * 这里只把它从当前列表里移除（它已不再是回收站文档），视图留在原地。
   */
  const handleRestore = useCallback(
    (id: string) => {
      updateState(
        (prev) => ({
          ...prev,
          notes: prev.notes.map((note) =>
            note.id === id ? { ...note, deletedAt: undefined } : note
          ),
          activeId: id,
        }),
        true
      )
    },
    [updateState]
  )

  const handleEmptyTrash = useCallback(() => {
    updateState((prev) => {
      const nextNotes = prev.notes
        .map((note) =>
          // 永久保留的默认样板永不彻底删除，若在回收站则恢复
          note.id === PERMANENT_SAMPLE_NOTE_ID
            ? { ...note, deletedAt: undefined }
            : note
        )
        .filter((note) => !note.deletedAt)
      return {
        ...prev,
        notes: nextNotes,
        activeId:
          prev.activeId && nextNotes.some((note) => note.id === prev.activeId)
            ? prev.activeId
            : sortNotes(visibleNotes(nextNotes))[0]?.id ?? null,
      }
    }, true)
  }, [updateState])

  /** 书签开关。取消书签时不动 updatedAt —— 它不是内容变更，不该顶到列表前面 */
  const handleToggleBookmark = useCallback(
    (id: string) => {
      updateState((prev) => ({
        ...prev,
        notes: prev.notes.map((note) =>
          note.id === id ? { ...note, bookmarked: !note.bookmarked } : note
        ),
      }))
    },
    [updateState]
  )

  /**
   * 保存一条阅读位置书签。同 id 覆盖，否则追加。
   *
   * 与归类同理，**刻意不动 updatedAt** —— 记一次书签不是内容变更，不该把这篇
   * 顶到列表最前，更不该白白触发一次云端内容合并。合并时按各自的 bookmark.at 单独比。
   * 落盘走立即写：记完书签往往就直接关窗口了，防抖窗口内退出会把这次记录丢掉。
   */
  const handleSaveReadingBookmark = useCallback(
    (noteId: string, bookmark: ReadingBookmark) => {
      updateState(
        (prev) => ({
          ...prev,
          notes: prev.notes.map((note) => {
            if (note.id !== noteId) return note
            const rest = (note.readingBookmarks ?? []).filter((item) => item.id !== bookmark.id)
            // 最近记的排在最前，与合并函数给出的顺序一致
            return { ...note, readingBookmarks: [bookmark, ...rest] }
          }),
        }),
        true
      )
    },
    [updateState]
  )

  const handleDeleteReadingBookmark = useCallback(
    (noteId: string, bookmarkId: string) => {
      updateState(
        (prev) => ({
          ...prev,
          notes: prev.notes.map((note) => {
            if (note.id !== noteId) return note
            const rest = (note.readingBookmarks ?? []).filter((item) => item.id !== bookmarkId)
            // 空数组不写出去，与 normalizeState 的口径一致
            return { ...note, readingBookmarks: rest.length ? rest : undefined }
          }),
        }),
        true
      )
    },
    [updateState]
  )

  /**
   * 移动到文件夹；folderId 传 null 表示移出到未分类。
   *
   * 刻意不动 updatedAt —— 归类不是内容变更，不该把文档顶到列表最前。
   * 改用 folderMovedAt 单独记录归类时间，合并时按它逐字段比，
   * 这样远端拖进文件夹的动作不会丢，本地的归类也不会被内容更新盖掉。
   */
  const handleMoveToFolder = useCallback(
    (id: string, folderId: string | null) => {
      updateState((prev) => ({
        ...prev,
        notes: prev.notes.map((note) =>
          note.id === id ? { ...note, folderId, folderMovedAt: Date.now() } : note
        ),
      }))
    },
    [updateState]
  )

  // ================= 文件夹 =================
  const handleCreateFolder = useCallback(
    (name?: string) => {
      /*
       * id 要在**这里**定下来、而不是在 updater 里，因为调用方要靠返回的 id
       * 立刻进入改名态（见 NotesSidebar.newFolder）。
       *
       * 跟完整列表（含墓碑）比 —— 墓碑永久保留，若新文件夹恰好撞上某个墓碑的 id，
       * 同一 id 会同时存在存活与墓碑两条：合并按 id 覆盖，React 的 key 也会重复。
       * 撞了就换一个再试（现实中几乎不会发生，是兜底）。
       */
      const taken = new Set(stateRef.current.folders.map((item) => item.id))
      let folder = createFolder(name ?? `新建文件夹 ${folders.length + 1}`)
      for (let guard = 0; taken.has(folder.id) && guard < 10; guard++) {
        folder = createFolder(folder.name)
      }
      const created = folder
      updateState((prev) => ({ ...prev, folders: [...prev.folders, created] }), true)
      return created.id
    },
    [folders.length, updateState]
  )

  const handleRenameFolder = useCallback(
    (id: string, name: string) => {
      const next = name.trim().slice(0, 40)
      if (!next) return
      // 必须推进 updatedAt：合并靠它判「谁的名字更新」，否则改名在另一端会被当成旧数据
      updateState((prev) => ({
        ...prev,
        folders: prev.folders.map((folder) =>
          folder.id === id ? { ...folder, name: next, updatedAt: Date.now() } : folder
        ),
      }))
    },
    [updateState]
  )

  /**
   * 删除文件夹：里面的文档归还「未分类」而不是一起删掉。
   * 文件夹只是个标签，误删文件夹连坐几十篇文档是不可接受的。
   *
   * 删的是**标记**不是条目 —— 条目留在数组里当墓碑，合并时才能告诉另一台
   * 「这个文件夹是被删了」，否则对面那份活着的老数据会把它复活。
   */
  const handleDeleteFolder = useCallback(
    (id: string) => {
      // 一次会改写这个文件夹下的全部文档，走立即落盘而不是 400ms 防抖 ——
      // 延迟窗口内退出会把「指向已删文件夹」的 folderId 留在本地
      updateState((prev) => ({
        ...prev,
        folders: prev.folders.map((folder) =>
          folder.id === id ? { ...folder, deletedAt: Date.now(), updatedAt: Date.now() } : folder
        ),
        notes: prev.notes.map((note) =>
          // 一并推进 folderMovedAt，否则这次「清空归属」会被远端更旧的归类盖回去
          note.folderId === id
            ? { ...note, folderId: null, folderMovedAt: Date.now() }
            : note
        ),
      }), true)
      setScope((prev) =>
        prev.type === 'folder' && prev.folderId === id ? { type: 'all' } : prev
      )
    },
    [updateState]
  )

  // 重命名文档:标题一旦手动指定,此后不再随正文首行变化
  const handleRename = useCallback(
    (id: string, title: string) => {
      const next = title.trim().slice(0, 80)
      const target = stateRef.current.notes.find((note) => note.id === id)
      if (!target || target.deletedAt || !next || target.title === next) return
      updateState(
        (prev) => ({
          ...prev,
          notes: prev.notes.map((note) => (note.id === id ? { ...note, title: next } : note)),
        }),
        true
      )
    },
    [updateState]
  )

  const handleContentChange = useCallback(
    (content: string, targetNoteId?: string) => {
      const targetId = targetNoteId ?? activeId
      if (!targetId) return
      // 若当前笔记内容未发生任何改变，坚决不触发 updatedAt 更新与自动保存，防止切笔记时目录误跳动
      const currentNote = stateRef.current.notes.find((note) => note.id === targetId)
      if (!currentNote || currentNote.deletedAt) return
      if (currentNote.content === content) return

      updateState((prev) => {
        const target = prev.notes.find((note) => note.id === targetId)
        if (!target || target.content === content) return prev

        return {
          ...prev,
          notes: prev.notes.map((note) =>
            note.id === targetId
              ? {
                  ...note,
                  content,
                  updatedAt: Date.now(),
                }
              : note
          ),
        }
      })
    },
    [activeId, updateState]
  )

  // 未传参时导出当前文档;右键菜单可显式指定要导出的文档
  const handleExport = useCallback(async (target?: NoteItem) => {
    const note = target ?? activeNote
    if (!note) return
    const defaultName = `${note.title || '未命名笔记'}.md`
    try {
      if (platform.notes.save) {
        const result = await platform.notes.save({
          content: note.content,
          defaultPath: defaultName,
        })
        if (!result) return
        return
      }

      const blob = new Blob([note.content], { type: 'text/markdown;charset=utf-8;' })
      const link = document.createElement('a')
      link.href = URL.createObjectURL(blob)
      link.download = defaultName
      link.click()
      URL.revokeObjectURL(link.href)
    } catch (error) {
      console.error(error)
    }
  }, [activeNote])

  // 导入外部 md 文件(文件关联打开 / 对话框导入共用):按 sourcePath 去重,mtime 更新时刷新
  const importExternalFile = useCallback(
    async (file: OpenFilePayload) => {
      if (file.error || typeof file.content !== 'string') {
        applySaveStatus('error', `打开文件失败:${file.name}`)
        return
      }

      const content = file.content
      const mtime = file.mtimeMs ?? Date.now()
      // 标题优先取文件名(而非正文首行),导入后用户也可随时自定义
      const nameTitle = file.name.replace(/\.(md|markdown|txt)$/i, '').trim()
      const fallbackTitle = nameTitle || deriveTitleFromMarkdown(content, '未命名笔记')
      const existing = stateRef.current.notes.find((note) => note.sourcePath === file.path)

      if (existing) {
        if (typeof existing.sourceMtime === 'number' && mtime <= existing.sourceMtime) {
          // 磁盘文件未更新,仅激活该笔记
          updateState((prev) => ({ ...prev, activeId: existing.id }), true)
        } else {
          // 磁盘文件已更新,以磁盘内容刷新(自动快照兜底)。
          // 正文是外部换进来的,走 applyExternalState 让编辑器整篇重载
          const prev = stateRef.current
          await applyExternalState({
            ...prev,
            activeId: existing.id,
            notes: prev.notes.map((note) =>
              note.id === existing.id
                ? {
                    ...note,
                    content,
                    title: note.title || fallbackTitle,
                    sourceMtime: mtime,
                    updatedAt: Date.now(),
                  }
                : note
            ),
          })
        }
      } else {
        const note = createEmptyNote({
          title: fallbackTitle,
          content,
          sourcePath: file.path,
          sourceMtime: mtime,
        })
        updateState(
          (prev) => ({
            ...prev,
            notes: [note, ...prev.notes],
            activeId: note.id,
          }),
          true
        )
      }

      onFileOpenNavigateRef.current?.()
    },
    [updateState]
  )

  // 保持 handler 引用最新,避免因依赖链变化反复退订/重订导致主进程 send 丢失
  useEffect(() => {
    importExternalFileRef.current = importExternalFile
  }, [importExternalFile])

  useEffect(() => {
    onFileOpenNavigateRef.current = onFileOpenNavigate
  }, [onFileOpenNavigate])

  // 笔记状态加载完成后,订阅主进程的外部打开文件请求并通知就绪
  // (必须 gate 在 ready 之后,否则 flush 时 stateRef 还是空列表,会覆盖用户真实笔记)
  useEffect(() => {
    if (!ready) return
    const api = platform.native
    if (!api?.onOpenFileRequest || !api?.notifyRendererReady) return

    const off = api.onOpenFileRequest((payload) => importExternalFileRef.current(payload))
    void api.notifyRendererReady()
    return off
  }, [ready])

  const handleImport = useCallback(async () => {
    try {
      if (platform.notes.open) {
        const file = await platform.notes.open()
        if (!file) return
        importExternalFile({
          path: file.path,
          name: file.name,
          content: file.content,
          mtimeMs: file.mtimeMs,
        })
        return
      }

      const input = document.createElement('input')
      input.type = 'file'
      input.accept = '.md,.markdown,.txt,text/markdown,text/plain'
      input.onchange = async () => {
        const file = input.files?.[0]
        if (!file) return
        const content = await file.text()
        const fileNameTitle = file.name.replace(/\.(md|markdown|txt)$/i, '').trim()
        const note = createEmptyNote({
          title: fileNameTitle || deriveTitleFromMarkdown(content, '未命名笔记'),
          content,
        })
        updateState(
          (prev) => ({
            ...prev,
            notes: [note, ...prev.notes],
            activeId: note.id,
          }),
          true
        )
      }
      input.click()
    } catch (error) {
      console.error(error)
    }
  }, [updateState])

  const registerInsertHandler = useCallback(
    (fn: (prefix: string, suffix?: string) => void) => {
      insertHandlerRef.current = fn
    },
    []
  )

  const insertText = useCallback((prefix: string, suffix = '') => {
    if (insertHandlerRef.current) {
      insertHandlerRef.current(prefix, suffix)
    }
  }, [])

  // ================= Cloudflare 同步控制操作 =================
  const updateCfConfig = useCallback(
    async (partial: Partial<CloudflareSyncConfig>, remember?: boolean) => {
      const next = { ...cfConfig, ...partial }
      setCfConfig(next)
      const saved = await saveCloudflareConfig(next, remember ?? secretsInfoRef.current.remembered)
      setSyncSecretsInfo((prev) => ({ ...prev, remembered: saved.remembered, available: saved.available }))
    },
    [cfConfig]
  )

  const setSyncRemember = useCallback(async (remember: boolean) => {
    if (!remember) {
      await clearSyncSecrets()
      setSyncSecretsInfo((prev) => ({ ...prev, remembered: false }))
      return
    }
    const saved = await saveCloudflareConfig(cfConfig, true)
    setSyncSecretsInfo((prev) => ({ ...prev, remembered: saved.remembered, available: saved.available }))
  }, [cfConfig])

  const dismissLegacyCredentialNotice = useCallback(() => {
    setSyncSecretsInfo((prev) => ({ ...prev, legacyDropped: [] }))
  }, [])

  const triggerCfTest = useCallback(
    async (customConfig?: CloudflareSyncConfig) => {
      return await testCloudflareConnection(customConfig || cfConfig)
    },
    [cfConfig]
  )

  const triggerCfBackup = useCallback(async (): Promise<SyncResult> => {
    setCfSyncStatus('syncing')
    setCfSyncMessage('正在备份到 Cloudflare...')
    const res = await pushToCloudflare(stateRef.current, cfConfig)
    if (res.success) {
      const now = Date.now()
      setCfSyncStatus('success')
      setCfSyncMessage(res.message)
      const nextCfg = { ...cfConfig, lastSyncTime: now }
      setCfConfig(nextCfg)
      await saveCloudflareConfig(nextCfg)
    } else {
      setCfSyncStatus('error')
      setCfSyncMessage(res.message)
    }
    return res
  }, [cfConfig])

  const triggerCfPull = useCallback(
    async (mode: 'merge' | 'overwrite' = 'merge'): Promise<SyncResult> => {
      setCfSyncStatus('syncing')
      setCfSyncMessage('正在从 Cloudflare 获取最新数据...')
      const res = await pullFromCloudflare(cfConfig)
      if (!res.success || !res.remoteState) {
        setCfSyncStatus('error')
        setCfSyncMessage(res.message)
        return { success: false, message: res.message }
      }

      /*
       * 设置从云端写回本地。
       *
       * 放在笔记处理之前：设置里包含主题、快捷键这些「下次进入就该生效」的
       * 项，笔记合并失败也不该把它们漏掉。
       *
       * 只有拉到设置时才写 —— 旧版本推的备份没有这个字段，不能因为「远端
       * 没有」就把本地设置清空。
       */
      let appliedSettings = 0
      if (res.remoteSettings) {
        appliedSettings = await applySettings(res.remoteSettings)
      }

      if (mode === 'merge') {
        const { mergedState, addedFromRemote, updatedFromRemote, removedFolders } =
          smartMergeNotes(stateRef.current, res.remoteState)
        await applyExternalState(mergedState)
        const now = Date.now()
        const nextCfg = { ...cfConfig, lastSyncTime: now }
        setCfConfig(nextCfg)
        await saveCloudflareConfig(nextCfg)
        setCfSyncStatus('success')
        const msg =
          `合并成功：新增 ${addedFromRemote} 篇，更新 ${updatedFromRemote} 篇` +
          (removedFolders > 0 ? `，${removedFolders} 个文件夹已被其他设备删除` : '') +
          (appliedSettings > 0 ? `，已恢复 ${appliedSettings} 项设置` : '')
        setCfSyncMessage(msg)
        return { success: true, message: msg, remoteTime: res.remoteTime }
      } else {
        /*
         * 覆盖：云端整份替换本地。文件夹也一起换 —— 覆盖的语义就是「完全听云端的」，
         * 这里若还保留本地 folders，就会留下「云端的文档 + 本地的文件夹」这种
         * 半吊子状态，文档的 folderId 大量对不上而全部落回未分类。
         */
        const overwritten: NotesState = {
          ...res.remoteState,
          folders: res.remoteState.folders || [],
        }
        await applyExternalState(overwritten)
        const now = Date.now()
        const nextCfg = { ...cfConfig, lastSyncTime: now }
        setCfConfig(nextCfg)
        await saveCloudflareConfig(nextCfg)
        setCfSyncStatus('success')
        const msg =
          `覆盖成功：已恢复 ${overwritten.notes.length} 篇文档` +
          (appliedSettings > 0 ? `，已恢复 ${appliedSettings} 项设置` : '')
        setCfSyncMessage(msg)
        return { success: true, message: msg, remoteTime: res.remoteTime }
      }
    },
    [cfConfig]
  )

  const restoreSnapshot = useCallback(
    async (id: string): Promise<boolean> => {
      const target = snapshots.find((s) => s.id === id)
      if (!target) return false

      // 恢复前先为当前状态创建一个 rollback_guard 备份，防止误操作
      await appendSnapshot(stateRef.current, 'rollback_guard')

      /*
       * 文件夹一起回滚：快照是「整份状态」，只回滚文档不回滚文件夹会留下
       * 「旧文档 + 新文件夹」的错位。
       *
       * 但 folders 字段是后加的，老快照里可能根本没存（undefined）。
       * 那种情况保留当前文件夹 —— 总好过把用户的文件夹一次清空。
       */
      const restored: NotesState = {
        ...target.state,
        folders: Array.isArray(target.state.folders)
          ? target.state.folders
          : stateRef.current.folders,
      }
      // 恢复的是整份旧状态，活动文档的正文很可能变回旧版 —— 必须让编辑器
      // 整篇重载，否则屏幕上还是新内容，跟「已恢复」的提示对不上
      const saved = await applyExternalState(restored)
      // 磁盘落盘失败时快照里的内容只在内存里 —— 不能报「恢复成功」骗用户
      return saved.ok
    },
    [snapshots, appendSnapshot, applyExternalState]
  )

  const deleteSnapshot = useCallback(async (id: string) => {
    setSnapshots((prev) => {
      const next = prev.filter((item) => item.id !== id)
      void saveBackupSnapshots(next)
      return next
    })
  }, [])

  const clearAllSnapshots = useCallback(async () => {
    setSnapshots([])
    await saveBackupSnapshots([])
  }, [])

  const createManualSnapshot = useCallback(async (): Promise<BackupSnapshot> => {
    return await appendSnapshot(stateRef.current, 'manual')
  }, [appendSnapshot])

  const contentRevision = activeId ? contentRevisions[activeId] ?? 0 : 0

  const contextValue = useMemo(
    () => ({
      ready,
      notes,
      activeId,
      activeNote,
      saveStatus,
      message,
      keyword,
      setKeyword,
      filteredNotes,
      trashed,
      aliveCount,
      scope,
      setScope,
      folders,
      handleCreateFolder,
      handleRenameFolder,
      handleDeleteFolder,
      handleToggleBookmark,
      handleMoveToFolder,
      handleSaveReadingBookmark,
      handleDeleteReadingBookmark,
      handleRestoreFromTrash: handleRestore,
      handlePurgeFromTrash: handlePurge,
      handleEmptyTrash,
      handleCreate,
      handleOpenSampleNote,
      handleSelect,
      handleDelete,
      handlePurge,
      handleRestore,
      handleRename,
      handleContentChange,
      handleExport,
      handleImport,
      insertText,
      registerInsertHandler,
      // 保存策略与手动保存
      contentRevision,
      saveNow,
      notesSave,
      updateNotesSave,
      // Cloudflare
      cfConfig,
      cfSyncStatus,
      cfSyncMessage,
      updateCfConfig,
      triggerCfTest,
      triggerCfBackup,
      triggerCfPull,
      syncSecretsInfo,
      setSyncRemember,
      dismissLegacyCredentialNotice,
      // 快照能力
      snapshots,
      restoreSnapshot,
      deleteSnapshot,
      clearAllSnapshots,
      createManualSnapshot,
      reloadNotes,
    }),
    [
      ready,
      notes,
      activeId,
      activeNote,
      saveStatus,
      message,
      keyword,
      setKeyword,
      filteredNotes,
      trashed,
      aliveCount,
      scope,
      setScope,
      folders,
      handleCreateFolder,
      handleRenameFolder,
      handleDeleteFolder,
      handleToggleBookmark,
      handleMoveToFolder,
      handleSaveReadingBookmark,
      handleDeleteReadingBookmark,
      handleRestore,
      handlePurge,
      handleEmptyTrash,
      handleCreate,
      handleOpenSampleNote,
      handleSelect,
      handleDelete,
      handleRename,
      handleContentChange,
      handleExport,
      handleImport,
      insertText,
      registerInsertHandler,
      contentRevision,
      saveNow,
      notesSave,
      updateNotesSave,
      cfConfig,
      cfSyncStatus,
      cfSyncMessage,
      updateCfConfig,
      triggerCfTest,
      triggerCfBackup,
      triggerCfPull,
      syncSecretsInfo,
      setSyncRemember,
      dismissLegacyCredentialNotice,
      snapshots,
      restoreSnapshot,
      deleteSnapshot,
      clearAllSnapshots,
      createManualSnapshot,
      reloadNotes,
    ]
  )

  return (
    <NotesContext.Provider value={contextValue}>
      {children}
    </NotesContext.Provider>
  )
}

export function useNotes() {
  const context = useContext(NotesContext)
  if (!context) {
    throw new Error('useNotes must be used within a NotesProvider')
  }
  return context
}
