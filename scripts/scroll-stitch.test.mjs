import assert from 'node:assert/strict'
import test from 'node:test'
import { findVerticalOverlap } from '../src/components/capture/scrollStitch.ts'

function makeSyntheticPage(width, height) {
  const data = new Uint8ClampedArray(width * height * 4)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4
      // 每行生成独特纹理，模拟真实网页文本与色块
      const band = Math.floor(y / 14)
      data[idx] = (band * 53 + x * 3 + y * 7) % 256
      data[idx + 1] = (band * 97 + x * 5 + y * 11) % 256
      data[idx + 2] = (band * 29 + x * 7 + y * 13) % 256
      data[idx + 3] = 255
    }
  }
  return data
}

function sliceViewport(page, width, scrollY, viewH, stickyTop = 0, stickyBottom = 0) {
  const out = new Uint8ClampedArray(width * viewH * 4)
  for (let y = 0; y < viewH; y += 1) {
    let srcY = scrollY + y
    if (y < stickyTop) srcY = y
    else if (y >= viewH - stickyBottom) srcY = viewH - (viewH - y)
    const dstOff = y * width * 4
    const srcOff = srcY * width * 4
    out.set(page.subarray(srcOff, srcOff + width * 4), dstOff)
  }
  return { width, height: viewH, data: out }
}

test('纯内容向下滚动 60px 时精准匹配 dy = 60', () => {
  const width = 120
  const viewH = 200
  const page = makeSyntheticPage(width, 600)
  const f1 = sliceViewport(page, width, 0, viewH)
  const f2 = sliceViewport(page, width, 60, viewH)
  const match = findVerticalOverlap(f1, f2)
  assert.equal(match.moved, true)
  assert.equal(match.dy, 60)
})

test('带吸顶导航与固定底栏时仍精准匹配滚动偏移', () => {
  const width = 120
  const viewH = 220
  const page = makeSyntheticPage(width, 700)
  const f1 = sliceViewport(page, width, 40, viewH, 30, 24)
  const f2 = sliceViewport(page, width, 112, viewH, 30, 24)
  const match = findVerticalOverlap(f1, f2)
  assert.equal(match.moved, true)
  assert.equal(match.dy, 72)
  assert.ok(match.stickyTop >= 28)
  assert.ok(match.stickyBottom >= 22)
})

test('画面未滚动时返回 moved = false', () => {
  const width = 100
  const viewH = 180
  const page = makeSyntheticPage(width, 400)
  const f1 = sliceViewport(page, width, 20, viewH)
  const f2 = sliceViewport(page, width, 20, viewH)
  const match = findVerticalOverlap(f1, f2)
  assert.equal(match.moved, false)
  assert.equal(match.dy, 0)
})
