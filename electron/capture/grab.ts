import { desktopCapturer, screen } from 'electron'
import type { DisplayShot } from './types'

export async function grabPrimaryDisplay(): Promise<DisplayShot> {
  const display = screen.getPrimaryDisplay()
  const scale = display.scaleFactor || 1
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: {
      width: Math.round(display.size.width * scale),
      height: Math.round(display.size.height * scale),
    },
  })
  const source = sources.find((item) => item.display_id === String(display.id)) ?? sources[0]
  if (!source || source.thumbnail.isEmpty()) throw new Error('没有可截取的屏幕')
  const size = source.thumbnail.getSize()
  const png = source.thumbnail.toPNG()
  if (png.length === 0) throw new Error('截图为空')
  return {
    displayId: String(display.id),
    bounds: display.bounds,
    imageWidth: size.width,
    imageHeight: size.height,
    png,
  }
}
