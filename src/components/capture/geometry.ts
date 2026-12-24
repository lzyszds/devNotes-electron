export interface Point {
  x: number
  y: number
}

export interface Selection {
  x: number
  y: number
  w: number
  h: number
}

export function normalizeSelection(origin: Point, point: Point): Selection {
  return {
    x: Math.min(origin.x, point.x),
    y: Math.min(origin.y, point.y),
    w: Math.abs(point.x - origin.x),
    h: Math.abs(point.y - origin.y),
  }
}

export function physicalSelection(
  selection: Selection,
  imageWidth: number,
  imageHeight: number,
  logicalWidth: number,
  logicalHeight: number,
): Selection {
  const ratioX = imageWidth / logicalWidth
  const ratioY = imageHeight / logicalHeight
  return {
    x: Math.round(selection.x * ratioX),
    y: Math.round(selection.y * ratioY),
    w: Math.max(1, Math.round(selection.w * ratioX)),
    h: Math.max(1, Math.round(selection.h * ratioY)),
  }
}

export function isValidSelection(selection: Selection, minimum = 4): boolean {
  return selection.w >= minimum && selection.h >= minimum
}
