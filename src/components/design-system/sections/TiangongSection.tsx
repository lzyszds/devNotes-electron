/*
 * 云宫拓扑（Tiangong）原子组件展示页。
 *
 * 展示 5 个核心公共原语：TiangongCard / JadeSwitch / ServiceBar / CelestialPill / AstrolabeCanvas，
 * 并内置「九霄玄墨 / 玉宇云白」局部预览切换，无需切走全局主题即可核对双主题对比度与材质。
 */
import { useState } from 'react'
import {
  AstrolabeCanvas,
  CelestialPill,
  JadeSwitch,
  ServiceBar,
  TiangongCard,
} from '@/components/ui'
import { getDsComponent } from '../registry'
import { DsItem, DsRow, DsSection } from '../ShowcaseItem'

const mustItem = (key: string) => {
  const item = getDsComponent(key)
  if (!item) throw new Error(`Missing design-system registry entry: ${key}`)
  return item
}

export default function TiangongSection() {
  const [previewTheme, setPreviewTheme] = useState<'night' | 'jade'>('night')
  const [linked, setLinked] = useState(true)
  const [switchSm, setSwitchSm] = useState(true)
  const [switchMd, setSwitchMd] = useState(true)
  const [serviceOn, setServiceOn] = useState(true)
  const [pillActive, setPillActive] = useState(true)

  return (
    <DsSection
      id="tiangong"
      title="云宫拓扑"
      hint="九霄玄墨 / 玉宇云白双主题原子组件，材质与留白严格对齐 docs/tiangong-reference.html"
    >
      {/* 局部双主题切换条（整行跨两列） */}
      <div className="xl:col-span-2 flex flex-wrap items-center justify-between gap-2 rounded-[16px] border border-line bg-sheet/85 px-4 py-2.5">
        <div className="text-xs text-ink-muted">
          局部双主题预览（仅作用于本分组演示画布，全局主题请在「设置 - 外观主题」切换）
        </div>
        <div className="flex items-center gap-1.5">
          <CelestialPill
            tone="gold"
            size="sm"
            active={previewTheme === 'night'}
            onClick={() => setPreviewTheme('night')}
          >
            九霄玄墨
          </CelestialPill>
          <CelestialPill
            tone="jade"
            size="sm"
            active={previewTheme === 'jade'}
            onClick={() => setPreviewTheme('jade')}
          >
            玉宇云白
          </CelestialPill>
        </div>
      </div>

      {/* 1. TiangongCard */}
      <DsItem
        item={mustItem('tiangong-card')}
        body={() => (
          <div
            data-tiangong-scope={previewTheme}
            className="tg-celestial-grid w-full rounded-[16px] p-4"
          >
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <TiangongCard
                corners
                linked={linked}
                interactive
                className="p-4 cursor-pointer"
                onClick={() => setLinked((v) => !v)}
              >
                <div className="flex items-center justify-between font-mono text-[10.5px] mb-1.5">
                  <span style={{ color: linked ? 'var(--tg-jade-ink)' : 'var(--tg-ink-muted)' }}>
                    {linked ? '灵脉已通 · TLS' : '候命星宿'}
                  </span>
                  <span style={{ color: 'var(--tg-gold)' }}>1.2 ms</span>
                </div>
                <div className="text-[14px] font-bold" style={{ color: 'var(--tg-ink)' }}>
                  MacBook-Pro-M4.lan
                </div>
                <div
                  className="text-[11px] font-mono mt-0.5"
                  style={{ color: 'var(--tg-ink-muted)' }}
                >
                  点击切换通灵态
                </div>
              </TiangongCard>

              <TiangongCard corners={false} radius="inner" className="p-4">
                <div className="text-[11px] font-mono mb-1" style={{ color: 'var(--tg-gold)' }}>
                  L2 工作台内嵌块
                </div>
                <div className="text-[13px] font-semibold" style={{ color: 'var(--tg-ink)' }}>
                  无角饰简约形态
                </div>
                <div className="text-[11px] mt-1" style={{ color: 'var(--tg-ink-muted)' }}>
                  radius=&quot;inner&quot; (11px) · 适配表单与次级分组
                </div>
              </TiangongCard>
            </div>
          </div>
        )}
      />

      {/* 2. JadeSwitch */}
      <DsItem
        item={mustItem('jade-switch')}
        body={() => (
          <div
            data-tiangong-scope={previewTheme}
            className="tg-celestial-grid w-full rounded-[16px] p-4"
          >
            <DsRow label="尺寸与状态">
              <div className="flex items-center gap-2">
                <JadeSwitch
                  size="sm"
                  checked={switchSm}
                  onChange={setSwitchSm}
                  ariaLabel="紧凑翡翠开关"
                />
                <span className="text-xs font-mono" style={{ color: 'var(--tg-ink-muted)' }}>
                  sm ({switchSm ? '开' : '关'})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <JadeSwitch
                  size="md"
                  checked={switchMd}
                  onChange={setSwitchMd}
                  ariaLabel="标准翡翠开关"
                />
                <span className="text-xs font-mono" style={{ color: 'var(--tg-ink-muted)' }}>
                  md ({switchMd ? '开' : '关'})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <JadeSwitch
                  size="md"
                  checked={false}
                  disabled
                  onChange={() => undefined}
                  ariaLabel="禁用开关"
                />
                <span className="text-xs font-mono" style={{ color: 'var(--tg-ink-subtle)' }}>
                  禁用态
                </span>
              </div>
            </DsRow>
          </div>
        )}
      />

      {/* 3. CelestialPill */}
      <DsItem
        item={mustItem('celestial-pill')}
        body={() => (
          <div
            data-tiangong-scope={previewTheme}
            className="tg-celestial-grid w-full rounded-[16px] p-4 flex flex-col gap-3"
          >
            <DsRow label="静态语义">
              <CelestialPill tone="jade" dot>
                托管运行中
              </CelestialPill>
              <CelestialPill tone="gold">凌霄主枢 · 1.2 ms</CelestialPill>
              <CelestialPill tone="neutral">待命节点</CelestialPill>
              <CelestialPill tone="danger">断开光缆</CelestialPill>
            </DsRow>
            <DsRow label="双态交互">
              <CelestialPill
                tone="jade"
                size="sm"
                dot
                active={pillActive}
                onClick={() => setPillActive((v) => !v)}
              >
                {pillActive ? '已接管（点切换）' : '待命中（点接管）'}
              </CelestialPill>
              <CelestialPill
                tone="gold"
                size="sm"
                active={!pillActive}
                onClick={() => setPillActive((v) => !v)}
              >
                鎏金高亮
              </CelestialPill>
            </DsRow>
          </div>
        )}
      />

      {/* 4. ServiceBar */}
      <DsItem
        item={mustItem('service-bar')}
        stacked
        body={() => (
          <div
            data-tiangong-scope={previewTheme}
            className="tg-celestial-grid w-full rounded-[16px] p-4"
          >
            <ServiceBar
              title="系统常驻服务"
              description="mDNS 自动发现 · 锁屏与重启不中断 · TLS 1.3 加密"
              enabled={serviceOn}
              onToggle={setServiceOn}
              actions={
                <CelestialPill
                  tone="neutral"
                  size="sm"
                  onClick={() => setServiceOn(true)}
                >
                  重载服务
                </CelestialPill>
              }
            />
          </div>
        )}
      />

      {/* 5. AstrolabeCanvas */}
      <DsItem
        item={mustItem('astrolabe-canvas')}
        stacked
        body={() => (
          <div
            data-tiangong-scope={previewTheme}
            className="relative h-60 w-full overflow-hidden rounded-[20px]"
            style={{ border: '1px solid var(--tg-node-border)' }}
          >
            <AstrolabeCanvas intensity="ceremonial" />
            <div className="relative z-10 flex h-full items-center justify-center p-4">
              <TiangongCard radius="shell" linked className="max-w-xs px-6 py-4 text-center">
                <div
                  className="text-[11px] font-mono tracking-wider mb-1"
                  style={{ color: 'var(--tg-gold)' }}
                >
                  L1 仪式页背景层
                </div>
                <div className="text-[15px] font-bold" style={{ color: 'var(--tg-ink)' }}>
                  浑天仪星环 · 祥云剪影
                </div>
                <div className="text-[11.5px] mt-1" style={{ color: 'var(--tg-ink-muted)' }}>
                  仅用于概览 / 共享 / 代理状态 / 空状态，L2 与 L3 禁用
                </div>
              </TiangongCard>
            </div>
          </div>
        )}
      />
    </DsSection>
  )
}
