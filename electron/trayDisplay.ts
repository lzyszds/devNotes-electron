import { BrowserWindow, nativeImage, type NativeImage } from 'electron'

/*
 * 菜单栏「两行迷你仪表」与单色模板托盘图标。
 *
 * 使用用户提供的单色透明底模板图（assets/tray-iconTemplate.png），在 macOS 下启用
 * setTemplateImage(true)，由系统自动随浅色/深色/彩色壁纸菜单栏反色。
 * 代理开启时在图标右下角叠加 G / R / D 镂空角标，未开启时轻微降透明区分。
 */

export interface TrayCell {
  label: string
  value: string
  /**
   * 数值区最小等宽字符数（左补空格右对齐）。
   * 菜单栏位图按实际渲染宽度裁剪；不设下限时，网速/百分比位数变动会改变整张位图宽度，
   * 导致图标与左侧所有系统菜单项跟着左右横跳。
   */
  minValueWidth?: number
}

/** 一列 = 上下两个读数，列内标签宽度、数值宽度各自对齐 */
export type TrayColumn = [TrayCell, TrayCell]

/** 托盘图标上的代理状态角标：off=未运行，G=全局，R=规则，D=直连 */
export type TrayProxyBadge = 'off' | 'G' | 'R' | 'D'

const SCALE = 2
/** 菜单栏图标逻辑高度（pt） */
const HEIGHT_PT = 22
const ICON_PT = 20
const FONT_SIZE = 8.5
const LINE_HEIGHT = 10
/** 离屏窗的固定画布宽度（@2x CSS 像素），比任何托盘读数都宽；捕获时只取左侧内容区 */
const CANVAS_W = 360 * SCALE

let painter: BrowserWindow | null = null
let painterReady: Promise<BrowserWindow> | null = null

function ensurePainter(): Promise<BrowserWindow> {
  if (painter && !painter.isDestroyed()) return Promise.resolve(painter)
  if (painterReady) return painterReady

  painterReady = (async () => {
    const win = new BrowserWindow({
      show: false,
      width: CANVAS_W,
      height: HEIGHT_PT * SCALE,
      useContentSize: true,
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      skipTaskbar: true,
      webPreferences: {
        offscreen: true,
        contextIsolation: true,
        nodeIntegration: false,
      },
    })
    win.setMenuBarVisibility(false)
    await win.loadURL('about:blank')
    painter = win
    win.on('closed', () => {
      if (painter === win) painter = null
      painterReady = null
    })
    return win
  })()

  return painterReady
}

/** 应用退出时关掉离屏窗口，避免残留进程 */
export function disposeTrayPainter() {
  painterReady = null
  if (painter && !painter.isDestroyed()) {
    painter.destroy()
  }
  painter = null
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

function pad(text: string, width: number, right: boolean): string {
  const t = text.slice(0, width)
  return right ? t.padStart(width, ' ') : t.padEnd(width, ' ')
}

/** 格式化托盘金额（整数，可选正负号） */
export function formatTrayMoney(value: number, signed = false): string {
  if (!Number.isFinite(value)) return '--'
  const abs = Math.abs(Math.round(value))
  if (!signed) return `$${abs}`
  const sign = value >= 0 ? '+' : '-'
  return `${sign}$${abs}`
}

/**
 * 嵌入用户提供的单色模板 PNG，在需要时于右下角叠加镂空角标（G/R/D）。
 * 若未传入 baseIcon，则退回内建简化矢量轮廓，避免空窗期出现空白。
 */
function buildDevNotesTemplateSvg(badge: TrayProxyBadge, iconDataUrl: string): string {
  const size = ICON_PT * SCALE
  const isActive = badge !== 'off'
  const logoOpacity = isActive ? '1' : '0.58'

  const baseGlyph = iconDataUrl
    ? `<image href="${iconDataUrl}" width="22" height="22" preserveAspectRatio="xMidYMid meet" />`
    : `<path d="M5.4 3.4 H13.8 L18.6 8.2 V16.6 A2.2 2.2 0 0 1 16.4 18.8 H5.4 A2.2 2.2 0 0 1 3.2 16.6 V5.6 A2.2 2.2 0 0 1 5.4 3.4 Z" fill="#000" />`

  return `
    <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 22 22" style="display:block;flex:none">
      <defs>
        <mask id="dn-icon-cut">
          <rect width="22" height="22" fill="#fff" />
          ${isActive ? '<rect x="11" y="11" width="11" height="11" rx="3.3" fill="#000" />' : ''}
        </mask>
        <mask id="dn-badge-cut">
          <rect width="22" height="22" fill="#fff" />
          ${
            isActive
              ? `<text x="16.5" y="18.9" text-anchor="middle"
                  font-family="-apple-system, 'SF Pro Text', 'Helvetica Neue', sans-serif"
                  font-size="7.4" font-weight="800" fill="#000">${badge}</text>`
              : ''
          }
        </mask>
      </defs>
      <g opacity="${logoOpacity}" mask="url(#dn-icon-cut)">
        ${baseGlyph}
      </g>
      ${
        isActive
          ? `<g mask="url(#dn-badge-cut)">
              <rect x="11.8" y="11.8" width="9.4" height="9.4" rx="2.6" fill="#000" />
            </g>`
          : ''
      }
    </svg>
  `
}

/** 裁掉右侧空白，并带上 @2x scaleFactor；macOS 下标记为 Template Image */
function finalizeImage(shot: NativeImage, contentWidthPx: number): NativeImage {
  const { height } = shot.getSize()
  const width = Math.max(1, Math.min(shot.getSize().width, contentWidthPx))
  const srcFull = Buffer.from(shot.toBitmap())
  const srcW = shot.getSize().width
  const out = Buffer.alloc(width * height * 4)

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const si = (y * srcW + x) * 4
      const di = (y * width + x) * 4
      out[di] = srcFull[si]
      out[di + 1] = srcFull[si + 1]
      out[di + 2] = srcFull[si + 2]
      out[di + 3] = srcFull[si + 3]
    }
  }

  const img = nativeImage.createFromBitmap(out, {
    width,
    height,
    scaleFactor: SCALE,
  })
  if (process.platform === 'darwin') {
    img.setTemplateImage(true)
  }
  return img
}

/** 仅绘制单色模板 devNotes 图标（含代理状态角标），用于「仅图标」模式 */
export async function renderTrayIcon(
  badge: TrayProxyBadge = 'off',
  baseIcon?: NativeImage | null,
): Promise<NativeImage | null> {
  return paintTrayHtml('', '', '', badge, baseIcon)
}

/**
 * 把若干列画成一张单色模板托盘位图（单色模板图标 + 代理角标 + 多列读数）。
 * 返回 null 表示没有可画的内容（调用方退回仅图标模式）。
 */
export async function renderTrayDual(
  columns: TrayColumn[],
  proxyBadge: TrayProxyBadge = 'off',
  baseIcon?: NativeImage | null,
): Promise<NativeImage | null> {
  if (columns.length === 0) return null
  const columnsHtml = columns
    .map((col) => {
      const labelW = Math.max(col[0].label.length, col[1].label.length)
      const minValueW = Math.max(col[0].minValueWidth ?? 0, col[1].minValueWidth ?? 0)
      const valueW = Math.max(minValueW, col[0].value.length, col[1].value.length)
      const valueStyle = valueW > 0 ? ` style="min-width:${valueW}ch"` : ''
      const lines = [0, 1]
        .map((i) => {
          const value = escapeHtml(pad(col[i].value, valueW, true))
          if (!col[i].label || labelW === 0) {
            return `<div class="cell"><span class="value"${valueStyle}>${value}</span></div>`
          }
          const label = escapeHtml(pad(col[i].label, labelW, false))
          return `<div class="cell"><span class="label">${label}</span><span class="value"${valueStyle}>${value}</span></div>`
        })
        .join('')
      return `<div class="col">${lines}</div>`
    })
    .join('')
  return paintTrayHtml(columnsHtml, '<div class="grid">', '</div>', proxyBadge, baseIcon)
}

/** 单列、上下两行的写法 */
export async function renderTrayStack(
  cells: TrayCell[],
  proxyBadge: TrayProxyBadge = 'off',
  baseIcon?: NativeImage | null,
): Promise<NativeImage | null> {
  if (cells.length === 0) return null
  const labelW = Math.max(...cells.map((c) => c.label.length))
  const minValueW = Math.max(0, ...cells.map((c) => c.minValueWidth ?? 0))
  const valueW = Math.max(minValueW, ...cells.map((c) => c.value.length))
  const valueStyle = valueW > 0 ? ` style="min-width:${valueW}ch"` : ''
  const lines = cells
    .map((cell) => {
      const value = escapeHtml(pad(cell.value, valueW, true))
      if (!cell.label || labelW === 0) {
        return `<div class="cell"><span class="value"${valueStyle}>${value}</span></div>`
      }
      const label = escapeHtml(pad(cell.label, labelW, false))
      return `<div class="cell"><span class="label">${label}</span><span class="value"${valueStyle}>${value}</span></div>`
    })
    .join('')
  return paintTrayHtml(`<div class="col">${lines}</div>`, '', '', proxyBadge, baseIcon)
}

async function paintTrayHtml(
  columnsHtml: string,
  openWrapper: string,
  closeWrapper: string,
  proxyBadge: TrayProxyBadge,
  baseIcon?: NativeImage | null,
): Promise<NativeImage | null> {
  const win = await ensurePainter()
  if (win.isDestroyed()) return null

  let iconDataUrl = ''
  if (baseIcon && !baseIcon.isEmpty()) {
    const paintIcon = baseIcon.resize({
      width: ICON_PT * SCALE,
      height: ICON_PT * SCALE,
      quality: 'best',
    })
    iconDataUrl = paintIcon.toDataURL()
  }

  const iconSvg = buildDevNotesTemplateSvg(proxyBadge, iconDataUrl)

  const html = `<!doctype html>
<html><head><style>
  html, body {
    margin: 0; padding: 0; background: transparent;
    overflow: hidden;
    width: auto; height: ${HEIGHT_PT * SCALE}px;
  }
  ::-webkit-scrollbar { display: none; width: 0; height: 0; }
  .row {
    display: inline-flex; align-items: center; height: ${HEIGHT_PT * SCALE}px;
    gap: ${5 * SCALE}px; padding: 0 ${2 * SCALE}px; box-sizing: border-box;
    max-height: ${HEIGHT_PT * SCALE}px;
  }
  .grid {
    display: flex;
    align-items: center;
    gap: ${10 * SCALE}px;
    height: 100%;
  }
  .col {
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: ${2 * SCALE}px;
  }
  .cell {
    display: flex; align-items: baseline; gap: ${3 * SCALE}px;
    font: 400 ${FONT_SIZE * SCALE}px/${LINE_HEIGHT * SCALE}px -apple-system, 'PingFang SC', 'Helvetica Neue', sans-serif;
    white-space: pre;
    height: ${LINE_HEIGHT * SCALE}px; line-height: ${LINE_HEIGHT * SCALE}px;
    color: #000;
    -webkit-font-smoothing: antialiased;
  }
  .label { opacity: 0.62; font-weight: 500; font-size: ${7.5 * SCALE}px; }
  .value {
    display: inline-block;
    text-align: right;
    font: 500 ${FONT_SIZE * SCALE}px/${LINE_HEIGHT * SCALE}px ui-monospace, SFMono-Regular, Menlo, Monaco, monospace;
    font-variant-numeric: tabular-nums;
  }
</style></head><body>
  <div class="row" id="row">
    ${iconSvg}
    ${openWrapper}${columnsHtml}${closeWrapper}
  </div>
</body></html>`

  await win.webContents.executeJavaScript(
    `document.open();document.write(${JSON.stringify(html)});document.close();0`,
  )

  const contentWidth = (await win.webContents.executeJavaScript(`
    new Promise((resolve) => {
      requestAnimationFrame(() => {
        const row = document.getElementById('row');
        resolve(row ? Math.ceil(row.getBoundingClientRect().width) + ${2 * SCALE} : 0);
      });
    })
  `)) as number

  if (!contentWidth || contentWidth < 8) return null

  const pixelW = Math.min(Math.ceil(contentWidth), CANVAS_W)
  const pixelH = HEIGHT_PT * SCALE
  let shot: NativeImage | null = null
  for (let attempt = 0; attempt < 2 && !shot; attempt++) {
    try {
      await new Promise<void>((resolve) => {
        const onPaint = () => {
          clearTimeout(timer)
          setTimeout(resolve, 16)
        }
        const timer = setTimeout(() => {
          win.webContents.removeListener('paint', onPaint)
          resolve()
        }, 60)
        win.webContents.once('paint', onPaint)
        win.setContentSize(CANVAS_W, pixelH)
      })
      const cap = await win.webContents.capturePage({ x: 0, y: 0, width: pixelW, height: pixelH })
      if (!cap.isEmpty()) shot = cap
    } catch {
      // 偶发 surface 重建失败，下一轮重试
    }
  }
  if (!shot) return null
  return finalizeImage(shot, pixelW)
}
