import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  Eye,
  EyeOff,
  History,
  RefreshCw,
  Settings2,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react'
import { useToolHistory } from '../../hooks/useToolHistory'
import { useHistoryContextMenu } from '../../hooks/useHistoryContextMenu'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  BTN_ACTIVE,
  Button,
  CopyMorphButton,
  FilterChips,
  OdometerStepper,
  PreviewButton,
  SegmentedProgress,
  Slider,
  SplitPane,
  StatusShimmerPill,
  Switch,
  ToolActionBar,
  ToolCard,
  ToolCardHeader,
  ToolHistoryOverlay,
  ToolShell,
  type FilterChipOption,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'

type CharSetKey = 'uppercase' | 'lowercase' | 'numbers' | 'symbols'

const CHAR_SETS: Record<CharSetKey, string> = {
  uppercase: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ',
  lowercase: 'abcdefghijklmnopqrstuvwxyz',
  numbers: '0123456789',
  symbols: '!@#$%^&*()_+-=[]{}|;:,.<>?',
}

/** 易混淆字符（0/O、1/l/I），开启过滤后从字符池剔除 */
const AMBIGUOUS_RE = /[0O1lI]/g

const CHAR_CHIP_OPTIONS: FilterChipOption<CharSetKey>[] = [
  { value: 'uppercase', label: '大写字母 A-Z' },
  { value: 'lowercase', label: '小写字母 a-z' },
  { value: 'numbers', label: '数字 0-9' },
  { value: 'symbols', label: '特殊符号 !@#$' },
]

const LENGTH_PRESETS = [8, 12, 16, 24, 32] as const

/** 按实际字符池规模计算信息熵（bits = length * log2(poolSize)） */
function calcEntropyBits(len: number, poolSize: number): number {
  if (len <= 0 || poolSize <= 1) return 0
  return Math.round(len * Math.log2(poolSize))
}

function getStrengthMeta(entropy: number) {
  if (entropy < 40) return { step: 1, label: '弱', color: 'var(--cf-danger)' }
  if (entropy < 65) return { step: 2, label: '中等', color: 'var(--cf-ochre)' }
  if (entropy < 90) return { step: 3, label: '强', color: 'var(--cf-cobalt)' }
  return { step: 4, label: '极强', color: 'var(--cf-jade)' }
}

/** 根据字符类型高亮着色：数字用靛蓝、符号用梅紫、字母用正文墨色 */
function renderColoredPassword(pwd: string) {
  return pwd.split('').map((ch, idx) => {
    const cls = /\d/.test(ch)
      ? 'text-cobalt'
      : /[^A-Za-z0-9]/.test(ch)
        ? 'text-plum'
        : 'text-ink'
    return (
      <span key={idx} className={cls}>
        {ch}
      </span>
    )
  })
}

export default function PasswordTool() {
  const [length, setLength] = useState(16)
  const [activeSets, setActiveSets] = useState<CharSetKey[]>([
    'uppercase',
    'lowercase',
    'numbers',
    'symbols',
  ])
  const [excludeAmbiguous, setExcludeAmbiguous] = useState(false)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(true)
  const [showHistory, setShowHistory] = useState(false)

  useToolDirty('password', !!password && length !== 16)
  const { showToast } = useToast()

  const { history, saveHistory, clearHistory, removeHistoryItem } =
    useToolHistory<string>('password')

  const openHistoryMenu = useHistoryContextMenu<string>({
    onUse: (item) => {
      setPassword(item.data)
      setShowHistory(false)
    },
    onRemove: removeHistoryItem,
  })

  /** 当前有效字符池 */
  const charPool = useMemo(() => {
    let pool = activeSets.map((k) => CHAR_SETS[k]).join('')
    if (excludeAmbiguous) pool = pool.replace(AMBIGUOUS_RE, '')
    return pool
  }, [activeSets, excludeAmbiguous])

  const entropyBits = useMemo(
    () => calcEntropyBits(password.length || length, charPool.length),
    [password.length, length, charPool.length],
  )
  const strength = useMemo(() => getStrengthMeta(entropyBits), [entropyBits])

  const generatePassword = useCallback(() => {
    if (!charPool) return
    // 密码学随机源，并保证每种已选字符集至少出现 1 次（当长度允许时）
    const sets = activeSets
      .map((k) => (excludeAmbiguous ? CHAR_SETS[k].replace(AMBIGUOUS_RE, '') : CHAR_SETS[k]))
      .filter((s) => s.length > 0)

    const random = crypto.getRandomValues(new Uint32Array(length * 2))
    const chars: string[] = []
    for (let i = 0; i < sets.length && i < length; i++) {
      const set = sets[i]
      chars.push(set.charAt(random[i] % set.length))
    }
    for (let i = chars.length; i < length; i++) {
      chars.push(charPool.charAt(random[i] % charPool.length))
    }
    // Fisher-Yates 洗牌打散前几位必选字符的位置
    for (let i = chars.length - 1; i > 0; i--) {
      const j = random[length + i] % (i + 1)
      const tmp = chars[i]
      chars[i] = chars[j]
      chars[j] = tmp
    }
    setPassword(chars.join(''))
  }, [activeSets, charPool, excludeAmbiguous, length])

  // 长度、字符集或过滤开关变动时立即重算，所调即所得
  useEffect(() => {
    generatePassword()
  }, [generatePassword])

  const handleSetsChange = (next: CharSetKey[]) => {
    if (next.length === 0) {
      showToast('至少保留一种字符类型', 'error')
      return
    }
    setActiveSets(next)
  }

  const saveToHistoryManual = () => {
    if (!password) return
    saveHistory(password, `${password.length} 位 · ${strength.label} (${entropyBits} bits)`)
    showToast('已存入保险箱历史')
  }

  return (
    <ToolShell
      icon={ShieldCheck}
      title="安全密码生成器"
      badge={
        <StatusShimmerPill
          text={`${strength.label} · ${entropyBits} bits`}
          color={strength.color}
          title="点击立即重新生成"
          onClick={generatePassword}
        />
      }
      actions={
        <>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setShowHistory(!showHistory)}
            className={showHistory ? BTN_ACTIVE : undefined}
          >
            <History size={14} />
            <span>密码库</span>
          </Button>
          <Button variant="default" size="sm" onClick={generatePassword}>
            <RefreshCw size={14} />
            <span>重新生成</span>
          </Button>
        </>
      }
      overlay={
        <ToolHistoryOverlay
          open={showHistory}
          onClose={() => setShowHistory(false)}
          title="最近生成的密码"
          items={history}
          onClear={clearHistory}
          onDelete={removeHistoryItem}
          onPick={(item) => {
            setPassword(item.data)
            setShowHistory(false)
          }}
          onItemContextMenu={openHistoryMenu}
          renderItemTitle={(item) => <span className="font-mono">{item.data}</span>}
        />
      }
    >
      {/* 生成结果卡片 */}
      <ToolCard fill={false}>
        <ToolCardHeader
          title="生成的随机密钥"
          meta={`${password.length} 位 · 字符池 ${charPool.length}`}
          actions={
            <div className="flex items-center gap-1.5">
              <Tooltip content={showPassword ? '隐藏明文' : '显示明文'}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? '隐藏明文' : '显示明文'}
                >
                  {showPassword ? <EyeOff size={14} /> : <Eye size={14} />}
                </Button>
              </Tooltip>
              <PreviewButton title="随机密钥" content={() => password} disabled={!password} />
              <CopyMorphButton
                value={password}
                label="复制密码"
                copiedLabel="已复制密码"
                mono={false}
                disabled={!password}
              />
            </div>
          }
        />

        <div className="p-5 space-y-5">
          <div className="rounded-[11px] border border-line bg-wash/80 px-4 py-4 font-mono text-[22px] md:text-[26px] font-semibold tracking-wide break-all select-text leading-snug">
            {showPassword ? renderColoredPassword(password) : password.replace(/./g, '•')}
          </div>

          <SegmentedProgress
            total={4}
            current={strength.step}
            label={`安全强度：${strength.label}（约 ${entropyBits} bits 熵值）`}
          />
        </div>
      </ToolCard>

      {/* 生成参数分栏 */}
      <SplitPane
        storageKey="password"
        className="tool-cascade gap-4"
        defaultRatio={0.4}
        paneLabels={['长度', '字符策略']}
        left={
          <ToolCard fill={false}>
            <ToolCardHeader title="密码长度" icon={Settings2} />

            <div className="p-4 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3">
                <OdometerStepper
                  value={length}
                  onChange={setLength}
                  min={4}
                  max={64}
                  ariaLabel="密码长度步进"
                />
                <span className="text-[11.5px] text-ink-muted">4 ~ 64 位</span>
              </div>

              <Slider
                min={4}
                max={64}
                step={1}
                value={[length]}
                onValueChange={([v]) => setLength(v)}
                aria-label="密码长度滑块"
              />

              <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-line-soft">
                <span className="text-[11px] text-ink-muted mr-1">常用</span>
                {LENGTH_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    variant={length === preset ? 'default' : 'secondary'}
                    size="xs"
                    onClick={() => setLength(preset)}
                    className="font-mono"
                  >
                    {preset} 位
                  </Button>
                ))}
              </div>
            </div>
          </ToolCard>
        }
        right={
          <ToolCard fill={false}>
            <ToolCardHeader title="字符类型与规则" icon={Zap} />

            <div className="p-4 flex flex-col gap-4">
              <div className="space-y-2">
                <span className="text-[11.5px] font-semibold text-ink-muted">
                  包含字符集（点击开关）
                </span>
                <FilterChips
                  options={CHAR_CHIP_OPTIONS}
                  value={activeSets}
                  onChange={handleSetsChange}
                  ariaLabel="密码字符集选择"
                />
              </div>

              <div className="pt-3 border-t border-line-soft flex items-center justify-between gap-3">
                <Switch
                  checked={excludeAmbiguous}
                  onChange={setExcludeAmbiguous}
                  label={
                    <span className="text-xs font-medium text-ink">
                      排除易混淆字符（0 / O / 1 / l / I）
                    </span>
                  }
                />
              </div>

              <div className="flex items-center gap-2 text-[11px] text-ink-muted pt-1">
                <Sparkles size={12} className="text-cobalt shrink-0" />
                <span>数字以靛蓝、符号以梅紫区分显示，防止肉眼误读</span>
              </div>
            </div>
          </ToolCard>
        }
      />

      {/* 底部动作条 */}
      <ToolActionBar info="密码使用 Web Crypto CSPRNG 在本机生成，不会上传；存入历史可在「密码库」找回">
        <Button
          variant="outline"
          size="sm"
          onClick={saveToHistoryManual}
          disabled={!password}
        >
          <History size={14} />
          <span>存入密码库</span>
        </Button>
      </ToolActionBar>
    </ToolShell>
  )
}
