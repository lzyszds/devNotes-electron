import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  ArrowLeftRight,
  Binary,
  Calculator,
  Hash,
  Sigma,
  Zap,
} from 'lucide-react'
import { useToolDirty } from '../../utils/toolDirtyBus'
import {
  Button,
  CopyButton,
  CopyMorphButton,
  ExpandablePanel,
  InlineConfirm,
  Input,
  OdometerStepper,
  SpringSegmented,
  StatTile,
  StatusShimmerPill,
  ToolActionBar,
  ToolCard,
  ToolCardHeader,
  ToolEmpty,
  ToolNotice,
  ToolShell,
  ToolTag,
} from '../ui'
import Tooltip from '../ui/Tooltip'
import { useToast } from '../ui/Toast'

/* ==================== 数值模型 ==================== */

type IntSize = 8 | 16 | 32 | 64

const SIZE_OPTIONS: { value: string; label: string }[] = [
  { value: '8', label: '8 位' },
  { value: '16', label: '16 位' },
  { value: '32', label: '32 位' },
  { value: '64', label: '64 位' },
]

const BASES = [
  { key: 'bin', label: '二进制', radix: 2, hint: 'BIN' },
  { key: 'oct', label: '八进制', radix: 8, hint: 'OCT' },
  { key: 'dec', label: '十进制', radix: 10, hint: 'DEC' },
  { key: 'hex', label: '十六进制', radix: 16, hint: 'HEX' },
] as const

type BaseKey = (typeof BASES)[number]['key']
type BitOp = 'and' | 'or' | 'xor' | 'not' | 'shl' | 'shr' | 'sar'

const DIGITS = '0123456789abcdef'

function digitsFor(radix: number): string {
  return DIGITS.slice(0, radix)
}

function maskOf(size: number): bigint {
  return (1n << BigInt(size)) - 1n
}

function toBits(magnitude: bigint, negative: boolean, size: number): bigint {
  const mask = maskOf(size)
  const value = negative ? -magnitude : magnitude
  return value & mask
}

function fromBits(bits: bigint, size: number): bigint {
  const mask = maskOf(size)
  const value = bits & mask
  const signBit = 1n << BigInt(size - 1)
  return value >= signBit ? value - mask - 1n : value
}

function formatValue(value: bigint, radix: number, size: number, group: boolean): string {
  const text = value.toString(radix).toUpperCase()
  const width = size / (radix === 2 ? 1 : radix === 8 ? 3 : radix === 16 ? 4 : 1)
  const padded = radix === 10 ? text : text.padStart(Math.ceil(width), '0')
  if (!group) return padded
  if (radix === 16 || radix === 2) return padded.replace(/(.{4})(?=.)/g, '$1 ')
  return padded
}

/* ==================== 主组件 ==================== */

export default function BitwiseTool() {
  const { showToast } = useToast()

  const [size, setSize] = useState<IntSize>(32)
  const [bits, setBits] = useState<bigint>(() => toBits(255n, false, 32))
  useToolDirty('bitwise', bits !== toBits(255n, false, 32))

  const [drafts, setDrafts] = useState<Record<BaseKey, string>>(() => ({
    bin: '11111111',
    oct: '377',
    dec: '255',
    hex: 'FF',
  }))

  const signed = useMemo(() => fromBits(bits, size), [bits, size])
  const isNegative = signed < 0n
  const hexCompact = useMemo(
    () => `0x${(bits & maskOf(size)).toString(16).toUpperCase()}`,
    [bits, size],
  )

  const syncDrafts = useCallback((nextBits: bigint, nextSize: number) => {
    const unsigned = nextBits & maskOf(nextSize)
    setDrafts({
      bin: formatValue(unsigned, 2, nextSize, true),
      oct: formatValue(unsigned, 8, nextSize, false),
      dec: formatValue(unsigned, 10, nextSize, false),
      hex: formatValue(unsigned, 16, nextSize, true),
    })
  }, [])

  const applyInput = (key: BaseKey, raw: string) => {
    const radix = BASES.find((base) => base.key === key)!.radix
    const cleaned = raw
      .replace(/^[-+]/, (m) => m)
      .replace(/^0[xXbBoO]/, '')
      .replace(/[\s_,]/g, '')
      .toUpperCase()

    if (
      !cleaned ||
      cleaned === '-' ||
      cleaned === '+' ||
      !new RegExp(`^[-+]?[${digitsFor(radix).toUpperCase()}]+$`).test(cleaned)
    ) {
      setDrafts((prev) => ({ ...prev, [key]: raw }))
      return
    }

    const negative = cleaned.startsWith('-')
    const body = cleaned.replace(/^[-+]/, '')
    const magnitude = BigInt(
      `0${radix === 16 ? 'x' : radix === 8 ? 'o' : radix === 2 ? 'b' : ''}${body}`,
    )
    const nextBits = toBits(magnitude, negative, size)
    setBits(nextBits)
    setDrafts(() => {
      const unsigned = nextBits & maskOf(size)
      return {
        bin: key === 'bin' ? raw : formatValue(unsigned, 2, size, true),
        oct: key === 'oct' ? raw : formatValue(unsigned, 8, size, false),
        dec: key === 'dec' ? raw : formatValue(unsigned, 10, size, false),
        hex: key === 'hex' ? raw : formatValue(unsigned, 16, size, true),
      }
    })
  }

  const changeSize = (next: IntSize) => {
    setSize(next)
    const narrowed = bits & maskOf(next)
    setBits(narrowed)
    syncDrafts(narrowed, next)
    setShiftAmount((prev) => Math.min(prev, next))
  }

  useEffect(() => {
    syncDrafts(bits, size)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ---------------- 位运算 ---------------- */
  const [operand, setOperand] = useState('FF')
  const [shiftAmount, setShiftAmount] = useState(1)
  const [op, setOp] = useState<BitOp>('and')
  const isShift = op === 'shl' || op === 'shr' || op === 'sar'

  const applyOp = () => {
    const mask = maskOf(size)
    let other = 0n

    if (!isShift && op !== 'not') {
      try {
        other = toBits(BigInt(`0x${operand.replace(/[^0-9a-fA-F]/g, '') || '0'}`), false, size)
      } catch {
        showToast('十六进制操作数格式不对', 'error')
        return
      }
    }

    const shift = BigInt(Math.min(size, Math.max(0, shiftAmount)))
    let result: bigint
    switch (op) {
      case 'and':
        result = bits & other
        break
      case 'or':
        result = bits | other
        break
      case 'xor':
        result = bits ^ other
        break
      case 'not':
        result = ~bits
        break
      case 'shl':
        result = (bits << shift) & mask
        break
      case 'shr':
        result = (bits & mask) >> shift
        break
      case 'sar':
        result = fromBits(bits, size) >> shift
        break
    }

    result = result & mask
    setBits(result)
    syncDrafts(result, size)
  }

  /* ---------------- 大小端转换 ---------------- */
  const swapEndianness = () => {
    const mask = maskOf(size)
    const bytes = size / 8
    let value = bits & mask
    let swapped = 0n
    for (let i = 0; i < bytes; i++) {
      swapped = (swapped << 8n) | (value & 0xffn)
      value >>= 8n
    }
    const result = swapped & mask
    setBits(result)
    syncDrafts(result, size)
    showToast('已按字节翻转大小端', 'default')
  }

  const setPreset = (value: bigint, label: string) => {
    const next = value & maskOf(size)
    setBits(next)
    syncDrafts(next, size)
    showToast(`已载入 ${label}`, 'default')
  }

  /* ---------------- 按字节分组的位标记 ---------------- */
  const toggleBit = (index: number) => {
    const next = (bits ^ (1n << BigInt(index))) & maskOf(size)
    setBits(next)
    syncDrafts(next, size)
  }

  // 每 8 位（1 字节）编一组，64 位时自动折行排布，绝不溢出撑爆卡片
  const byteGroups = useMemo(() => {
    const byteCount = size / 8
    return Array.from({ length: byteCount }, (_, g) => {
      const byteIdx = byteCount - 1 - g
      const startBit = byteIdx * 8 + 7
      const indices = Array.from({ length: 8 }, (_, k) => startBit - k)
      return { byteIdx, indices }
    })
  }, [size])

  return (
    <ToolShell
      icon={Binary}
      title="进制转换与位运算"
      badge={
        <StatusShimmerPill
          text={`${size} 位 · ${isNegative ? `有符号 ${signed}` : `无符号 ${bits & maskOf(size)}`}`}
          color={isNegative ? 'var(--cf-ochre)' : 'var(--cf-jade)'}
        />
      }
      actions={
        <>
          <Tooltip content="按字节翻转大小端">
            <Button variant="outline" size="sm" onClick={swapEndianness}>
              <ArrowLeftRight size={13} />
              <span>大小端翻转</span>
            </Button>
          </Tooltip>
          <CopyMorphButton
            value={hexCompact}
            label={hexCompact}
            copiedLabel="已复制 HEX"
          />
        </>
      }
      rail={
        <div className="flex items-center justify-between gap-3 w-full flex-wrap">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span className="text-[11.5px] font-semibold text-ink-muted">数据位宽</span>
            <SpringSegmented
              value={String(size)}
              options={SIZE_OPTIONS}
              onChange={(value) => changeSize(Number(value) as IntSize)}
              motion="liquid"
              size="sm"
              ariaLabel="选择整数位宽"
            />
          </div>
          <span className="text-[11px] text-ink-muted">
            超出位宽自动截断，负数按二进制补码表示
          </span>
        </div>
      }
    >
      <div className="tool-cascade flex flex-col gap-3.5">
        {/* 四个进制同步输入 */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {BASES.map((base) => (
            <ToolCard key={base.key} fill={false}>
              <ToolCardHeader
                title={base.label}
                icon={Hash}
                meta={base.hint}
                actions={
                  <CopyButton
                    value={() => drafts[base.key].replace(/[\s_,]/g, '')}
                    label={`复制 ${base.label}`}
                  />
                }
              />
              <div className="p-3.5">
                <Input
                  value={drafts[base.key]}
                  onChange={(e) => applyInput(base.key, e.target.value)}
                  spellCheck={false}
                  className="font-mono text-[14.5px] tracking-wide"
                  placeholder={`输入${base.label}`}
                  aria-label={`${base.label}输入`}
                />
              </div>
            </ToolCard>
          ))}
        </div>

        {/* 位标记图：按字节（8 位）分组，点任意一位即可翻转 */}
        <ToolCard fill={false}>
          <ToolCardHeader
            title="位标记面板"
            icon={Binary}
            sublabel="点击任意一位翻转 0 / 1（右起第 0 位）"
            actions={<ToolTag tone="brand">{hexCompact}</ToolTag>}
          />
          <div className="p-3.5 flex flex-wrap gap-3">
            {byteGroups.map(({ byteIdx, indices }) => (
              <div
                key={byteIdx}
                className="flex flex-col gap-1.5 rounded-[11px] border border-line-soft bg-wash/70 p-2"
              >
                <span className="text-[10px] font-mono font-semibold text-ink-muted px-0.5">
                  Byte {byteIdx}（bit {byteIdx * 8 + 7}..{byteIdx * 8}）
                </span>
                <div className="grid grid-cols-8 gap-1">
                  {indices.map((index) => {
                    const on = ((bits >> BigInt(index)) & 1n) === 1n
                    return (
                      <button
                        key={index}
                        type="button"
                        onClick={() => toggleBit(index)}
                        title={`第 ${index} 位（当前 ${on ? 1 : 0}）`}
                        className={`flex flex-col items-center justify-center w-7 h-9 rounded-[7px] border transition-all duration-150 active:scale-90 cursor-pointer ${
                          on
                            ? 'border-cobalt bg-cobalt text-white shadow-xs'
                            : 'border-line bg-sheet text-ink-muted hover:border-cobalt/50 hover:text-ink'
                        }`}
                      >
                        <span className="font-mono text-[12px] font-bold tabular-nums leading-none">
                          {on ? 1 : 0}
                        </span>
                        <span className="text-[8.5px] font-mono tabular-nums leading-none mt-1 opacity-75">
                          {index}
                        </span>
                      </button>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        </ToolCard>

        {/* 位运算沙箱 */}
        <ToolCard fill={false}>
          <ToolCardHeader title="位运算沙箱" icon={Calculator} sublabel="在当前值上执行按位与移位运算" />
          <div className="p-3.5 flex flex-col gap-3">
            <div className="flex items-center gap-2.5 flex-wrap">
              <SpringSegmented
                value={op}
                motion="liquid"
                size="sm"
                ariaLabel="选择位运算符"
                options={[
                  { value: 'and', label: 'AND' },
                  { value: 'or', label: 'OR' },
                  { value: 'xor', label: 'XOR' },
                  { value: 'not', label: 'NOT ~' },
                  { value: 'shl', label: '<<' },
                  { value: 'shr', label: '>>' },
                  { value: 'sar', label: '算术 >>' },
                ]}
                onChange={(value) => setOp(value as BitOp)}
              />

              {isShift ? (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-ink-muted">移位</span>
                  <OdometerStepper
                    value={shiftAmount}
                    onChange={setShiftAmount}
                    min={0}
                    max={size}
                    ariaLabel="位移位数"
                  />
                  <span className="text-xs text-ink-muted">位</span>
                </div>
              ) : op === 'not' ? (
                <span className="text-xs text-ink-muted">按位取反无需操作数</span>
              ) : (
                <Input
                  value={operand}
                  onChange={(e) => setOperand(e.target.value)}
                  spellCheck={false}
                  placeholder="十六进制操作数（如 FF）"
                  aria-label="十六进制操作数"
                  className="flex-1 min-w-[160px] max-w-[260px] font-mono text-xs"
                />
              )}

              <Button variant="default" size="sm" onClick={applyOp}>
                <Zap size={13} />
                <span>执行</span>
              </Button>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap pt-1 border-t border-line-soft">
              <span className="text-[11px] font-semibold text-ink-muted mr-1">常用掩码</span>
              {[
                { label: '全 1', value: maskOf(size) },
                { label: '0x0F', value: 0x0fn },
                { label: '0xFF', value: 0xffn },
                { label: '0xFFFF', value: 0xffffn },
                { label: '0x5555', value: 0x5555n },
                { label: '0xAAAA', value: 0xaaaan },
                { label: '1 << 31', value: 1n << 31n },
              ].map((preset) => (
                <Button
                  key={preset.label}
                  variant="secondary"
                  size="xs"
                  onClick={() => setPreset(preset.value, preset.label)}
                  className="font-mono"
                >
                  {preset.label}
                </Button>
              ))}
            </div>
          </div>
        </ToolCard>

        {/* IEEE 754 浮点数解析（零跳动折叠面板，默认展开） */}
        <Ieee754Panel />

        <ToolActionBar info="所有换算都在本机完成：位模式用 BigInt 表示，不受 JS 53 位双精度限制">
          <InlineConfirm
            label="清零"
            confirmLabel="确认清零"
            onConfirm={() => {
              const next = 0n
              setBits(next)
              syncDrafts(next, size)
            }}
          />
        </ToolActionBar>
      </div>
    </ToolShell>
  )
}

/* ==================== IEEE 754 浮点数解析 ==================== */

type FloatPrecision = '32' | '64'

function decodeFloat(text: string, precision: FloatPrecision) {
  const trimmed = text.trim()
  if (!trimmed) return null
  const value = Number(trimmed)
  if (!Number.isFinite(value)) return null

  const totalBits = precision === '32' ? 32 : 64
  const exponentBits = precision === '32' ? 8 : 11
  const mantissaBits = precision === '32' ? 23 : 52
  const bias = precision === '32' ? 127 : 1023

  const buffer = new ArrayBuffer(8)
  const view = new DataView(buffer)
  if (precision === '32') view.setFloat32(0, value, false)
  else view.setFloat64(0, value, false)

  const byteCount = totalBits / 8
  const raw = Array.from({ length: byteCount }, (_, i) =>
    view.getUint8(i).toString(2).padStart(8, '0'),
  ).join('')

  const sign = raw.slice(0, 1)
  const exponent = raw.slice(1, 1 + exponentBits)
  const mantissa = raw.slice(1 + exponentBits)

  const exponentValue = parseInt(exponent, 2)
  const isSubnormal = exponentValue === 0
  const isSpecial = exponentValue === (1 << exponentBits) - 1

  return {
    value,
    totalBits,
    exponentBits,
    mantissaBits,
    bias,
    sign,
    exponent,
    mantissa,
    raw,
    exponentValue,
    unbiased: isSubnormal ? 1 - bias : exponentValue - bias,
    isSubnormal,
    isSpecial,
    isZero: isSubnormal && /^0+$/.test(mantissa),
  }
}

function Ieee754Panel() {
  const [text, setText] = useState('0.1')
  const [precision, setPrecision] = useState<FloatPrecision>('32')

  const decoded = useMemo(() => decodeFloat(text, precision), [text, precision])
  const formattedRaw = decoded ? (decoded.raw.match(/.{8}/g)?.join(' ') ?? decoded.raw) : ''
  const hexValue = decoded ? `0x${BigInt(`0b${decoded.raw}`).toString(16).toUpperCase()}` : ''

  return (
    <ExpandablePanel
      title="IEEE 754 浮点数二进制解析"
      meta={precision === '32' ? 'float32' : 'float64'}
      defaultOpen
    >
      <div className="flex flex-col gap-3 pt-1">
        <div className="flex items-center justify-between gap-2.5 flex-wrap">
          <div className="flex items-center gap-2 flex-1 min-w-[200px]">
            <Input
              value={text}
              onChange={(e) => setText(e.target.value)}
              spellCheck={false}
              placeholder="输入一个浮点数，如 0.1 / -3.14 / 1e-40"
              aria-label="IEEE 754 浮点输入"
              className="flex-1 font-mono text-[13px]"
            />
            {decoded && (
              <ToolTag tone="brand">存储值 {String(decoded.value)}</ToolTag>
            )}
          </div>

          <SpringSegmented
            value={precision}
            motion="liquid"
            size="sm"
            ariaLabel="浮点精度选择"
            options={[
              { value: '32', label: '单精度 float' },
              { value: '64', label: '双精度 double' },
            ]}
            onChange={(value) => setPrecision(value as FloatPrecision)}
          />
        </div>

        {!decoded ? (
          <ToolEmpty
            icon={Sigma}
            title="等待输入有限浮点数"
            hint="输入如 0.1、-3.14 或 1e-40，立即拆解符号位、阶码与尾数"
          />
        ) : (
          <>
            {/* 符号位 / 阶码 / 尾数三段语义分色 */}
            <div className="flex flex-wrap gap-2">
              <FieldBlock
                label="符号位 S"
                bits={decoded.sign}
                tone="danger"
                hint={decoded.sign === '1' ? '负数' : '正数'}
              />
              <FieldBlock
                label={`阶码 E（${decoded.exponentBits} 位）`}
                bits={decoded.exponent}
                tone="ochre"
                hint={
                  decoded.isSpecial
                    ? '全 1：NaN / Infinity'
                    : `无偏移 ${decoded.exponentValue} → 实际 ${decoded.unbiased}`
                }
              />
              <FieldBlock
                label={`尾数 M（${decoded.mantissaBits} 位）`}
                bits={decoded.mantissa}
                tone="cobalt"
                hint={decoded.isSubnormal ? '阶码为 0：非规格化数' : '隐含整数位 1'}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-ink-muted">
                  完整位模式（{decoded.totalBits} 位）
                </span>
                <CopyMorphButton
                  value={formattedRaw}
                  label="复制位串"
                  copiedLabel="已复制"
                  mono={false}
                />
              </div>
              <div className="font-mono text-[12px] leading-6 break-all select-text text-ink bg-wash rounded-[9px] px-3 py-2 border border-line">
                {formattedRaw}
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              <StatTile label="十六进制" value={hexValue} tone="brand" />
              <StatTile label="偏移量 Bias" value={String(decoded.bias)} />
              <StatTile label="有效精度" value={precision === '32' ? '约 7 位' : '约 15~17 位'} />
              <StatTile label="最小非零" value={precision === '32' ? '≈1.4e-45' : '≈4.9e-324'} />
            </div>

            {decoded.isSubnormal && !decoded.isZero && (
              <ToolNotice tone="warn" icon={Sigma}>
                这是非规格化（subnormal）数：阶码全 0，尾数不再隐含整数位 1，精度会明显下降。
              </ToolNotice>
            )}
          </>
        )}
      </div>
    </ExpandablePanel>
  )
}

/** 一段位域的可视块：标题 + 二进制串 + 解释 */
function FieldBlock({
  label,
  bits,
  tone,
  hint,
}: {
  label: string
  bits: string
  tone: 'danger' | 'ochre' | 'cobalt'
  hint: string
}) {
  const tones = {
    danger: 'border-danger/25 bg-danger-wash',
    ochre: 'border-ochre/25 bg-ochre-wash',
    cobalt: 'border-cobalt/25 bg-cobalt-wash',
  } as const

  return (
    <div className={`flex-1 min-w-[180px] rounded-[11px] border px-3 py-2 ${tones[tone]}`}>
      <p className="text-[11px] font-semibold text-ink-muted">{label}</p>
      <p className="font-mono text-[13px] font-bold break-all mt-0.5 text-ink">
        {bits}
      </p>
      <p className="text-[10.5px] mt-1 text-ink-muted">{hint}</p>
    </div>
  )
}
