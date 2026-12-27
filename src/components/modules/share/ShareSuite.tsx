import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { shareApps, type ShareAppId } from '../../../types'
import DevToolboxLoader from '../../ui/DevToolboxLoader'
import ToolIcon from '../../ui/ToolIcon'
import SpringSegmented from '../../ui/SpringSegmented'
import { ToolShellSurfaceProvider } from '../../ui/ToolShell'
import { createEagerLazy, type EagerLazyComponent } from '../../../utils/eagerLazy'
import { playRouteReveal } from '../../../utils/focusPull'

/*
 * 共享大模块的主画布容器。
 *
 * 原来「局域网互传」和「键鼠共享」是两个并列的普通工具，散落在工具库里。
 * 合并成一级路由的原因：两者都是同一类事（局域网内其它设备和这台电脑互通），
 * 进入模块后顶部有一条胶囊在子应用之间切换，不再拆成左右双栏 ——
 * 两个子应用本身都已经占满一屏，再分栏会把各自的内容挤坏。
 *
 * 子应用沿用 ToolPage 的 Keep-Alive 模式：进入过的组件用 display:none 隐藏
 * 而不是卸载，互传的传输记录、键鼠共享的连接状态切换时都不会丢。
 * 子应用页都已按 isActive 驱动自己的后台轮询，隐藏即暂停。
 */
const LanTransferTool = createEagerLazy(
  () => import('../../tools/LanTransferTool'),
  'LanTransferTool',
)
const DeskflowTool = createEagerLazy(
  () => import('../../tools/DeskflowTool'),
  'DeskflowTool',
)

const shareAppComponents: Record<ShareAppId, EagerLazyComponent<any>> = {
  'lan-transfer': LanTransferTool,
  deskflow: DeskflowTool,
}

/** 供路由预加载中心联动预取当前子应用，保证进入共享模块零空白 */
export function preloadShareApp(id: ShareAppId = 'lan-transfer'): Promise<void> {
  const target = shareAppComponents[id] ?? LanTransferTool
  return target.preload()
}

export function isShareAppLoaded(id: ShareAppId = 'lan-transfer'): boolean {
  const target = shareAppComponents[id] ?? LanTransferTool
  return target.isLoaded()
}

const SHARE_APP_OPTIONS = shareApps.map((app) => ({
  value: app.id as ShareAppId,
  label: app.name,
  icon: (props: { size?: number | string; className?: string }) => (
    <ToolIcon toolId={app.id} {...props} />
  ),
}))

function SubAppLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <DevToolboxLoader title="正在加载…" subtitle="首次进入该子应用时按需加载" />
    </div>
  )
}

export interface ShareSuiteProps {
  /** 当前子应用（受控：状态提升到 DashboardLayout，托盘与旧 id 深链接都要改它） */
  subApp: ShareAppId
  onSelect: (id: ShareAppId) => void
  /** 整个大模块是否处于当前一级页；false 时子应用停掉后台轮询 */
  isActive?: boolean
}

export default function ShareSuite({ subApp, onSelect, isActive = true }: ShareSuiteProps) {
  const visitedRef = useRef<Set<ShareAppId>>(new Set([subApp]))
  const [visited, setVisited] = useState<ShareAppId[]>([subApp])
  const contentRef = useRef<HTMLDivElement>(null)
  const prevSubAppRef = useRef<ShareAppId>(subApp)
  const switchSeqRef = useRef(0)

  useEffect(() => {
    if (visitedRef.current.has(subApp)) return
    visitedRef.current.add(subApp)
    setVisited((prev) => (prev.includes(subApp) ? prev : [...prev, subApp]))
  }, [subApp])

  useLayoutEffect(() => {
    if (prevSubAppRef.current === subApp) return
    prevSubAppRef.current = subApp
    if (isActive) {
      playRouteReveal(contentRef.current, { duration: 110, startOpacity: 0.45 })
    }
  }, [subApp, isActive])

  const handleSelectSub = useCallback(
    (id: ShareAppId) => {
      const target = shareAppComponents[id]
      if (!target || target.isLoaded()) {
        onSelect(id)
        return
      }
      const seq = ++switchSeqRef.current
      void target
        .preload()
        .then(() => {
          if (switchSeqRef.current === seq) onSelect(id)
        })
        .catch(() => {
          if (switchSeqRef.current === seq) onSelect(id)
        })
    },
    [onSelect],
  )

  // 外层统一铺一层 bg-sheet/85，并通过 ToolShellSurfaceProvider 让内部子应用的 ToolShell
  // 不再叠第二层底色：这样顶栏与内容区完全同色，且切换子应用做 opacity 渐显时底色不会闪透。
  return (
    <ToolShellSurfaceProvider transparent>
      <div className="h-full w-full bg-sheet/85 rounded-tl-[20px] flex flex-col overflow-hidden relative">
        <div className="shrink-0 flex h-11.5 items-center justify-center px-3">
        <nav
          aria-label="共享子应用切换"
          className="rounded-full border border-glass-line bg-glass-strong/85 p-1 shadow-float backdrop-blur-xl backdrop-saturate-150"
        >
          <SpringSegmented
            ariaLabel="共享子应用"
            motion="spring"
            size="sm"
            value={subApp}
            onChange={handleSelectSub}
            options={SHARE_APP_OPTIONS}
          />
        </nav>
      </div>

      <div ref={contentRef} className="relative min-h-0 flex-1">
        {shareApps.map((app) => {
          const id = app.id as ShareAppId
          const Sub = shareAppComponents[id]
          if (!Sub || (!visited.includes(id) && id !== subApp)) return null
          const subActive = isActive && id === subApp
          return (
            <div
              key={id}
              className={`absolute inset-0 flex flex-col overflow-hidden ${subActive ? 'visible z-10' : 'hidden'}`}
              aria-hidden={!subActive}
            >
              <Suspense fallback={<SubAppLoading />}>
                <Sub isActive={subActive} />
              </Suspense>
            </div>
          )
        })}
        </div>
      </div>
    </ToolShellSurfaceProvider>
  )
}
