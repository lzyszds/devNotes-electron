/**
 * 笔记与媒体图片的客户端极速 WebP 压缩与格式转换。
 *
 * 核心目标：
 * 1. 把剪贴板截图（通常为高清 Retina PNG，动辄 3~8MB）转换为 WebP 格式（通常仅 100~200KB），节约 90%+ 云端硬盘；
 * 2. 限制超大图片长边不超过 1920px，保证在笔记阅读与预览时的清晰度，同时彻底防止 4K/8K 巨图撑爆服务器；
 * 3. 矢量图（SVG）自动跳过转换，保留矢量无损；
 * 4. 纯本地 Canvas 运算，0 服务器 CPU/内存消耗，上传即是极限压缩后的 WebP。
 */

export interface CompressResult {
  blob: Blob
  width: number
  height: number
  originalSize: number
  compressedSize: number
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片解码失败'))
    img.src = src
  })
}

export async function compressImageToWebp(
  fileOrBase64: File | Blob | string,
  options?: {
    maxEdge?: number
    quality?: number
  }
): Promise<CompressResult> {
  const maxEdge = options?.maxEdge ?? 1920
  const quality = options?.quality ?? 0.82

  let objectUrl = ''
  let originalSize = 0

  if (fileOrBase64 instanceof Blob) {
    originalSize = fileOrBase64.size
    // SVG 属于矢量文本，保留原样不转位图
    if (fileOrBase64.type === 'image/svg+xml') {
      return {
        blob: fileOrBase64,
        width: 0,
        height: 0,
        originalSize,
        compressedSize: originalSize,
      }
    }
    objectUrl = URL.createObjectURL(fileOrBase64)
  } else if (typeof fileOrBase64 === 'string') {
    originalSize = fileOrBase64.length
    if (fileOrBase64.startsWith('data:image/svg+xml')) {
      const blob = new Blob([fileOrBase64], { type: 'image/svg+xml' })
      return {
        blob,
        width: 0,
        height: 0,
        originalSize,
        compressedSize: blob.size,
      }
    }
    objectUrl = fileOrBase64
  } else {
    throw new Error('不支持的图片输入类型')
  }

  let canvas: HTMLCanvasElement | null = null
  try {
    const img = await loadImage(objectUrl)
    let { naturalWidth: width, naturalHeight: height } = img

    // 限制最大长边不超过指定尺寸（默认 1920px）
    if (Math.max(width, height) > maxEdge) {
      const scale = maxEdge / Math.max(width, height)
      width = Math.max(1, Math.round(width * scale))
      height = Math.max(1, Math.round(height * scale))
    }

    const canvasEl = document.createElement('canvas')
    canvas = canvasEl
    canvasEl.width = width
    canvasEl.height = height

    const ctx = canvasEl.getContext('2d')
    if (!ctx) {
      throw new Error('无法创建 2D 画布上下文')
    }

    // 开启高精度双线性平滑缩放
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, 0, 0, width, height)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvasEl.toBlob(
        (b) => {
          if (b) resolve(b)
          else reject(new Error('Canvas 导出 WebP 失败'))
        },
        'image/webp',
        quality
      )
    })

    return {
      blob,
      width,
      height,
      originalSize,
      compressedSize: blob.size,
    }
  } finally {
    // 离屏 canvas 的位图后端不随 JS 引用回收立即释放，清零尺寸让它马上交还（大图压缩时动辄几十 MB）
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    if (fileOrBase64 instanceof Blob && objectUrl) {
      URL.revokeObjectURL(objectUrl)
    }
  }
}

/**
 * 笔记里粘贴/拖入图片的统一入口：能压就压成 WebP data URL，不能压就原始 data URL。
 *
 * 为什么放在这里而不是各编辑器各写一份：两个内核（Cherry / Milkdown）都会把图片
 * 内联进 Markdown 正文，而「图片直传云端」已经下线（见 uploadSyncImage），正文里
 * 的内联图会跟着笔记与云同步一起搬运 —— 单张 Retina 截图 4~11MB，整篇笔记很快
 * 就几 MB 到几十 MB。压成 ~1920 长边、0.82 质量的 WebP 通常只剩 100~200KB。
 *
 * 只处理静态位图：GIF 要保持动图不能被 canvas 取第一帧，SVG 是矢量也不需要压缩。
 * 任何一步失败都回退到原始 data URL —— 粘贴图片绝不因为压缩失败而失败。
 */
export async function imageToCompressedDataUrl(
  file: File,
  rawToDataUrl: (file: File) => Promise<string>,
): Promise<string> {
  const isVectorOrAnimated =
    file.type === 'image/svg+xml' ||
    file.type === 'image/gif' ||
    /\.(svg|gif)$/i.test(file.name)
  if (!isVectorOrAnimated) {
    try {
      const { blob } = await compressImageToWebp(file)
      if (blob && blob.size > 0) {
        return await new Promise<string>((resolve, reject) => {
          const reader = new FileReader()
          reader.onload = () => resolve(String(reader.result || ''))
          reader.onerror = () => reject(reader.error || new Error('读取压缩结果失败'))
          reader.readAsDataURL(blob)
        })
      }
    } catch {
      // 落回原始 data URL
    }
  }
  return rawToDataUrl(file)
}

/**
 * 头像专用裁剪与压缩：居中裁成正方形并缩放到 256×256 WebP Data URL。
 *
 * 头像随加密配置信封一起存进 Cloudflare KV，必须控制体积极小（通常 3~12KB），
 * 同时 256px 边长在 2x/3x Retina 屏幕上显示 28~48px 圆形头像依然锐利。
 */
export async function compressAvatarToDataUrl(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('请选择图片文件')
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('头像原图不能超过 10MB')
  }

  const objectUrl = URL.createObjectURL(file)
  let canvas: HTMLCanvasElement | null = null
  try {
    const img = await loadImage(objectUrl)
    const { naturalWidth: w, naturalHeight: h } = img
    if (!w || !h) {
      throw new Error('无法读取图片尺寸')
    }

    const side = Math.min(w, h)
    const sx = Math.floor((w - side) / 2)
    const sy = Math.floor((h - side) / 2)
    const targetSize = Math.min(256, side)

    const canvasEl = document.createElement('canvas')
    canvas = canvasEl
    canvasEl.width = targetSize
    canvasEl.height = targetSize

    const ctx = canvasEl.getContext('2d')
    if (!ctx) {
      throw new Error('无法创建 2D 画布上下文')
    }
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(img, sx, sy, side, side, 0, 0, targetSize, targetSize)

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvasEl.toBlob(
        (b) => (b ? resolve(b) : reject(new Error('头像压缩失败'))),
        'image/webp',
        0.85
      )
    })

    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader()
      reader.onload = () => resolve(String(reader.result || ''))
      reader.onerror = () => reject(reader.error || new Error('读取头像数据失败'))
      reader.readAsDataURL(blob)
    })
  } finally {
    if (canvas) {
      canvas.width = 0
      canvas.height = 0
    }
    URL.revokeObjectURL(objectUrl)
  }
}
