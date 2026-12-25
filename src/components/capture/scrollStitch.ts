/*
 * 长截图纵向重叠匹配与拼接算法（纯像素计算，无 DOM 依赖，便于单测）。
 *
 * 思路：
 * 1. 先分别从顶部与底部探测两帧之间未移动的固定栏（吸顶导航 / 底部输入栏），
 *    在中间真正滚动的区间内做匹配，避免固定栏把偏移量误判为 0；
 * 2. 取上一帧滚动区底部的特征条带，在下一帧里向上滑动搜索最小像素均差（SAD），
 *    找到真实的滚动位移 dy；
 * 3. 若整块滚动区几乎无变化，返回 moved: false，供自动滚动检测「已到底部」。
 */

export interface FramePixels {
  width: number
  height: number
  data: Uint8ClampedArray
}

export interface StitchMatch {
  moved: boolean
  /** 本帧向下滚动新增的像素高度（> 0 表示有新内容可追加） */
  dy: number
  /** 顶部固定栏高度（像素） */
  stickyTop: number
  /** 底部固定栏高度（像素） */
  stickyBottom: number
  /** 最佳匹配处的平均绝对误差（越小越精准） */
  score: number
}

function rowMeanAbsDiff(
  a: Uint8ClampedArray,
  b: Uint8ClampedArray,
  width: number,
  rowA: number,
  rowB: number,
  stepX: number,
): number {
  let sum = 0
  let count = 0
  const baseA = rowA * width * 4
  const baseB = rowB * width * 4
  for (let x = 0; x < width; x += stepX) {
    const idxA = baseA + x * 4
    const idxB = baseB + x * 4
    sum +=
      Math.abs(a[idxA] - b[idxB]) +
      Math.abs(a[idxA + 1] - b[idxB + 1]) +
      Math.abs(a[idxA + 2] - b[idxB + 2])
    count += 3
  }
  return count > 0 ? sum / count : 0
}

export function findVerticalOverlap(prev: FramePixels, next: FramePixels): StitchMatch {
  const width = Math.min(prev.width, next.width)
  const height = Math.min(prev.height, next.height)
  if (width < 16 || height < 32) {
    return { moved: false, dy: 0, stickyTop: 0, stickyBottom: 0, score: 0 }
  }

  const stepX = Math.max(1, Math.floor(width / 120))
  const maxStickyTop = Math.floor(height * 0.35)
  const maxStickyBottom = Math.floor(height * 0.25)

  // 1. 探测顶部固定栏
  let stickyTop = 0
  while (stickyTop < maxStickyTop) {
    if (rowMeanAbsDiff(prev.data, next.data, width, stickyTop, stickyTop, stepX) > 3.0) break
    stickyTop += 1
  }

  // 2. 探测底部固定栏
  let stickyBottom = 0
  while (stickyBottom < maxStickyBottom) {
    const row = height - 1 - stickyBottom
    if (rowMeanAbsDiff(prev.data, next.data, width, row, row, stepX) > 3.0) break
    stickyBottom += 1
  }

  const bandTop = stickyTop
  const bandBottom = height - stickyBottom
  const bandH = bandBottom - bandTop
  if (bandH < 24) {
    return { moved: false, dy: 0, stickyTop, stickyBottom, score: 0 }
  }

  // 3. 判断中间滚动区是否根本没有变化（未滚动或已滚到底部）
  let unchangedSum = 0
  let unchangedRows = 0
  const checkStep = Math.max(1, Math.floor(bandH / 24))
  for (let y = bandTop; y < bandBottom; y += checkStep) {
    unchangedSum += rowMeanAbsDiff(prev.data, next.data, width, y, y, stepX)
    unchangedRows += 1
  }
  if (unchangedRows > 0 && unchangedSum / unchangedRows < 2.2) {
    return { moved: false, dy: 0, stickyTop, stickyBottom, score: unchangedSum / unchangedRows }
  }

  // 4. 在上一帧滚动区底部取一段特征条带，向下一帧上方滑动搜索最佳重叠位移 dy
  const stripH = Math.min(48, Math.max(16, Math.floor(bandH * 0.28)))
  const refY = bandBottom - stripH
  const maxDy = bandH - stripH
  const minDy = 3
  const stepY = stripH > 24 ? 2 : 1

  let bestDy = 0
  let bestScore = Infinity

  for (let dy = minDy; dy <= maxDy; dy += 1) {
    let diffSum = 0
    let sampled = 0
    for (let r = 0; r < stripH; r += stepY) {
      diffSum += rowMeanAbsDiff(prev.data, next.data, width, refY + r, refY - dy + r, stepX)
      sampled += 1
      // 早停剪枝：当前累加均值已超过历史最优，直接跳过
      if (sampled >= 4 && diffSum / sampled >= bestScore) break
    }
    const avg = sampled > 0 ? diffSum / sampled : Infinity
    if (avg < bestScore) {
      bestScore = avg
      bestDy = dy
    }
  }

  if (bestDy >= minDy && bestScore < 16) {
    return { moved: true, dy: bestDy, stickyTop, stickyBottom, score: bestScore }
  }

  return { moved: false, dy: 0, stickyTop, stickyBottom, score: bestScore }
}
