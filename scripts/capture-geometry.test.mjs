import assert from 'node:assert/strict'
import test from 'node:test'
import { isValidSelection, normalizeSelection, physicalSelection } from '../src/components/capture/geometry.ts'

test('从任意方向拖拽都归一化为左上角和正尺寸', () => {
  assert.deepEqual(normalizeSelection({ x: 120, y: 80 }, { x: 20, y: 10 }), {
    x: 20,
    y: 10,
    w: 100,
    h: 70,
  })
})

test('按实际图片尺寸换算 125% 混合比例', () => {
  assert.deepEqual(
    physicalSelection({ x: 8, y: 12, w: 100, h: 80 }, 2500, 1800, 2000, 1440),
    { x: 10, y: 15, w: 125, h: 100 },
  )
})

test('按实际图片尺寸换算 150% 与 200%', () => {
  assert.deepEqual(
    physicalSelection({ x: 10, y: 20, w: 100, h: 40 }, 1500, 900, 1000, 600),
    { x: 15, y: 30, w: 150, h: 60 },
  )
  assert.deepEqual(
    physicalSelection({ x: 10, y: 20, w: 100, h: 40 }, 2000, 1200, 1000, 600),
    { x: 20, y: 40, w: 200, h: 80 },
  )
})

test('Retina 2 倍屏按遮罩实际显示尺寸换算', () => {
  assert.deepEqual(
    physicalSelection({ x: 100, y: 80, w: 400, h: 200 }, 4096, 2304, 2048, 1152),
    { x: 200, y: 160, w: 800, h: 400 },
  )
})

test('小于 4 CSS 像素的误触不提交', () => {
  assert.equal(isValidSelection({ x: 0, y: 0, w: 4, h: 4 }), true)
  assert.equal(isValidSelection({ x: 0, y: 0, w: 3, h: 8 }), false)
  assert.equal(isValidSelection({ x: 0, y: 0, w: 8, h: 3 }), false)
})
