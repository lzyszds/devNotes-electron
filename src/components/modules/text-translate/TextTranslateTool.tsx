import { platform } from '../../../platform'
import { memo, useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  ArrowRight,
  ArrowRightLeft,
  Check,
  ChevronDown,
  Copy,
  Languages,
  Loader2,
  ScanText,
  Settings2,
  TriangleAlert,
  Volume2,
  X,
} from 'lucide-react'
import { useHistoryContextMenu } from '../../../hooks/useHistoryContextMenu'
/* SplitPane 通用件的键空间；翻译页仍是自绘 splitter（双语卡片、气泡文案不同），只共用这份比例 */
const TRANSLATE_SPLIT_KEY = 'text-translate'
import { useIsMobile } from '../../../hooks/useIsMobile'
import { AUTO_TARGET, useTranslate, useTranslateOutput } from '../../../context/TranslateContext'
import Tooltip from '../../ui/Tooltip'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  ToolNotice,
  ToolShell,
  type SelectOption,
} from '../../ui'
import { copyText } from '../../../utils/clipboard'
import { useToast } from '../../ui/Toast'
import { useUiPrefsStore } from '../../../store/uiPrefsStore'
import {
  buildFallbackChain,
  describeProvider,
  isProvider,
  isProviderConfigured,
  loadTranslateConfig,
  providerLabel,
  resolveEffectiveOpenAI,
  subscribeTranslateConfig,
  type TranslateApiConfig,
} from '../../../utils/translateConfig'
import { loadAiChannel, subscribeAiChannel } from '../../../utils/aiChannel'
import { translateTextBatch, type TranslationAPI } from '../../../utils/jsonI18nTranslate'
import { openAppSettings } from '../../../utils/settingsBus'
import { speak } from '../../../utils/speechSettings'
import { AUTO_LANG, LANGUAGES, langName } from '../../../utils/languages'
import { dlog } from '../../../utils/debugLog'
import {
  beginOcrRun,
  failOcrRun,
  finishOcrRun,
  getOcrSnapshot,
  isCurrentOcrRun,
  subscribeOcrRun,
  takeOcrResult,
  updateOcrProgress,
} from '../../../utils/ocrRunStore'
import {
  subscribeTranslateInbox,
  takeTranslateRequest,
  type TranslateRequest,
} from '../../../utils/translateInbox'
import { translateStream } from '../../../utils/translateStream'
import { createTranslateOutputBuffer } from '../../../utils/translateOutputBuffer'
import { CHUNK_BYTE_LIMIT, toSegments, unwrapHardBreaks } from '../../../utils/translateTextSegments'
import {
  DEFAULT_TRANSLATE_PREFS,
  loadTranslatePrefs,
  saveTranslatePrefs,
  type TranslatePrefs,
} from '../../../utils/translatePrefs'
import {
  OCR_LANGUAGES,
  recognizeText,
  type OcrLanguage,
} from '../../../utils/ocr'
import OcrProgressBar from './OcrProgressBar'
import TranslateHistoryPopover from './TranslateHistoryPopover'
import LiveTranslateTimer from './LiveTranslateTimer'

const API_OPTIONS: SelectOption<TranslationAPI>[] = [
  { value: 'tencent', label: '腾讯云 TMT' },
  { value: 'volcengine', label: '火山翻译' },
  { value: 'gtx', label: 'GTX' },
  { value: 'mymemory', label: 'MyMemory' },
  { value: 'openai', label: 'OpenAI 兼容' },
  { value: 'libretranslate', label: 'LibreTranslate' },
]

/** 翻译页组件的挂载序号，仅用于调试日志 */
let translateMountSeq = 0

/** 源语言多一个「自动检测」 */
const SOURCE_OPTIONS: SelectOption[] = [
  { value: AUTO_LANG, label: '自动检测' },
  ...LANGUAGES.map((item) => ({ value: item.code, label: item.name })),
]

const TARGET_OPTIONS: SelectOption[] = LANGUAGES.map((item) => ({
  value: item.code,
  label: item.name,
}))

/** 常用语言快捷列表：只保留中英（其余语言在下方全部语言中按需选取） */
const SOURCE_QUICK = [AUTO_LANG, 'zh', 'en']
const TARGET_QUICK = ['zh', 'en']

const OCR_SHORT_LABEL: Record<string, string> = {
  'chi_sim+eng': '中/英',
  eng: '英文',
  chi_sim: '中文',
  jpn: '日文',
  kor: '韩文',
}

/*
 * 「自动双向」哨兵值 AUTO_TARGET 与「我的语言」的持久化都归模块 context 管
 * （见 context/TranslateContext.tsx）—— 专属侧边栏要读同一份语言偏好。
 */

/** 「我的语言」对应的另一半；没列到的语言统一配英文 */
const COUNTERPART: Record<string, string> = {
  zh: 'en',
  'zh-TW': 'en',
  en: 'zh',
}

/**
 * 粗略判断一段文本是不是中文。
 *
 * 按「汉字数 vs 英文单词数」比而不是按字母数比：技术文档里一段中文常夹着几个
 * 驼峰标识（如 ToolHistoryOverlay / toLocaleString），按字母数一个词就抵 18 个字，
 * 会把整段中文误判成英文。按单词计数后，中英混排的技术句子也能稳稳判对方向。
 * 只取前 400 字采样：开头就足以定调，没必要全文扫一遍。
 */
function looksChinese(text: string): boolean {
  const sample = text.slice(0, 400)
  const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length
  const latinWords = (sample.match(/[a-zA-Z]+/g) || []).length
  return cjk > 0 && cjk >= latinWords
}

/** 按「我的语言」和输入内容，定出这次该译到哪种语言 */
function resolveAutoTarget(text: string, primary: string): string {
  const counterpart = COUNTERPART[primary] ?? 'en'
  const isPrimary = primary.startsWith('zh') ? looksChinese(text) : !looksChinese(text)
  return isPrimary ? counterpart : primary
}

/** 实时自动翻译的防抖时长 */
const AUTO_DEBOUNCE_MS = 300

/* 高频流式内容单独订阅；memo 挡住输入时对已有长译文的无关更新。 */
const TranslationOutput = memo(function TranslationOutput({
  isTranslating,
  progress,
  containerRef,
}: {
  isTranslating: boolean
  progress: { current: number; total: number }
  containerRef?: React.RefObject<HTMLDivElement | null>
}) {
  const output = useTranslateOutput()
  return (
    <div
      ref={containerRef}
      className="flex-1 select-text overflow-y-auto whitespace-pre-wrap break-words text-[16px] leading-[1.85] tracking-[-0.01em] text-notion-ink dark:text-[#ECECEB]"
    >
      {output ? (
        output
      ) : isTranslating ? (
        <span className="inline-flex items-center gap-2 text-[14px] text-notion-muted">
          <Loader2 size={14} className="animate-spin flex-shrink-0 text-notion-ink dark:text-[#ECECEB]" />
          <span>翻译中{progress.total > 0 ? ` ${progress.current}/${progress.total}` : '…'}</span>
        </span>
      ) : (
        <span className="text-notion-faint dark:text-[#6B6A67] select-none">译文将实时在此呈现…</span>
      )}
    </div>
  )
})

/** 译文页眉标里的朗读按钮：单独订阅 output，避免流式输出拖累整页重渲染 */
const TranslationSpeakButton = memo(function TranslationSpeakButton({ lang }: { lang: string }) {
  const output = useTranslateOutput()
  const { showToast } = useToast()
  return (
    <Tooltip content="朗读译文" disabled={!output}>
      <button
        type="button"
        onClick={() => {
          if (!speak(output, lang)) showToast('当前环境不支持朗读', 'error')
        }}
        disabled={!output}
        className="h-6 w-6 rounded-md inline-flex items-center justify-center text-notion-muted hover:text-notion-ink hover:bg-notion-150 dark:hover:text-[#ECECEB] dark:hover:bg-[#262625] transition-colors disabled:opacity-30 disabled:pointer-events-none"
      >
        <Volume2 size={14} />
      </button>
    </Tooltip>
  )
})

/** 悬浮 Dock 右端主复制按钮：单独订阅 output，原地完成复制对勾反馈 */
const DockCopyButton = memo(function DockCopyButton() {
  const output = useTranslateOutput()
  const { showToast } = useToast()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(() => () => {
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
  }, [])

  const handleCopy = async () => {
    if (!output) return
    const ok = await copyText(output)
    if (!ok) {
      showToast('复制失败', 'error')
      return
    }
    if (timerRef.current !== null) window.clearTimeout(timerRef.current)
    setCopied(true)
    timerRef.current = window.setTimeout(() => {
      setCopied(false)
      timerRef.current = null
    }, 1400)
  }

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      disabled={!output}
      className={`h-7 w-[92px] justify-center rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 disabled:opacity-35 disabled:pointer-events-none ${copied
        ? 'bg-emerald-600 text-white'
        : 'bg-notion-char text-white hover:bg-[#2E2E2E] dark:bg-[#ECECEB] dark:text-notion-ink dark:hover:bg-white'
        }`}
    >
      {copied ? <Check size={13} strokeWidth={2.5} /> : <Copy size={12.5} />}
      <span>{copied ? '已复制' : '复制译文'}</span>
    </button>
  )
})

export default function TextTranslateTool({ isActive = true }: { isActive?: boolean }) {
  /*
   * 挂载/卸载留痕。冷启动第一次截图出现「已订阅但没收到图」时，这两个日志能
   * 直接区分两种情况：StrictMode 双挂载、或组件被反复卸载重挂（切页动画把
   * 翻译页整个换掉了）。
   */
  useEffect(() => {
    const instance = ++translateMountSeq
    dlog('[translate] 组件挂载 #' + instance)
    return () => dlog('[translate] 组件卸载 #' + instance)
  }, [])

  // 语言偏好、输入输出、历史都在模块 context 里：专属侧边栏与这里共用同一份数据
  const {
    input,
    setInput,
    setOutput,
    sourceLang,
    setSourceLang,
    targetLang,
    setTargetLang,
    primaryLang,
    setPrimaryLang,
    swapLanguages,
    history,
    saveHistory,
    clearHistory,
    removeHistoryItem,
    useHistoryItem,
    isTranslating,
    setIsTranslating,
    elapsed,
    setElapsed,
  } = useTranslate()

  /*
   * 引擎、实时翻译、合并断行、识别语言 —— 四项都存盘。
   *
   * 原来都是写死初值的 useState，切走再回来就重置：用户选了 OpenAI，
   * 下次进来又变回 LibreTranslate。初始化先用默认值渲染，挂载后异步
   * 读盘补齐（读盘是 IPC，不能阻塞首帧）。
   */
  const [prefs, setPrefs] = useState<TranslatePrefs>(DEFAULT_TRANSLATE_PREFS)
  const { api, autoTranslate, unwrapLines, ocrLang } = prefs
  const prefsLoadedRef = useRef(false)

  /** 改一项就同步状态；实际落盘移至后台 effect，不阻塞当前帧交互 */
  const patchPrefs = (patch: Partial<TranslatePrefs>) => {
    setPrefs((prev) => ({ ...prev, ...patch }))
  }
  const setApi = (value: TranslationAPI) => patchPrefs({ api: value })
  const setAutoTranslate = (value: boolean) => patchPrefs({ autoTranslate: value })
  const setUnwrapLines = (value: boolean) => patchPrefs({ unwrapLines: value })
  const setOcrLang = (value: OcrLanguage) => patchPrefs({ ocrLang: value })

  const isMobile = useIsMobile()
  const isDesktop = !isMobile

  /*
   * 左右分栏比例：默认 0.5（各占 50%）。
   * 拖拽期间用局部 state 驱动以达到 60fps 平滑过渡，松手（pointerUp）时写盘持久化。
   *
   * 持久化目的地是 uiPrefsStore（与工具页 SplitPane 共用同一个键空间），
   * 不再和语言 / 接口配置混在 translatePrefs 里。翻译页仍保留自绘 splitter：
   * 它是双语两张卡，比例气泡要带「原文 / 译文」标签，和通用件的外观要求不同。
   */
  const setSplitRatioStore = useUiPrefsStore((s) => s.setSplitRatio)
  const [splitRatio, setSplitRatio] = useState<number>(() => {
    const fromStore = useUiPrefsStore.getState().splitRatios[TRANSLATE_SPLIT_KEY]
    return typeof fromStore === 'number' ? fromStore : 0.5
  })
  /** store 里还没有这条比例（首次打开 / 刚升级）时读一次旧偏好，读到了就回写 store */
  const splitMigratedRef = useRef(false)
  useEffect(() => {
    if (splitMigratedRef.current) return
    splitMigratedRef.current = true
    if (typeof useUiPrefsStore.getState().splitRatios[TRANSLATE_SPLIT_KEY] === 'number') return
    void loadTranslatePrefs().then((saved) => {
      if (typeof saved.splitRatio !== 'number') return
      setSplitRatio(saved.splitRatio)
      splitRatioRef.current = saved.splitRatio
      setSplitRatioStore(TRANSLATE_SPLIT_KEY, saved.splitRatio)
    })
  }, [setSplitRatioStore])
  const isDraggingSplitRef = useRef(false)
  const [isDraggingSplit, setIsDraggingSplit] = useState(false)
  const splitContainerRef = useRef<HTMLDivElement>(null)
  const splitRatioRef = useRef(splitRatio)
  splitRatioRef.current = splitRatio

  // store 里另一处改了同一条比例（设置页复原、云端同步写回）时跟随，拖拽中不打断
  const storedSplitRatio = useUiPrefsStore((s) => s.splitRatios[TRANSLATE_SPLIT_KEY])
  useEffect(() => {
    if (isDraggingSplitRef.current) return
    if (typeof storedSplitRatio !== 'number') return
    setSplitRatio(storedSplitRatio)
    splitRatioRef.current = storedSplitRatio
  }, [storedSplitRatio])

  /*
   * 左右分栏 Splitter 拖拽逻辑：
   * 采用 PointerCapture 保证鼠标移出分栏条甚至移出窗口也不会断流；
   * 拖拽期间实时计算 splitRatio（20% ~ 80% 安全区间），避免卡片被挤扁；
   * 拖拽中给外层容器加 select-none，防止文本误选；
   * 拖拽结束（pointerUp）时异步写盘持久化到偏好存储中。
   */
  const handleSplitPointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const container = splitContainerRef.current
    if (!container) return
    e.currentTarget.setPointerCapture(e.pointerId)
    isDraggingSplitRef.current = true
    setIsDraggingSplit(true)
  }, [])

  const handleSplitPointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplitRef.current) return
    const container = splitContainerRef.current
    if (!container) return
    const rect = container.getBoundingClientRect()
    if (rect.width <= 0) return
    const offsetX = e.clientX - rect.left
    const clampedRatio = Math.min(Math.max(offsetX / rect.width, 0.2), 0.8)
    splitRatioRef.current = clampedRatio
    setSplitRatio(clampedRatio)
  }, [])

  const handleSplitPointerUp = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingSplitRef.current) return
    isDraggingSplitRef.current = false
    setIsDraggingSplit(false)
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch { }
    setSplitRatioStore(TRANSLATE_SPLIT_KEY, splitRatioRef.current)
  }, [setSplitRatioStore])

  /** 双击分栏条快速复原为 1:1 等分 */
  const handleSplitDoubleClick = useCallback(() => {
    splitRatioRef.current = 0.5
    setSplitRatio(0.5)
    setSplitRatioStore(TRANSLATE_SPLIT_KEY, 0.5)
  }, [setSplitRatioStore])

  useEffect(() => {
    void loadTranslatePrefs().then((saved) => {
      setPrefs(saved)
      prefsLoadedRef.current = true
    })
  }, [])

  // 偏好变更后异步写盘，避免在交互主链路内同步执行 IPC 引发掉帧
  useEffect(() => {
    if (!prefsLoadedRef.current) return
    void saveTranslatePrefs(prefs)
  }, [prefs])

  const [translateConfig, setTranslateConfig] = useState<TranslateApiConfig | null>(null)
  const [progress, setProgress] = useState({ current: 0, total: 0 })
  const [error, setError] = useState('')
  const [showHistory, setShowHistory] = useState(false)
  const [sourceMenuOpen, setSourceMenuOpen] = useState(false)
  const [targetMenuOpen, setTargetMenuOpen] = useState(false)
  const [engineMenuOpen, setEngineMenuOpen] = useState(false)
  const [ocrLangMenuOpen, setOcrLangMenuOpen] = useState(false)
  /*
   * 识别进度与结果放在模块级 store 里（utils/ocrRunStore）：
   * Keep-Alive 环境下本组件可能被卸载重建，状态不能跟着实例一起丢。
   */
  const ocrSnapshot = useSyncExternalStore(subscribeOcrRun, getOcrSnapshot, getOcrSnapshot)
  const { showToast } = useToast()

  // 代际 id：翻译请求没有 AbortSignal，用它在响应回来时丢弃过期的结果
  const runIdRef = useRef(0)
  /**
   * 正在跑的流式请求。
   *
   * 自动翻译每次输入都会触发新请求，旧的若不断开，两股译文会交错着往
   * 结果区写。代际 id 只挡「写入」，断流还得靠它。
   */
  const streamAbortRef = useRef<AbortController | null>(null)
  const requestAbortRef = useRef<AbortController | null>(null)
  const busyRef = useRef(false)
  const [isComposing, setIsComposing] = useState(false)

  /**
   * 作废「正在跑的这次翻译」：递增代际、断流、立刻解除忙碌。
   *
   * 输入一变就同步调它 —— 旧请求的迟到结果写不进来，新的自动翻译也不会
   * 被上一轮的忙碌状态挡在门外（原来要等旧请求自己结束，长文下能拖好几秒）。
   */
  const cancelTranslation = () => {
    ++runIdRef.current
    streamAbortRef.current?.abort()
    streamAbortRef.current = null
    requestAbortRef.current?.abort()
    requestAbortRef.current = null
    busyRef.current = false
    setIsTranslating(false)
  }

  /*
   * 当前引擎实际用到的配置，变化时要作废旧译文。只比这一段而不是整个对象：
   * GTX / MyMemory 与自定义接口无关，OpenAI 的改动也不该影响 LibreTranslate
   * 的请求 —— 否则在设置里改个无关项就把手头这轮翻译掐掉了。
   */
  const activeProviderConfig =
    api === 'openai'
      ? JSON.stringify(translateConfig?.openai ?? null)
      : api === 'libretranslate'
        ? JSON.stringify(translateConfig?.libretranslate ?? null)
        : ''

  useEffect(() => {
    cancelTranslation()
    return () => {
      ++runIdRef.current
      streamAbortRef.current?.abort()
      streamAbortRef.current = null
      requestAbortRef.current?.abort()
      requestAbortRef.current = null
      busyRef.current = false
    }
  }, [input, sourceLang, targetLang, primaryLang, api, unwrapLines, activeProviderConfig])

  /** 输入框与译文区引用：切进翻译页自动聚焦输入框，Ctrl+A / Cmd+A 优先全选输入框而非整页 */
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const outputWrapRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!isActive) return

    const focus = () => inputRef.current?.focus()

    // 切进翻译页（含 Keep-Alive 从隐藏恢复）以及冷启动后等布局落定再聚焦，
    // 防止焦点停在左侧栏按钮上导致 Ctrl+A / Cmd+A 全选整个应用画布
    const raf = requestAnimationFrame(focus)
    const timer = window.setTimeout(focus, 40)

    /*
     * 还要覆盖「本来就在翻译页，只是窗口被隐藏」这条路径 ——
     * 仅在 isActive 为 true 时监听窗口级 focus，避免后台隐藏态抢焦点。
     */
    window.addEventListener('focus', focus)
    return () => {
      cancelAnimationFrame(raf)
      window.clearTimeout(timer)
      window.removeEventListener('focus', focus)
    }
  }, [isActive])

  useEffect(() => {
    if (!isActive) return

    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'a') return

      const active = document.activeElement as HTMLElement | null
      // 弹层/设置/命令面板或其他输入控件内，交由其自身处理
      if (active?.closest('[role="dialog"], [role="menu"], [data-radix-popper-content-wrapper]')) return
      if (
        active &&
        active !== inputRef.current &&
        (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)
      ) {
        return
      }
      // 若光标/选区明确落在右侧译文区内，仅全选译文区自身，避免浏览器顺带全选整页 UI
      const selNode = window.getSelection()?.anchorNode
      if (outputWrapRef.current && ((active && outputWrapRef.current.contains(active)) || (selNode && outputWrapRef.current.contains(selNode)))) {
        event.preventDefault()
        const range = document.createRange()
        range.selectNodeContents(outputWrapRef.current)
        const selection = window.getSelection()
        selection?.removeAllRanges()
        selection?.addRange(range)
        return
      }

      const textarea = inputRef.current
      if (!textarea) return
      event.preventDefault()
      textarea.focus()
      textarea.select()
    }

    window.addEventListener('keydown', onKeyDown, true)
    return () => window.removeEventListener('keydown', onKeyDown, true)
  }, [isActive])

  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      useHistoryItem(item.data)
      setShowHistory(false)
    },
    onRemove: removeHistoryItem,
  })

  // 跟随设置弹窗里的接口配置与 AI 渠道配置（开启「复用 AI 渠道」时改 AI 渠道立即生效）
  useEffect(() => {
    loadTranslateConfig().then(setTranslateConfig)
    void loadAiChannel()
    const offTranslate = subscribeTranslateConfig(setTranslateConfig)
    const offAi = subscribeAiChannel(() => {
      setTranslateConfig((prev) => (prev ? { ...prev } : prev))
    })
    return () => {
      offTranslate()
      offAi()
    }
  }, [])

  // 自动双向时方向随输入走；手动选了语言就照手动来
  const effectiveTarget =
    targetLang === AUTO_TARGET ? resolveAutoTarget(input, primaryLang) : targetLang

  const needsConfig = isProvider(api) &&
    (translateConfig?.provider !== api || !isProviderConfigured(translateConfig))
  // MyMemory 不支持自动检测：langpair=auto|xx 不被接受，它会把原文当译文静默返回
  const mymemoryAutoBlocked = api === 'mymemory' && sourceLang === AUTO_LANG
  // 空输入 / 正在翻译 / 引擎与源语言冲突，这三种情况都不发起翻译
  const canTranslate = !!input.trim() && !isTranslating && !isComposing && !mymemoryAutoBlocked

  const engineSummary =
    api === 'gtx'
      ? 'GTX 免费接口 · 无需配置'
      : api === 'mymemory'
        ? 'MyMemory 免费接口 · 需指定源语言'
        : describeProvider(translateConfig)

  // 选源语言时顺带记下「最近一次明确选择」，交换语言要用它兜底 —— context 内部处理
  const handleSourceChange = setSourceLang

  const handleSwap = swapLanguages

  /**
   * 流式翻译：边收边把累积的译文写进结果区。
   *
   * 不做分段 —— 流式本身就解决了「长文本等太久」，再切段反而会得到一堆
   * 各自不连贯的片段（模型看不到上下文）。整段丢给它，逐字吐出来。
   */
  const fallbackLabelOf = (engine: TranslationAPI): string =>
    API_OPTIONS.find((item) => item.value === engine)?.label ?? engine

  const inferSourceForMyMemory = (text: string): string => {
    if (sourceLang !== AUTO_LANG) return sourceLang
    // MyMemory 不接受 auto，简单按是否含中文字符推断，避免直接报错跳过
    return /[\u4e00-\u9fff]/.test(text) ? 'zh' : 'en'
  }

  /**
   * 主渠道失败时并发竞速兜底：
   * 所有候选备用引擎同时发起，单个 5s 超时熔断，谁先成功就立刻采纳并中止其余请求，
   * 彻底避免串行轮换「一个超时等完再试下一个」的卡顿体感。
   */
  const tryFallbackTranslate = async (
    primary: TranslationAPI,
    text: string,
    myId: number,
    startedAt: number,
    target: string,
    primaryError: string,
  ): Promise<boolean> => {
    const chain = buildFallbackChain(primary, translateConfig)
    if (chain.length === 0) return false
    const effectiveOpenAI = resolveEffectiveOpenAI(translateConfig)
    const effectiveConfig: TranslateApiConfig | undefined = translateConfig
      ? { ...translateConfig, provider: 'openai', openai: effectiveOpenAI }
      : undefined

    const runnable = chain.filter((candidate) => {
      if (candidate !== 'mymemory') return true
      return inferSourceForMyMemory(text) !== target
    })
    if (runnable.length === 0) return false

    const raceControllers: AbortController[] = []
    const cancelOthers = (winner?: AbortController) => {
      for (const ctrl of raceControllers) {
        if (ctrl !== winner) ctrl.abort()
      }
    }

    const winner = await new Promise<{ api: TranslationAPI; output: string } | null>((resolve) => {
      let settled = false
      let pending = runnable.length
      const doneFail = () => {
        pending -= 1
        if (pending === 0 && !settled) {
          settled = true
          resolve(null)
        }
      }

      for (const candidate of runnable) {
        const controller = new AbortController()
        raceControllers.push(controller)
        const timer = window.setTimeout(() => controller.abort(), 5000)
        const resolvedSource =
          candidate === 'mymemory' ? inferSourceForMyMemory(text) : sourceLang
        const segments = toSegments(
          unwrapLines ? unwrapHardBreaks(text) : text,
          CHUNK_BYTE_LIMIT[candidate],
        )
        const indexes = segments
          .map((segment, index) => (segment.translate ? index : -1))
          .filter((index) => index >= 0)

        void translateTextBatch({
          texts: indexes.map((index) => segments[index].text),
          sourceLang: resolvedSource,
          targetLang: target,
          api: candidate,
          providerConfig: candidate === 'openai' ? effectiveConfig : (translateConfig ?? undefined),
          shouldStop: () => settled || myId !== runIdRef.current,
          signal: controller.signal,
        })
          .then((result) => {
            window.clearTimeout(timer)
            if (settled || myId !== runIdRef.current) return
            if (result.ok) {
              settled = true
              cancelOthers(controller)
              const merged = segments.slice()
              indexes.forEach((segmentIndex, order) => {
                merged[segmentIndex] = {
                  text: result.results[order] ?? segments[segmentIndex].text,
                  translate: false,
                }
              })
              resolve({ api: candidate, output: merged.map((segment) => segment.text).join('') })
              return
            }
            doneFail()
          })
          .catch(() => {
            window.clearTimeout(timer)
            doneFail()
          })
      }
    })

    cancelOthers()
    if (myId !== runIdRef.current) return true
    if (winner) {
      setOutput(winner.output)
      reportTranslateTime(Math.round(performance.now() - startedAt))
      setError('')
      showToast(
        `${fallbackLabelOf(primary)} 不可用，已快速切换至 ${fallbackLabelOf(winner.api)}`,
        'info',
      )
      const from = sourceLang === AUTO_LANG ? '自动检测' : langName(sourceLang)
      saveHistory(text, `翻译: ${from} → ${langName(target)}`)
      return true
    }

    if (primaryError && myId === runIdRef.current) {
      setError(`${primaryError}\n\n已并发尝试备用引擎（${runnable.map(fallbackLabelOf).join(' / ')}），均未在 5s 内成功。`)
    }
    return false
  }

  const runStreaming = async (
    text: string,
    myId: number,
    startedAt: number,
    target: string,
  ) => {
    const effectiveOpenAI = resolveEffectiveOpenAI(translateConfig)
    if (!effectiveOpenAI.baseUrl.trim()) return
    // 上一轮还没结束就开新的，会让两股译文交错着写进结果区
    streamAbortRef.current?.abort()
    const controller = new AbortController()
    streamAbortRef.current = controller
    const outputBuffer = createTranslateOutputBuffer((full) => {
      if (myId === runIdRef.current) setOutput(full)
    })
    controller.signal.addEventListener('abort', outputBuffer.cancel, { once: true })

    try {
      const result = await translateStream({
        text,
        sourceLang,
        targetLang: target,
        config: effectiveOpenAI,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          // 已经有更新的请求在跑，这次的结果丢掉
          if (myId !== runIdRef.current) return
          outputBuffer.push(full)
        },
      })

      if (myId !== runIdRef.current) return
      outputBuffer.flush()
      if (result.ok) {
        setOutput(result.text)
        reportTranslateTime(Math.round(performance.now() - startedAt))
        const from = sourceLang === AUTO_LANG ? '自动检测' : langName(sourceLang)
        saveHistory(text, `翻译: ${from} → ${langName(target)}`)
        return
      }
      if (result.error === '已取消') return
      const recovered = await tryFallbackTranslate(
        'openai',
        text,
        myId,
        startedAt,
        target,
        result.error || 'AI 翻译失败',
      )
      if (!recovered && myId === runIdRef.current) {
        if (!buildFallbackChain('openai', translateConfig).length) {
          setError(result.error || 'AI 翻译失败')
        }
        // 部分译文也留着，比清空更有用
        if (result.text) setOutput(result.text)
        reportTranslateTime(Math.round(performance.now() - startedAt))
      }
    } catch (e) {
      if (myId === runIdRef.current) {
        const msg = '翻译过程中出错: ' + (e as Error).message
        const recovered = await tryFallbackTranslate('openai', text, myId, startedAt, target, msg)
        if (!recovered && !buildFallbackChain('openai', translateConfig).length) {
          setError(msg)
        }
      }
    } finally {
      outputBuffer.cancel()
      controller.signal.removeEventListener('abort', outputBuffer.cancel)
      if (streamAbortRef.current === controller) streamAbortRef.current = null
      if (myId === runIdRef.current) {
        busyRef.current = false
        setIsTranslating(false)
      }
    }
  }

  /**
   * 最近一次「截图识别」的耗时，等着和紧随其后的那次翻译拼成一条记录。
   *
   * 用 ref 而不是 state：它只是给 reportTranslateTime 读的临时值，
   * 放进 state 反而会让每次翻译都多一轮渲染。
   */
  const ocrTimingRef = useRef<{ ocrMs: number } | null>(null)
  /** 状态栏上展示的耗时组合（识别 / 翻译 / 合计） */
  const [ocrTiming, setOcrTiming] = useState<{
    ocrMs: number
    translateMs?: number
    combinedMs?: number
  } | null>(null)

  /**
   * 翻译耗时的唯一出口。
   *
   * 除了「只翻译」的 ms，还顺手记下一个组合耗时：
   *  - 截图识别 → 自动翻译：记录 = 识别 + 翻译；
   *  - 普通翻译：记录 = 翻译。
   * 状态栏显示哪个见后面的 render，两段都能看到，不必自己相加。
   */
  const reportTranslateTime = (ms: number) => {
    setElapsed(ms)
    const ocr = ocrTimingRef.current
    if (ocr) {
      setOcrTiming({ ...ocr, translateMs: ms, combinedMs: ocr.ocrMs + ms })
    } else {
      setOcrTiming(null)
    }
  }

  const handleTranslate = async () => {
    if (!input.trim() || busyRef.current || isComposing || mymemoryAutoBlocked) return
    dlog('[translate] 开始翻译，输入长度', input.length)
    // 翻译真的起来了：截图的看门狗不必再补
    ocrTranslatePendingRef.current = 0
    window.clearTimeout(ocrTranslateWatchdogRef.current)

    if (needsConfig) {
      // 开启自动容灾时，主渠道未配置不直接拦死，自动降级到免配置引擎
      if (translateConfig?.autoFallback !== false) {
        const myId = ++runIdRef.current
        const text = input
        const startedAt = performance.now()
        setError('')
        busyRef.current = true
        setIsTranslating(true)
        try {
          await tryFallbackTranslate(
            api,
            text,
            myId,
            startedAt,
            effectiveTarget,
            `尚未配置「${providerLabel(api as 'openai' | 'libretranslate')}」接口`,
          )
        } finally {
          if (myId === runIdRef.current) {
            busyRef.current = false
            setIsTranslating(false)
          }
        }
        return
      }
      setError(
        `尚未配置「${providerLabel(api as 'openai' | 'libretranslate')}」接口。\n\n` +
        '请点击顶部的「未配置」按钮，或从顶栏进入设置填写后重试。'
      )
      return
    }

    setError('')
    busyRef.current = true
    setIsTranslating(true)
    setProgress({ current: 0, total: 0 })

    const myId = ++runIdRef.current
    const text = input
    const startedAt = performance.now()
    /* 记下一次翻译真正的起点：截图识别后的翻译要能把两段耗时合并显示 */

    /*
     * OpenAI 兼容接口走流式：文字边生成边显示，不用干等整段翻译完。
     * LibreTranslate 之类的接口没有流式能力，保持原来的整段返回。
     */
    if (api === 'openai' && resolveEffectiveOpenAI(translateConfig).baseUrl.trim()) {
      await runStreaming(text, myId, startedAt, effectiveTarget)
      return
    }

    const controller = new AbortController()
    requestAbortRef.current = controller
    try {
      const segments = toSegments(unwrapLines ? unwrapHardBreaks(text) : text, CHUNK_BYTE_LIMIT[api])
      const indexes = segments
        .map((segment, index) => (segment.translate ? index : -1))
        .filter((index) => index >= 0)

      const result = await translateTextBatch({
        texts: indexes.map((index) => segments[index].text),
        sourceLang,
        targetLang: effectiveTarget,
        api,
        providerConfig: translateConfig ?? undefined,
        shouldStop: () => myId !== runIdRef.current,
        signal: controller.signal,
        onProgress: (done, total) => {
          if (myId === runIdRef.current) setProgress({ current: done, total })
        },
      })

      // 已经有更新的请求在跑，这次的结果直接丢掉，免得旧译文盖掉新的
      if (myId !== runIdRef.current) return

      if (!result.ok) {
        const recovered = await tryFallbackTranslate(
          api,
          text,
          myId,
          startedAt,
          effectiveTarget,
          result.error || '翻译失败',
        )
        if (recovered) return
      }

      const merged = segments.slice()
      indexes.forEach((segmentIndex, order) => {
        merged[segmentIndex] = {
          text: result.results[order] ?? segments[segmentIndex].text,
          translate: false,
        }
      })

      setOutput(merged.map((segment) => segment.text).join(''))
      reportTranslateTime(Math.round(performance.now() - startedAt))
      // 即使部分失败也把已拿到的译文显示出来（失败块回落原文）
      if (!result.ok && result.error && !buildFallbackChain(api, translateConfig).length) {
        setError(result.error)
      }

      if (result.ok) {
        const from = sourceLang === AUTO_LANG ? '自动检测' : langName(sourceLang)
        saveHistory(text, `翻译: ${from} → ${langName(effectiveTarget)}`)
      }
    } catch (e) {
      if (myId === runIdRef.current) {
        const msg = '翻译过程中出错: ' + (e as Error).message
        const recovered = await tryFallbackTranslate(api, text, myId, startedAt, effectiveTarget, msg)
        if (!recovered && !buildFallbackChain(api, translateConfig).length) {
          setError(msg)
        }
      }
    } finally {
      if (requestAbortRef.current === controller) requestAbortRef.current = null
      if (myId === runIdRef.current) {
        busyRef.current = false
        setIsTranslating(false)
      }
    }
  }

  // 实时翻译的定时器要用到「最新那次渲染的 handleTranslate」，
  // 而它每次渲染都会重建 —— 直接进依赖数组会把自己无限重启，所以走 ref。
  const translateRef = useRef(handleTranslate)
  translateRef.current = handleTranslate

  /**
   * 截图取字：收到图片 → OCR → 填进输入框并翻译。
   *
   * 开着自动翻译会走下面那条 debounce，所以填完 input 什么都不用做，
   * 翻译会自己跟上；这里只需要在关掉自动翻译时手动触发一次。
   */
  /**
   * 截图识别是否在等一次自动翻译。
   *
   * 冷启动后第一次截图时，翻译页是刚挂载的：`input` 从空变成识别结果，自动
   * 翻译那条 300ms 防抖会起跑；但同一时刻挂载流程里还有别的 effect 在跑，
   * 实测那次翻译会被「切页/挂载」撞掉（用户看到的就是只填了原文没出译文）。
   * 所以截图这条路自己记一笔，翻译丢了就补一次。
   */
  const ocrTranslatePendingRef = useRef(0)
  /** 上面那笔「待翻译」的看门狗计时器 */
  const ocrTranslateWatchdogRef = useRef(0)

  /**
   * 处理一件排队来的活（截图识别 / 待翻译文字）。
   *
   * 活由 utils/translateInbox 收件，这里在挂载后与「有新活」时来取。
   * 不在本组件里直接监听 IPC：翻译页是懒加载的，冷启动第一次截图时它还不存在。
   */
  const runRequest = useCallback(async (request: TranslateRequest) => {
    if (request.kind === 'text') {
      setInput(request.text)
      // 纯文字直接翻，不必等自动翻译的防抖（用户是明确点了「翻译这段」）
      window.setTimeout(() => void translateRef.current(), 0)
      return
    }

    /*
     * 截图识别：状态全部写进 ocrRunStore，而不是本组件的 state。
     *
     * 这样即使本组件在识别途中被卸载重建（Keep-Alive / Suspense 都可能），
     * 进度仍然在 store 里继续更新，结果也会落在新挂载的实例上 —— 不会出现
     * 「识别时看不到进度、识别完才突然冒出来」。
     */
    const seq = beginOcrRun()
    setError('')
    dlog('[translate] 收到图片，开始识别 seq', seq)

    try {
      const text = await recognizeText(request.dataUrl, {
        lang: ocrLang,
        onProgress: (p) => updateOcrProgress(seq, p),
      })
      if (!isCurrentOcrRun(seq)) return

      if (!text) {
        failOcrRun(seq)
        setError('没有从这张图里识别出文字，换个区域或换个语言试试')
        return
      }

      dlog('[translate] 识别完成，seq', seq, 'autoTranslate =', autoTranslate)
      finishOcrRun(seq, text)

      /*
       * 记下「这次识别还在等译文」：handleTranslate 一旦真的启动就会把它清掉，
       * 2.5s 后还没清就说明自动翻译那次被吞了（冷启动挂载/切页时会发生），
       * 由看门狗补一次。只在开着自动翻译时需要 —— 关着的话下面立刻手动翻。
       */
      ocrTranslatePendingRef.current = autoTranslate ? seq : 0
      window.clearTimeout(ocrTranslateWatchdogRef.current)
      ocrTranslateWatchdogRef.current = window.setTimeout(() => {
        // 防抖 300ms + 挂载余量，2.5s 还没看到翻译启动就补一次
        dlog('[translate] 看门狗触发，补一次翻译；pending =', ocrTranslatePendingRef.current, 'seq =', seq)
        if (ocrTranslatePendingRef.current !== seq || !isCurrentOcrRun(seq)) return
        ocrTranslatePendingRef.current = 0
        void translateRef.current()
      }, 2500)
      // 关掉自动翻译时不会有 debounce 兜底，这里补一次
      if (!autoTranslate) window.setTimeout(() => void translateRef.current(), 0)
    } catch (e) {
      if (!isCurrentOcrRun(seq)) return
      failOcrRun(seq)
      setError('识别失败：' + (e instanceof Error ? e.message : String(e)))
    }
  }, [autoTranslate, ocrLang, setError, setInput])

  /*
   * 识别结果从 store 取出来填进输入框。
   *
   * 放在渲染期的 effect 里而不是识别完成时直接 setInput：组件可能是重挂后的
   * 新实例，只有它在跑 effect 才说明已经就绪。
   */
  useEffect(() => {
    const result = takeOcrResult()
    if (!result) return
    setInput(result.text)
    // 记下识别耗时：紧接着的翻译会把两段拼成「识别 + 翻译」一起显示
    ocrTimingRef.current = { ocrMs: result.elapsedMs }
    setOcrTiming({ ocrMs: result.elapsedMs })
    dlog('[translate] 消费识别结果', result.text.length, '字符')
  }, [ocrSnapshot])

  /*
   * 挂载即来取活：冷启动第一次截图时，图早就在队列里等着了。
   * 之后靠事件驱动（桥入队时通知），不再轮询。
   *
   * ⚠️ 取原有活只在**真正的挂载**时做一次，不能放在下面这个 effect 体里。
   *
   * StrictMode 下 React 会把 effect 体跑两遍（挂载 → 卸载 → 再挂载），日志里
   * 就是「开始取活 / 取到活 ocr / 组件卸载 / 开始取活」。effect 体里再 take
   * 一次的话，队列里若恰好还有第二张截图（连截两张很常见），第二趟就会把它
   * 领走并重新 beginOcrRun —— 识别进度被打回 0，第一帧就处在「刚开始」的
   * 状态，翻页动画的起点跟着错位。所以：
   *   - 挂载时取件放在 ref 守卫后面，双跑也只取一次；
   *   - effect 本体只负责订阅，真要走事件路径。
   */
  const drainStartedRef = useRef(false)

  useEffect(() => {
    const take = (next: TranslateRequest) => {
      dlog('[translate] 取到活', next.kind)
      void runRequest(next)
    }

    return subscribeTranslateInbox(() => {
      const request = takeTranslateRequest()
      if (request) take(request)
    })
  }, [runRequest])

  useEffect(() => {
    if (drainStartedRef.current) return
    drainStartedRef.current = true
    dlog('[translate] 开始取活（挂载）')
    const request = takeTranslateRequest()
    if (request) {
      dlog('[translate] 取到活', request.kind)
      void runRequest(request)
    }
  }, [runRequest])

  useEffect(() => {
    if (!autoTranslate || isComposing) return
    if (!input.trim() || mymemoryAutoBlocked) return
    // 接口没配就别自动跑：否则每敲一个字都弹一次红色错误条，等着用户去点「立即翻译」时提示一次就够了
    if (needsConfig) return
    const timer = setTimeout(() => void translateRef.current(), AUTO_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [input, autoTranslate, isComposing, sourceLang, targetLang, primaryLang, api, unwrapLines, activeProviderConfig, mymemoryAutoBlocked, needsConfig])

  // 音色与语速取自「设置 → 语音朗读」，和设置面板里的试听共用同一套参数
  const speakText = (text: string, langCode: string) => {
    if (!text.trim()) return
    if (!speak(text, langCode)) {
      showToast('当前环境不支持朗读', 'error')
    }
  }

  // 源语言是「自动检测」时没有语种码可给，用判方向那套中文粗判兜一下。
  // 只能分中/英，但自动检测本身就只在这儿定调，够用
  const sourceSpeakLang = sourceLang === AUTO_LANG ? (looksChinese(input) ? 'zh' : 'en') : sourceLang

  const clearAll = () => {
    cancelTranslation()
    setInput('')
    setOutput('')
    setError('')
    setElapsed(null)
    ocrTimingRef.current = null
    setOcrTiming(null)
  }

  const currentApiLabel = API_OPTIONS.find((item) => item.value === api)?.label ?? api
  const sourceLabel = sourceLang === AUTO_LANG ? '自动检测' : langName(sourceLang)
  const sourceDetectedHint =
    sourceLang === AUTO_LANG && input.trim()
      ? looksChinese(input)
        ? '中文'
        : '英文'
      : null
  const targetLabel = targetLang === AUTO_TARGET ? '自动双向' : langName(targetLang)
  const ocrShort =
    OCR_SHORT_LABEL[ocrLang] ??
    OCR_LANGUAGES.find((item) => item.value === ocrLang)?.label.slice(0, 3) ??
    '识别'

  return (
    <ToolShell
      icon={Languages}
      title="智能翻译"
      subtitle={engineSummary}
      /* 外层 DashboardLayout 顶部已有「翻译中心 / 文本翻译」面包屑，隐藏 ToolShell 通用标题栏避免重复叠两层顶栏 */
      showHeader={false}
      /*
       * scroll={false}：翻译页采用「无边界双页编辑台 + 悬浮灵动岛/Dock」满高布局，
       * 页面骨架本身不滚，原文与译文各自独立滚动。
       */
      scroll={false}
    >
      {/* 主画布：干净的纯白编辑面，彻底去掉多层嵌套边框 */}
      <div className="relative flex-1 min-h-0 flex flex-col overflow-hidden bg-white/45 dark:bg-[#191919]">
        {/* ================= 1. 顶部区域：正中「灵动语言岛」 + 右上角极简辅助图标 ================= */}
        <div className="relative px-3 md:px-5 pt-2.5 md:pt-4 pb-2 flex items-center justify-between md:justify-center gap-1.5 shrink-0">
          {/* 顶部灵动语言岛：与代理页同款液态药丸（LiquidTabPill 视觉）：圆角轨道 + 白色浮起药丸 */}
          <div className="min-w-0 max-w-full overflow-x-auto scrollbar-hide">
            <div className="inline-flex items-center gap-0.5 p-1 rounded-full bg-wash dark:bg-[#252524]/85 shadow-[inset_0_1px_2px_rgba(25,25,24,0.04)]">
              {/* 源语言选择 Popover */}
              <Popover open={sourceMenuOpen} onOpenChange={setSourceMenuOpen}>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className={`h-7 px-3 justify-center rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-all duration-200 whitespace-nowrap shrink-0 bg-white dark:bg-[#1B1B1A] text-notion-ink dark:text-[#ECECEB] shadow-[0_2px_8px_-2px_rgba(25,25,24,0.12)] ${sourceMenuOpen ? 'ring-1 ring-line-strong dark:ring-[#353533]' : ''}`}
                    title="选择源语言"
                  >
                    <Languages size={13} className="shrink-0" />
                    <span>{sourceLabel}</span>
                    {sourceDetectedHint && (
                      <span className="text-[11px] font-normal text-notion-muted">
                        {sourceDetectedHint}
                      </span>
                    )}
                    <ChevronDown size={12} className="text-notion-faint" />
                  </button>
                </PopoverTrigger>
              <PopoverContent align="start" className="w-[260px] p-2">
                <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">常用源语言</div>
                <div className="flex flex-wrap gap-1 px-1 pb-2">
                  {SOURCE_QUICK.map((code) => {
                    const active = sourceLang === code
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => {
                          handleSourceChange(code)
                          setSourceMenuOpen(false)
                        }}
                        className={`h-7 px-2.5 rounded-md text-[12px] transition-colors ${active
                          ? 'bg-notion-char text-white dark:bg-[#ECECEB] dark:text-notion-ink font-medium'
                          : 'bg-notion-150 text-notion-ink hover:bg-notion-200 dark:bg-[#262625] dark:text-[#ECECEB] dark:hover:bg-[#30302E]'
                          }`}
                      >
                        {code === AUTO_LANG ? '自动检测' : langName(code)}
                      </button>
                    )
                  })}
                </div>
                <div className="h-px bg-[#EFEFED] dark:bg-[#2E2E2C] my-1" />
                <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">全部语言</div>
                <div className="max-h-48 overflow-y-auto grid grid-cols-2 gap-0.5">
                  {SOURCE_OPTIONS.filter((item) => !SOURCE_QUICK.includes(item.value)).map((item) => {
                    const active = sourceLang === item.value
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          handleSourceChange(item.value)
                          setSourceMenuOpen(false)
                        }}
                        className={`h-7 px-2 rounded-md text-left text-[12px] truncate flex items-center justify-between transition-colors ${active
                          ? 'bg-notion-150 dark:bg-[#2E2E2C] font-semibold text-notion-ink dark:text-[#ECECEB]'
                          : 'text-[#686764] dark:text-[#A1A09C] hover:bg-notion-150 dark:hover:bg-[#262625] hover:text-notion-ink dark:hover:text-[#ECECEB]'
                          }`}
                      >
                        <span className="truncate">{item.label}</span>
                        {active && <Check size={12} className="shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              </PopoverContent>
            </Popover>

            {/* 居中语言互换按钮：自动双向下方向随输入自动判定，转为轻虚线态 */}
            <Tooltip
              content={
                targetLang === AUTO_TARGET
                  ? '自动双向模式下方向随输入自动切换'
                  : '互换源语言与目标语言'
              }
            >
              <button
                type="button"
                onClick={handleSwap}
                disabled={targetLang === AUTO_TARGET}
                className={`h-7 w-7 rounded-full inline-flex items-center justify-center shrink-0 transition-all duration-200 ${targetLang === AUTO_TARGET
                  ? 'text-notion-faint cursor-default opacity-50'
                  : 'text-notion-muted hover:text-notion-ink dark:hover:text-[#ECECEB] hover:bg-white/70 dark:hover:bg-[#1B1B1A]/70 hover:rotate-180'
                  }`}
              >
                <ArrowRightLeft size={13} />
              </button>
            </Tooltip>

            {/* 目标语言选择 Popover（内含自动双向与「我的主语言」设置） */}
            <Popover open={targetMenuOpen} onOpenChange={setTargetMenuOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`h-7 px-3 justify-center rounded-full text-[12.5px] font-semibold inline-flex items-center gap-1.5 transition-all duration-200 whitespace-nowrap shrink-0 ${targetMenuOpen
                    ? 'bg-white dark:bg-[#1B1B1A] text-notion-ink dark:text-[#ECECEB] shadow-[0_2px_8px_-2px_rgba(25,25,24,0.12)]'
                    : 'text-notion-ink dark:text-[#ECECEB] hover:bg-white/70 dark:hover:bg-[#1B1B1A]/70'
                    }`}
                  title="选择目标语言"
                >
                  <span>{targetLabel}</span>
                  {targetLang === AUTO_TARGET && (
                    <span className="text-[11px] font-normal text-notion-muted">
                      → {langName(effectiveTarget)}
                    </span>
                  )}
                  <ChevronDown size={12} className="text-notion-faint" />
                </button>
              </PopoverTrigger>
              <PopoverContent align="center" className="w-[272px] p-2">
                {/* 自动双向模式卡片 */}
                <div className="p-1.5 rounded-lg bg-notion-50 dark:bg-[#252524] border border-[#EFEFED] dark:border-[#2E2E2C] mb-2">
                  <button
                    type="button"
                    onClick={() => setTargetLang(AUTO_TARGET)}
                    className="w-full flex items-center justify-between text-left px-1.5 py-1 rounded-md hover:bg-notion-150 dark:hover:bg-[#2E2E2C] transition-colors"
                  >
                    <div>
                      <div className="text-[12px] font-semibold text-notion-ink dark:text-[#ECECEB]">
                        自动双向
                      </div>
                      <div className="text-[10.5px] text-notion-muted">
                        识别原文语种后自动互译
                      </div>
                    </div>
                    {targetLang === AUTO_TARGET && (
                      <Check size={13} className="text-notion-ink dark:text-[#ECECEB] shrink-0" />
                    )}
                  </button>
                  {targetLang === AUTO_TARGET && (
                    <div className="mt-1.5 pt-1.5 border-t border-[#EFEFED] dark:border-[#2E2E2C] flex items-center justify-between gap-2 px-1.5">
                      <span className="text-[11px] text-notion-muted shrink-0">我的母语</span>
                      <div className="flex items-center gap-1">
                        {(['zh', 'en', 'zh-TW'] as const).map((code) => (
                          <button
                            key={code}
                            type="button"
                            onClick={() => setPrimaryLang(code)}
                            className={`h-6 px-2 rounded text-[11px] transition-colors ${primaryLang === code
                              ? 'bg-notion-char text-white dark:bg-[#ECECEB] dark:text-notion-ink font-medium'
                              : 'text-notion-muted hover:bg-notion-200 dark:hover:bg-[#30302E]'
                              }`}
                          >
                            {code === 'zh' ? '简中' : code === 'zh-TW' ? '繁中' : '英文'}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">常用目标语言</div>
                <div className="flex flex-wrap gap-1 px-1 pb-2">
                  {TARGET_QUICK.map((code) => {
                    const active = targetLang === code
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => {
                          setTargetLang(code)
                          setTargetMenuOpen(false)
                        }}
                        className={`h-7 px-2.5 rounded-md text-[12px] transition-colors ${active
                          ? 'bg-notion-char text-white dark:bg-[#ECECEB] dark:text-notion-ink font-medium'
                          : 'bg-notion-150 text-notion-ink hover:bg-notion-200 dark:bg-[#262625] dark:text-[#ECECEB] dark:hover:bg-[#30302E]'
                          }`}
                      >
                        {langName(code)}
                      </button>
                    )
                  })}
                </div>
                <div className="h-px bg-[#EFEFED] dark:bg-[#2E2E2C] my-1" />
                <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">全部语言</div>
                <div className="max-h-44 overflow-y-auto grid grid-cols-2 gap-0.5">
                  {TARGET_OPTIONS.filter((item) => !TARGET_QUICK.includes(item.value)).map((item) => {
                    const active = targetLang === item.value
                    return (
                      <button
                        key={item.value}
                        type="button"
                        onClick={() => {
                          setTargetLang(item.value)
                          setTargetMenuOpen(false)
                        }}
                        className={`h-7 px-2 rounded-md text-left text-[12px] truncate flex items-center justify-between transition-colors ${active
                          ? 'bg-notion-150 dark:bg-[#2E2E2C] font-semibold text-notion-ink dark:text-[#ECECEB]'
                          : 'text-[#686764] dark:text-[#A1A09C] hover:bg-notion-150 dark:hover:bg-[#262625] hover:text-notion-ink dark:hover:text-[#ECECEB]'
                          }`}
                      >
                        <span className="truncate">{item.label}</span>
                        {active && <Check size={12} className="shrink-0" />}
                      </button>
                    )
                  })}
                </div>
              </PopoverContent>
            </Popover>

            {/* 引擎状态切换（与其余标签同一颗液态药丸） */}
            <Popover open={engineMenuOpen} onOpenChange={setEngineMenuOpen}>
              <PopoverTrigger asChild>
                <button
                  type="button"
                  className={`hidden sm:inline-flex flex-1 min-w-0 justify-center h-7 px-2.5 rounded-full text-[12px] font-semibold items-center gap-1.5 transition-all duration-200 whitespace-nowrap ${engineMenuOpen
                    ? 'bg-white dark:bg-[#1B1B1A] text-notion-ink dark:text-[#ECECEB] shadow-[0_2px_8px_-2px_rgba(25,25,24,0.12)]'
                    : 'text-notion-ink dark:text-[#ECECEB] hover:bg-white/70 dark:hover:bg-[#1B1B1A]/70'
                    }`}
                  title={engineSummary}
                >
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${needsConfig
                      ? 'bg-amber-500'
                      : isTranslating
                        ? 'bg-notion-char dark:bg-[#ECECEB] animate-pulse'
                        : 'bg-emerald-500'
                      }`}
                  />
                  <span>{currentApiLabel}</span>
                  {needsConfig && (
                    <span className="text-[10.5px] text-amber-600 dark:text-amber-400">未配置</span>
                  )}
                </button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-[240px] p-1.5">
                <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">翻译引擎</div>
                {API_OPTIONS.map((opt) => {
                  const active = api === opt.value
                  const sub =
                    opt.value === 'gtx'
                      ? '免费免配置 · 响应快'
                      : opt.value === 'openai'
                        ? '流式输出 · 长文语境更自然'
                        : opt.value === 'mymemory'
                          ? '免费接口 · 需指定源语言'
                          : '自托管开源接口'
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => {
                        setApi(opt.value)
                        setEngineMenuOpen(false)
                      }}
                      className="w-full px-2 py-1.5 rounded-md flex items-center justify-between gap-2 text-left hover:bg-notion-150 dark:hover:bg-[#262625] transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[12px] font-medium text-notion-ink dark:text-[#ECECEB]">
                          {opt.label}
                        </div>
                        <div className="text-[10.5px] text-notion-muted truncate">{sub}</div>
                      </div>
                      {active && <Check size={13} className="shrink-0 text-notion-ink dark:text-[#ECECEB]" />}
                    </button>
                  )
                })}
                <div className="h-px bg-[#EFEFED] dark:bg-[#2E2E2C] my-1" />
                <button
                  type="button"
                  onClick={() => {
                    setEngineMenuOpen(false)
                    openAppSettings('translate-api')
                  }}
                  className="w-full px-2 py-1.5 rounded-md flex items-center justify-between text-[12px] text-notion-muted hover:text-notion-ink dark:hover:text-[#ECECEB] hover:bg-notion-150 dark:hover:bg-[#262625] transition-colors"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Settings2 size={12.5} />
                    <span>配置自定义翻译接口…</span>
                  </span>
                </button>
              </PopoverContent>
            </Popover>
            </div>
          </div>

          {/* 右上角极简辅助操作（朗读设置 + 轻量历史弹层），桌面端绝对居中定位，移动端走正常文档流避免与语言胶囊重叠 */}
          <div className="flex items-center gap-0.5 md:gap-1 shrink-0 md:absolute md:right-5 md:top-1/2 md:-translate-y-1/2 md:pt-2">
            <Tooltip content="朗读设置（音色、语速、音调）">
              <button
                type="button"
                onClick={() => openAppSettings('speech')}
                className="h-8 w-8 rounded-full inline-flex items-center justify-center text-notion-muted hover:text-notion-ink hover:bg-notion-150 dark:hover:text-[#ECECEB] dark:hover:bg-[#262625] transition-colors"
              >
                <Volume2 size={15} />
              </button>
            </Tooltip>
            <TranslateHistoryPopover
              open={showHistory}
              onOpenChange={setShowHistory}
              items={history}
              onPick={(item) => {
                setInput(item.data)
                setShowHistory(false)
              }}
              onDelete={removeHistoryItem}
              onClear={clearHistory}
              onItemContextMenu={openHistoryMenu}
            />
          </div>
        </div>

        {/* 错误与引擎限制提示：居中限宽，不破坏编辑台通透感 */}
        {(mymemoryAutoBlocked || error) && (
          <div className="w-full max-w-[1160px] mx-auto px-5 md:px-10 pt-1 flex flex-col gap-2 shrink-0">
            {mymemoryAutoBlocked && (
              <ToolNotice tone="warn" icon={TriangleAlert}>
                <span>MyMemory 不支持自动检测源语言，请指定源语言或改用 GTX。</span>
              </ToolNotice>
            )}
            {error && (
              <ToolNotice tone="error" icon={TriangleAlert}>
                <p className="whitespace-pre-line">{error}</p>
              </ToolNotice>
            )}
          </div>
        )}

        {/* ================= 2. 无边界双页摊开编辑台 ================= */}
        <div
          ref={splitContainerRef}
          className={`flex-1 min-h-0 w-full max-w-[1280px] mx-auto px-4 md:px-6 pt-4 pb-20 flex flex-col md:flex-row gap-4 md:gap-0 overflow-hidden ${isDraggingSplit ? 'select-none cursor-col-resize' : ''
            }`}
        >
          {/* 左页：原文输入 */}
          <div
            className="flex-1 md:flex-initial min-h-0 min-w-0 flex flex-col md:pr-3.5 group/source"
            style={isDesktop ? { flex: `${splitRatio} 1 0px` } : undefined}
          >
            <div className="flex items-center justify-between mb-3 shrink-0">
              <span className="text-[11px] font-semibold tracking-[0.06em] uppercase text-notion-muted select-none">
                SOURCE · {sourceLabel}
              </span>
              <div className="flex items-center gap-0.5">
                <Tooltip content="朗读原文" disabled={!input.trim()}>
                  <button
                    type="button"
                    onClick={() => speakText(input, sourceSpeakLang)}
                    disabled={!input.trim()}
                    className="h-6 w-6 rounded-md inline-flex items-center justify-center text-notion-muted hover:text-notion-ink hover:bg-notion-150 dark:hover:text-[#ECECEB] dark:hover:bg-[#262625] transition-colors disabled:opacity-30 disabled:pointer-events-none"
                  >
                    <Volume2 size={14} />
                  </button>
                </Tooltip>
                {input && (
                  <Tooltip content="清空原文与译文">
                    <button
                      type="button"
                      onClick={clearAll}
                      className="h-6 w-6 rounded-md inline-flex items-center justify-center text-notion-muted hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                    >
                      <X size={14} />
                    </button>
                  </Tooltip>
                )}
              </div>
            </div>

            <textarea
              ref={inputRef}
              value={input}
              onChange={(e) => {
                // 打字先同步作废旧请求，别等 effect —— 晚一帧旧译文还会闪一下
                cancelTranslation()
                setInput(e.target.value)
                if (error) setError('')
              }}
              onCompositionStart={() => {
                cancelTranslation()
                setIsComposing(true)
              }}
              onCompositionEnd={() => setIsComposing(false)}
              onKeyDown={(e) => {
                // 回车即翻译，Shift + 回车换行；翻不了的时候把回车让给默认的换行行为
                if (e.key !== 'Enter' || e.shiftKey || !canTranslate) return
                // 中文/日文输入法用回车确认候选词，这一下不能算「提交」
                if (e.nativeEvent.isComposing) return
                e.preventDefault()
                void handleTranslate()
              }}
              placeholder="输入或粘贴文本，回车立即翻译（Shift + Enter 换行）…"
              className="w-full flex-1 bg-transparent resize-none outline-none break-words text-[16px] leading-[1.85] tracking-[-0.01em] text-notion-ink dark:text-[#ECECEB] placeholder:text-notion-faint dark:placeholder:text-[#6B6A67]"
            />
          </div>

          {/* 渐隐极细中缝分栏条：桌面端可拖动调比例，双击复原 1:1 */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-valuenow={Math.round(splitRatio * 100)}
            aria-label="拖动调整左右分栏比例，双击复原"
            title="拖动调整左右比例 · 双击复原 1:1"
            onPointerDown={handleSplitPointerDown}
            onPointerMove={handleSplitPointerMove}
            onPointerUp={handleSplitPointerUp}
            onPointerCancel={handleSplitPointerUp}
            onDoubleClick={handleSplitDoubleClick}
            className="hidden md:flex items-center justify-center w-3 shrink-0 relative select-none cursor-col-resize z-10 group touch-none"
          >
            <div
              className={`w-px h-full transition-colors ${isDraggingSplit
                ? 'bg-notion-char dark:bg-[#ECECEB]'
                : 'bg-gradient-to-b from-transparent via-notion-300 dark:via-[#2E2E2C] to-transparent group-hover:via-notion-faint'
                }`}
            />
            <div
              className={`absolute top-1/2 -translate-y-1/2 w-[3px] rounded-full transition-all duration-150 ${isDraggingSplit
                ? 'h-12 bg-notion-char dark:bg-[#ECECEB]'
                : 'h-8 bg-transparent group-hover:bg-notion-faint'
                }`}
            />
            {isDraggingSplit && (
              <div className="absolute top-0 left-1/2 -translate-x-1/2 px-2 py-0.5 rounded-full bg-notion-char dark:bg-[#ECECEB] text-white dark:text-notion-ink text-[10px] font-mono tracking-tight shadow-md pointer-events-none whitespace-nowrap z-20">
                {Math.round(splitRatio * 100)}% : {Math.round((1 - splitRatio) * 100)}%
              </div>
            )}
          </div>

          {/* 移动端横向微分隔线 */}
          <div className="md:hidden h-px w-full bg-[#EFEFED] dark:bg-[#2E2E2C] shrink-0" />

          {/* 右页：译文呈现 */}
          <div
            className="flex-1 md:flex-initial min-h-0 min-w-0 flex flex-col md:pl-3.5 group/target"
            style={isDesktop ? { flex: `${1 - splitRatio} 1 0px` } : undefined}
          >
            <div className="flex items-center justify-between gap-2 mb-3 shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[11px] font-semibold tracking-[0.06em] uppercase text-notion-muted select-none truncate">
                  TRANSLATION · {langName(effectiveTarget)}
                </span>
                {isTranslating && (
                  <Loader2 size={12} className="animate-spin text-notion-muted shrink-0" />
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <LiveTranslateTimer
                  variant="full"
                  isTranslating={isTranslating}
                  elapsed={elapsed}
                  ocrTiming={ocrTiming}
                />
                <TranslationSpeakButton lang={effectiveTarget} />
              </div>
            </div>

            <TranslationOutput
              containerRef={outputWrapRef}
              isTranslating={isTranslating}
              progress={progress}
            />
          </div>
        </div>

        {/* ================= 3. 底部居中「悬浮操作 Dock」（内置 OCR 滚翻槽位） ================= */}
        <div className="absolute inset-x-0 bottom-3 md:bottom-5 px-2 sm:px-4 flex justify-center pointer-events-none z-20">
          <div className="pointer-events-auto w-fit max-w-full overflow-x-auto scrollbar-hide rounded-full border border-notion-300 dark:border-[#2E2E2C] bg-white/95 dark:bg-[#20201F]/95 backdrop-blur-md shadow-[0_12px_36px_rgba(25,25,24,0.08),0_2px_6px_rgba(25,25,24,0.04)] px-1.5 sm:px-2 py-1.5">
            <OcrProgressBar run={ocrSnapshot.run}>
              <div className="flex items-center gap-0.5 sm:gap-1 w-max">
                {/* 截图取字 + OCR 语言小触发器 */}
                <div className="inline-flex items-center rounded-full hover:bg-notion-150 dark:hover:bg-[#2A2A29] transition-colors">
                  <Tooltip content="框选屏幕区域，识别其中的文字">
                    <button
                      type="button"
                      onClick={() => void platform.native.startCapture()}
                      disabled={!platform.native.startCapture}
                      className="h-7 pl-2.5 pr-1.5 rounded-l-full text-[12px] font-medium text-[#686764] dark:text-[#A1A09C] hover:text-notion-ink dark:hover:text-[#ECECEB] inline-flex items-center gap-1.5 transition-colors disabled:opacity-40 whitespace-nowrap"
                    >
                      <ScanText size={13.5} />
                      <span className="hidden sm:inline">截图取字</span>
                    </button>
                  </Tooltip>
                  <Popover open={ocrLangMenuOpen} onOpenChange={setOcrLangMenuOpen}>
                    <PopoverTrigger asChild>
                      <button
                        type="button"
                        className="h-7 w-[46px] justify-center rounded-r-full text-[11px] text-notion-muted hover:text-notion-ink dark:hover:text-[#ECECEB] inline-flex items-center gap-0.5 transition-colors whitespace-nowrap"
                        title="选择截图识别语言 (OCR)"
                      >
                        <span>{ocrShort}</span>
                        <ChevronDown size={11} />
                      </button>
                    </PopoverTrigger>
                    <PopoverContent side="top" align="start" className="w-[172px] p-1.5">
                      <div className="px-2 py-1 text-[10.5px] font-medium text-notion-muted">
                        截图识别语言 (OCR)
                      </div>
                      {OCR_LANGUAGES.map((opt) => {
                        const active = ocrLang === opt.value
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => {
                              setOcrLang(opt.value)
                              setOcrLangMenuOpen(false)
                            }}
                            className="w-full px-2 py-1.5 rounded-md text-[12px] flex items-center justify-between text-left hover:bg-notion-150 dark:hover:bg-[#262625] transition-colors"
                          >
                            <span className={active ? 'font-medium text-notion-ink dark:text-[#ECECEB]' : 'text-[#686764] dark:text-[#A1A09C]'}>
                              {opt.label}
                            </span>
                            {active && <Check size={12.5} />}
                          </button>
                        )
                      })}
                    </PopoverContent>
                  </Popover>
                </div>

                {/* 合并断行开关芯片 */}
                <Tooltip content="清理从 PDF 或代码复制来的多余硬换行">
                  <button
                    type="button"
                    onClick={() => setUnwrapLines(!unwrapLines)}
                    className={`h-7 w-[84px] justify-center rounded-full text-[12px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${unwrapLines
                      ? 'bg-notion-150 dark:bg-[#2E2E2C] text-notion-ink dark:text-[#ECECEB]'
                      : 'text-[#686764] dark:text-[#A1A09C] hover:bg-notion-150 dark:hover:bg-[#2A2A29] hover:text-notion-ink'
                      }`}
                  >
                    {unwrapLines && <Check size={12} strokeWidth={2.5} />}
                    <span>合并断行</span>
                  </button>
                </Tooltip>

                {/* 实时自动翻译开关芯片 */}
                <Tooltip content={`输入停顿 ${AUTO_DEBOUNCE_MS}ms 后自动翻译`}>
                  <button
                    type="button"
                    onClick={() => setAutoTranslate(!autoTranslate)}
                    className={`h-7 w-[72px] justify-center rounded-full text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${autoTranslate
                      ? 'bg-notion-150 dark:bg-[#2E2E2C] text-notion-ink dark:text-[#ECECEB]'
                      : 'text-[#686764] dark:text-[#A1A09C] hover:bg-notion-150 dark:hover:bg-[#2A2A29] hover:text-notion-ink'
                      }`}
                  >
                    <span
                      className={`w-1.5 h-1.5 rounded-full ${autoTranslate ? 'bg-emerald-500' : 'bg-[#C8C8C4] dark:bg-[#555553]'
                        }`}
                    />
                    <span>实时译</span>
                  </button>
                </Tooltip>

                <span className="w-px h-4 bg-notion-300 dark:bg-[#353533] mx-1 shrink-0" />

                <span className="hidden sm:inline-block w-[58px] text-right font-mono text-[11px] text-notion-muted tabular-nums pr-1.5 whitespace-nowrap shrink-0">
                  {input.length} 字
                </span>

                {/* 关闭实时译或正在翻译时，主动作按钮为「立即翻译」；开启实时译时主动作直接给「复制译文」 */}
                {!autoTranslate || isTranslating ? (
                  <button
                    type="button"
                    onClick={() => void handleTranslate()}
                    disabled={!canTranslate}
                    className="h-7 w-[92px] justify-center rounded-full bg-notion-char text-white hover:bg-[#2E2E2E] dark:bg-[#ECECEB] dark:text-notion-ink dark:hover:bg-white text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors shrink-0 disabled:opacity-35 disabled:pointer-events-none"
                  >
                    {isTranslating ? (
                      <>
                        <Loader2 size={12.5} className="animate-spin" />
                        <span>翻译中</span>
                      </>
                    ) : (
                      <>
                        <span>立即翻译</span>
                        <ArrowRight size={12.5} />
                      </>
                    )}
                  </button>
                ) : (
                  <DockCopyButton />
                )}
              </div>
            </OcrProgressBar>
          </div>
        </div>
      </div>
    </ToolShell>
  )
}
