/**
 * 全局按钮点击反馈入口（保留导出以兼容 main.tsx）。
 *
 * 旧版在这里用 pointerdown 往每个 button 里注入 Material 圆形涟漪 span，
 * 在透明按钮、卡片按钮、顶部信息条上会冒出一块灰色水波纹，观感突兀。
 * 现已改为纯 CSS 的克制微压反馈（见 src/index.css），零 DOM 注入、不遮挡内容。
 */
export function installClickRipple(): void {
  // 点击反馈已迁移至 index.css 的 :where(button:active) 微压动效，此处不再注入涟漪节点
}
