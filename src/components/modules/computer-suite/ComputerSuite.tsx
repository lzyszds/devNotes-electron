import { Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { computerSuiteTools, type ComputerSuiteToolId } from '../../../types'
import DevToolboxLoader from '../../ui/DevToolboxLoader'
import ToolIcon from '../../ui/ToolIcon'
import SpringSegmented from '../../ui/SpringSegmented'
import { ToolShellSurfaceProvider } from '../../ui/ToolShell'
import { UnifiedStageShell, FloatingIslandBar } from '../../ui/unified'
import { createEagerLazy, type EagerLazyComponent } from '../../../utils/eagerLazy'
import { playRouteReveal } from '../../../utils/focusPull'

/*
 * 电脑配置大模块的主画布容器。
 *
 * 这个模块不在工具库（tools）里，而是和 Markdown 笔记、代码片段库并列的
 * 一级路由。子工具切换用画布顶部那条悬浮胶囊条（每个子工具只有一行名字，
 * 不值得长期占一条二级侧栏 —— 原先那条 15% 宽的列表栏大半是空的）。
 *
 * 子工具沿用 ToolPage 的 Keep-Alive 模式：进入过的组件用 display:none
 * 隐藏而不是卸载（网速历史、进程扫描结果、探测任务进度都不丢）。
 * 子工具页都已按 isActive 驱动自己的后台轮询，隐藏即暂停。
 */
const SystemInspectorTool = createEagerLazy(() => import('../../tools/SystemInspectorTool'), 'SystemInspectorTool')
const DeveloperEnvironmentTool = createEagerLazy(() => import('../../tools/DeveloperEnvironmentTool'), 'DeveloperEnvironmentTool')
const SpeedTestTool = createEagerLazy(() => import('../../tools/SpeedTestTool'), 'SpeedTestTool')
const NetProbeTool = createEagerLazy(() => import('../../tools/NetProbeTool'), 'NetProbeTool')
const PortKillerTool = createEagerLazy(() => import('../../tools/PortKillerTool'), 'PortKillerTool')

const subToolComponents: Record<ComputerSuiteToolId, EagerLazyComponent<any>> = {
  'sys-inspector': SystemInspectorTool,
  'dev-environment': DeveloperEnvironmentTool,
  'speed-test': SpeedTestTool,
  'net-probe': NetProbeTool,
  'port-killer': PortKillerTool,
}

/** 供路由预加载中心联动预取当前子工具，保证进入电脑配置零空白 */
export function preloadComputerSuiteSub(id: ComputerSuiteToolId = 'sys-inspector'): Promise<void> {
  const target = subToolComponents[id] ?? SystemInspectorTool
  return target.preload()
}

export function isComputerSuiteSubLoaded(id: ComputerSuiteToolId = 'sys-inspector'): boolean {
  const target = subToolComponents[id] ?? SystemInspectorTool
  return target.isLoaded()
}

const SHORT_LABELS: Record<ComputerSuiteToolId, string> = {
  'sys-inspector': '系统监控',
  'dev-environment': '开发环境',
  'speed-test': '网络测速',
  'net-probe': '网络探测',
  'port-killer': '端口占用',
}

const COMPUTER_TOOL_OPTIONS = computerSuiteTools.map((tool) => ({
  value: tool.id as ComputerSuiteToolId,
  label: SHORT_LABELS[tool.id as ComputerSuiteToolId] ?? tool.name,
  icon: (props: { size?: number | string; className?: string }) => (
    <ToolIcon toolId={tool.id} {...props} />
  ),
}))

function SubToolLoading() {
  return (
    <div className="flex h-full items-center justify-center">
      <DevToolboxLoader title="正在加载…" subtitle="首次进入该子工具时按需加载" />
    </div>
  )
}

export interface ComputerSuiteProps {
  /** 当前子工具（受控：状态提升到 DashboardLayout，右键菜单与旧 id 深链接都要改它） */
  subTool: ComputerSuiteToolId
  onSelect: (id: ComputerSuiteToolId) => void
  /**
   * 整个大模块是否处于当前一级页。之前没透传，切去别的模块后子工具一直以为
   * 自己是激活的，系统检测照样每 2s 扫一遍全量进程。
   */
  isActive?: boolean
}

export default function ComputerSuite({ subTool, onSelect, isActive = true }: ComputerSuiteProps) {
  /*
   * visited 集合：进过的子工具保持挂载。列表迭代 computerSuiteTools 而不是
   * visited，保证挂载顺序稳定（key 不变才不会因切页而卸载重建）。
   */
  const visitedRef = useRef<Set<ComputerSuiteToolId>>(new Set([subTool]))
  const [visited, setVisited] = useState<ComputerSuiteToolId[]>([subTool])
  const contentRef = useRef<HTMLDivElement>(null)
  const prevSubToolRef = useRef<ComputerSuiteToolId>(subTool)
  const switchSeqRef = useRef(0)

  useEffect(() => {
    if (visitedRef.current.has(subTool)) return
    visitedRef.current.add(subTool)
    setVisited((prev) => (prev.includes(subTool) ? prev : [...prev, subTool]))
  }, [subTool])

  useLayoutEffect(() => {
    if (prevSubToolRef.current === subTool) return
    prevSubToolRef.current = subTool
    if (isActive) {
      playRouteReveal(contentRef.current, { duration: 110, startOpacity: 0.45 })
    }
  }, [subTool, isActive])

  const handleSelectSub = useCallback(
    (id: ComputerSuiteToolId) => {
      const target = subToolComponents[id]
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

  // 统一接入四主题舞台外壳，并用 ToolShellSurfaceProvider(transparent) 透出同一层舞台底色，消除上下色差断层
  return (
    <ToolShellSurfaceProvider transparent>
      <UnifiedStageShell showGrid intensity="none" className="h-full w-full">
        <FloatingIslandBar
          className="pt-2.5 pb-1 overflow-x-auto scrollbar-hide"
          center={
            <nav aria-label="电脑配置子工具" className="inline-flex">
              <SpringSegmented
                ariaLabel="电脑配置子工具切换"
                motion="spring"
                size="sm"
                value={subTool}
                onChange={handleSelectSub}
                options={COMPUTER_TOOL_OPTIONS}
                className="us-island !p-1"
              />
            </nav>
          }
        />

        {/* 子工具区位于悬浮胶囊下方，透出统一舞台底纹 */}
        <div ref={contentRef} className="relative min-h-0 flex-1">
          {computerSuiteTools.map((tool) => {
            const id = tool.id as ComputerSuiteToolId
            const Sub = subToolComponents[id]
            if (!Sub || (!visited.includes(id) && id !== subTool)) return null
            // 子工具真正「在用户眼前」= 模块激活 且 它是当前子工具；隐藏即暂停轮询
            const subActive = isActive && id === subTool
            return (
              <div
                key={id}
                className={`absolute inset-0 flex flex-col overflow-hidden ${subActive ? 'visible z-10' : 'hidden'}`}
                aria-hidden={!subActive}
              >
                <Suspense fallback={<SubToolLoading />}>
                  <Sub isActive={subActive} />
                </Suspense>
              </div>
            )
          })}
        </div>
      </UnifiedStageShell>
    </ToolShellSurfaceProvider>
  )
}
