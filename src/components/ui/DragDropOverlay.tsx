/*
 * 全窗口拖拽遮罩（原局域网互传页里私有的 DropOverlay，现提到公共件）。
 *
 * 以前它藏在 LanTransferTool.tsx 内部，别的页面想做一个「拖进来发文件」的区域
 * 只能整段抄，抄出来又和原版不一样。抽出来后：文件拖拽的三拍（锁定 → 吸收 → 成/败）
 * 收在一处，展示页展示的就是局域网互传页在跑的那一份。
 *
 * 一次拖拽拆成四拍：进场淡入 + 蓄力环走满（暗示「已锁定，可以松手」）→ 松手后
 * 圆心「按下去」再弹开、图标换成转圈 → 成功打勾 / 失败红叉 + 左右抖一下 → 淡出。
 * 全部走 transform / opacity，弹簧尊重 prefers-reduced-motion。
 */
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { AlertCircle, Check, Loader2, UploadCloud } from 'lucide-react'
import { cn } from '@/lib/utils'

export type DragDropPhase = 'idle' | 'armed' | 'sending' | 'done' | 'failed'

const PHASE_TEXT: Record<Exclude<DragDropPhase, 'idle'>, { title: string; hint: string }> = {
  armed: { title: '松手即可发送', hint: '文件会出现在对方的「从电脑获取」里' },
  sending: { title: '正在发送…', hint: '加入发送列表' },
  done: { title: '已加入发送列表', hint: '对方刷新页面即可看到' },
  failed: { title: '发送失败', hint: '文件可能已被移动或删除' },
}

const RING_R = 30
const RING_C = 2 * Math.PI * RING_R

export interface DragDropOverlayProps {
  phase: DragDropPhase
  /** 拖入的文件数，armed 时显示「（N 个文件）」 */
  count?: number
  /** 文案覆盖：默认是发送语义，别的场景（上传 / 导入）可以换 */
  text?: Partial<Record<Exclude<DragDropPhase, 'idle'>, { title: string; hint: string }>>
  /** 铺满最近的定位祖先；传 false 时只作为静态示意图，方便展示页摆进小框 */
  absolute?: boolean
  className?: string
}

export default function DragDropOverlay({
  phase,
  count = 0,
  text,
  absolute = true,
  className,
}: DragDropOverlayProps) {
  const reduced = useReducedMotion()
  const copy = phase === 'idle' ? null : (text?.[phase] ?? PHASE_TEXT[phase])
  const spring = reduced ? { duration: 0.01 } : { type: 'spring' as const, stiffness: 320, damping: 24 }
  const quick = { duration: reduced ? 0.01 : 0.14 }

  return (
    <AnimatePresence>
      {phase !== 'idle' && copy && (
        <motion.div
          key="drag-drop-overlay"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduced ? 0.01 : 0.18 }}
          className={cn(
            absolute ? 'absolute inset-3' : 'h-full w-full',
            'pointer-events-none z-40 flex flex-col items-center justify-center gap-3 rounded-2xl border-2 border-dashed border-cobalt/35 bg-sheet/88 backdrop-blur-md',
            className,
          )}
        >
          <motion.div
            initial={{ scale: 0.9, y: 6 }}
            animate={{
              scale: 1,
              y: 0,
              x: phase === 'failed' && !reduced ? [0, -9, 9, -5, 5, 0] : 0,
            }}
            exit={{ scale: 0.96, y: 4 }}
            transition={spring}
            className="relative flex h-[76px] w-[76px] items-center justify-center"
          >
            {/* 蓄力环：从 0 走到满，之后一直保持「锁定」 */}
            <svg viewBox="0 0 76 76" aria-hidden="true" className="absolute inset-0 h-full w-full -rotate-90 text-ink">
              <circle cx="38" cy="38" r={RING_R} fill="none" stroke="currentColor" strokeOpacity="0.14" strokeWidth="3" />
              <motion.circle
                cx="38"
                cy="38"
                r={RING_R}
                fill="none"
                stroke="currentColor"
                strokeWidth="3"
                strokeLinecap="round"
                strokeDasharray={RING_C}
                initial={{ strokeDashoffset: RING_C }}
                animate={{ strokeDashoffset: 0 }}
                transition={{ duration: reduced ? 0.01 : 0.55, ease: [0.22, 1, 0.36, 1] }}
              />
            </svg>
            {/* 圆心：锁定时往里收（按压感），松手后弹回原尺寸 */}
            <motion.span
              animate={{ scale: phase === 'armed' ? 0.92 : 1 }}
              transition={spring}
              className={cn(
                'flex h-12 w-12 items-center justify-center rounded-full text-white',
                phase === 'failed' ? 'bg-danger' : phase === 'done' ? 'bg-jade' : 'bg-ink',
              )}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={phase}
                  initial={{ opacity: 0, scale: 0.6 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.6 }}
                  transition={quick}
                >
                  {phase === 'sending' ? (
                    <Loader2 size={20} className="animate-spin" />
                  ) : phase === 'done' ? (
                    <Check size={20} strokeWidth={2.5} />
                  ) : phase === 'failed' ? (
                    <AlertCircle size={20} />
                  ) : (
                    <UploadCloud size={20} />
                  )}
                </motion.span>
              </AnimatePresence>
            </motion.span>
          </motion.div>

          <div className="text-center">
            <p className="text-[14px] font-semibold text-ink">
              {copy.title}
              {phase === 'armed' && count > 1 ? `（${count} 个文件）` : ''}
            </p>
            <p className="mt-0.5 text-[12px] text-ink-muted">{copy.hint}</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
