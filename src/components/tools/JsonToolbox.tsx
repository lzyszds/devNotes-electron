import {
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { SpringSegmented, ToolShellHeaderSlot } from '../ui'
import type { JsonToolboxMode } from '../../types'
import {
  subscribeJsonToolboxMode,
  takePendingJsonToolboxMode,
} from '../../utils/jsonToolboxBus'
import { createEagerLazy } from '../../utils/eagerLazy'
import { playRouteReveal } from '../../utils/focusPull'

/*
 * JSON 工具箱：美化 / 比对 / 多语 三件合一。
 *
 * 为什么不再把切换器本身放进 ToolShellHeaderSlot：
 * 三个子工具各自渲染了一份独立的 ToolShell，把分段器塞进 slot 等于在三个面板里各挂
 * 一颗实例；切换瞬间旧面板隐藏、新面板显现，滑块动效直接被切碎，加上首次切换时
 * lazy + Suspense fallback={null}，整页会白闪一下。
 *
 * 现在的做法：
 * 1. 唯一一颗 SpringSegmented（liquid 动效）常驻在父容器顶层左上角（与 ToolShell 的
 *    h-11 顶栏对齐），切换时本身永不卸载也不隐藏，滑块动画完整连贯；
 * 2. ToolShellHeaderSlot 只放一个与该分段器等宽的透明占位块，让子工具顶栏的图标、标题、
 *    徽章和右侧操作依然留在同一行，不多占任何垂直高度；
 * 3. 切换模式用 startTransition 包裹，并同步登记 visited —— 首次加载未就绪的 lazy
 *    子面板时，React 会保留当前画面直到新面板就绪再原子切换，彻底消除整页白闪。
 */

const JsonFormatTool = createEagerLazy(() => import('./JsonFormatTool'), 'JsonFormatTool')
const JsonDiffTool = createEagerLazy(() => import('./JsonDiffTool'), 'JsonDiffTool')
const JsonI18nTool = createEagerLazy(() => import('./JsonI18nTool'), 'JsonI18nTool')

const subToolByMode = {
  format: JsonFormatTool,
  diff: JsonDiffTool,
  i18n: JsonI18nTool,
} as const

/** 供路由预加载中心联动预取默认/目标子面板，保证首进零空白 */
export function preloadJsonToolboxSub(mode: JsonToolboxMode = 'format'): Promise<void> {
  return subToolByMode[mode].preload()
}

export function isJsonToolboxSubLoaded(mode: JsonToolboxMode = 'format'): boolean {
  return subToolByMode[mode].isLoaded()
}

export { requestJsonToolboxMode } from '../../utils/jsonToolboxBus'

const MODES: { value: JsonToolboxMode; label: string }[] = [
  { value: 'format', label: '美化' },
  { value: 'diff', label: '比对' },
  { value: 'i18n', label: '多语' },
]

export default function JsonToolbox() {
  const [mode, setMode] = useState<JsonToolboxMode>('format')
  // 分段器高亮跟手立刻响应，子面板先预加载就绪再原子切换，避免首次切子模式白闪
  const [visualMode, setVisualMode] = useState<JsonToolboxMode>('format')
  const [visited, setVisited] = useState<Set<JsonToolboxMode>>(
    () => new Set(['format']),
  )
  const switchSeqRef = useRef(0)
  const panelContainerRef = useRef<HTMLDivElement>(null)
  const prevModeRef = useRef<JsonToolboxMode>('format')

  // 量测常驻分段器宽度，给子工具顶栏槽位精确留白
  const segWrapRef = useRef<HTMLDivElement>(null)
  const [slotWidth, setSlotWidth] = useState(148)

  useLayoutEffect(() => {
    const el = segWrapRef.current
    if (!el) return
    const sync = () => {
      const w = Math.ceil(el.getBoundingClientRect().width)
      if (w > 0) setSlotWidth(w)
    }
    sync()
    const observer = new ResizeObserver(sync)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (prevModeRef.current === mode) return
    prevModeRef.current = mode
    playRouteReveal(panelContainerRef.current, { duration: 110, startOpacity: 0.45 })
  }, [mode])

  const switchMode = useCallback((next: JsonToolboxMode) => {
    setVisualMode(next)
    const seq = ++switchSeqRef.current
    const commit = () => {
      if (switchSeqRef.current !== seq) return
      setVisited((prev) => {
        if (prev.has(next)) return prev
        const copy = new Set(prev)
        copy.add(next)
        return copy
      })
      setMode(next)
    }
    if (subToolByMode[next].isLoaded()) {
      commit()
    } else {
      void subToolByMode[next].preload().then(commit).catch(commit)
    }
  }, [])

  useEffect(() => {
    const pending = takePendingJsonToolboxMode()
    if (pending) switchMode(pending)
  }, [switchMode])

  useEffect(() => subscribeJsonToolboxMode((m) => switchMode(m)), [switchMode])

  return (
    <ToolShellHeaderSlot
      content={
        <div
          style={{ width: slotWidth }}
          className="h-7 shrink-0 pointer-events-none"
          aria-hidden="true"
        />
      }
    >
      <div className="h-full min-h-0 relative bg-transparent text-ink">
        {/* 唯一常驻的模式切换器：精确对齐 ToolShell 的 h-11 顶栏左端，切换永不闪烁 */}
        <div
          ref={segWrapRef}
          className="absolute top-0 left-3 md:left-4 h-11 flex items-center z-20"
        >
          <SpringSegmented
            value={visualMode}
            options={MODES}
            onChange={switchMode}
            motion="liquid"
            size="sm"
            ariaLabel="切换 JSON 工具模式"
          />
        </div>

        <div ref={panelContainerRef} className="absolute inset-0">
          {MODES.map((m) =>
            visited.has(m.value) || mode === m.value ? (
              <div
                key={m.value}
                className={`absolute inset-0 ${
                  mode === m.value
                    ? 'z-10 visible opacity-100'
                    : 'z-0 invisible opacity-0 pointer-events-none'
                }`}
                aria-hidden={mode !== m.value}
              >
                <Suspense fallback={null}>
                  {m.value === 'format' && <JsonFormatTool />}
                  {m.value === 'diff' && <JsonDiffTool />}
                  {m.value === 'i18n' && <JsonI18nTool />}
                </Suspense>
              </div>
            ) : null,
          )}
        </div>
      </div>
    </ToolShellHeaderSlot>
  )
}
