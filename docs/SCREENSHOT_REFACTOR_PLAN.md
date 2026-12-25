# 截图工具重构方案（纯 Electron）

> 状态：待确认。本文只是方案，尚未改动任何代码。
> 已确认的前提：不支持 Linux；统一走 Electron 遮罩，不再依赖原生助手；圆角、阴影等样式统一在后处理里做；需要为长截图预留入口。

---

## 1. 现状诊断

### 1.1 三条互相纠缠的路径

| 平台 | 当前实现 | 位置 |
|---|---|---|
| Windows | 原生 exe，失败回退 Electron 遮罩 | [windowsNativeCapture.ts](file:///Users/mac/QQLink/devNotes-electron/electron/windowsNativeCapture.ts) |
| macOS | HEAD 用 `screencapture -i`；未提交改动已切到 Electron 遮罩 | [macRegionCapture.ts](file:///Users/mac/QQLink/devNotes-electron/electron/macRegionCapture.ts)、[main.ts](file:///Users/mac/QQLink/devNotes-electron/electron/main.ts#L595-L655) |
| 兜底 | Electron 透明全屏窗口加 React 遮罩 | [CaptureOverlay.tsx](file:///Users/mac/QQLink/devNotes-electron/src/components/capture/CaptureOverlay.tsx) |

### 1.2 已确认的缺陷（有代码证据）

| 编号 | 缺陷 | 证据 | 影响 |
|---|---|---|---|
| D1 | **遮罩入口被删，`?capture=1` 加载的是整个主界面。** HEAD 的 `src/main.tsx` 有 `isCaptureMode` 分支并 lazy 加载 `CaptureOverlay`，工作区未提交版本把它删了，而 `createCaptureWindow` 仍用 `?capture=1` 开窗 | `git show HEAD:src/main.tsx` 第 38、67、81 行；当前 `main.tsx` 无此分支；全仓只有 `CaptureOverlay.tsx` 自身引用它 | 截图出不来；遮罩收不到 `capture:ready`，也不会发 `capture:shown`，窗口要等 15 秒超时才报错 |
| D2 | 只截主屏 | `grabPrimaryScreen` 用 `getPrimaryDisplay()`，遮罩窗口只铺主屏 | 副屏无法截图 |
| D3 | 整屏图走 base64 data URL 过 IPC | `grabPrimaryScreen` 返回 `toDataURL()` | 4K 或 Retina 下几十 MB，慢且占内存 |
| D4 | 六个全局变量互相牵制 | `captureWindow`、`captureDestination`、`captureOpening`、`windowsCaptureController`、`captureShotPromise`、`pendingCapture`、`captureListenerReady` | 取消、回退、退出时容易漏清，状态残留 |
| D5 | 全局 `Escape` 兜底 | `globalShortcut.register('Escape')`，另有 `unregisterAll` 后的补丁（main.ts 509-525 行） | 与别处的快捷键逻辑耦合，残留时吃掉正常 Esc |
| D6 | Windows 调用签名不一致 | `openCapture` 向 `captureWindowsRegion` 传 4 个参数，函数只声明 3 个 | 圆角、阴影设置形同虚设（`tsc` 当时没报错，原因待查，见第 0 步） |
| D7 | 遮罩每次现建窗口并加载整页 | `createCaptureWindow` 每次 `new BrowserWindow` 加载 `index.html` | 慢、易闪、易出黑帧 |
| D8 | 过度的补偿性补丁 | `capture:shown` 双 `requestAnimationFrame`、15 秒超时、推拉两条路径抢图 | 复杂度高，是历史问题的遗留痕迹 |
| D9 | 未提交的测试方向与实现不一致 | [mac-region-capture.test.mjs](file:///Users/mac/QQLink/devNotes-electron/scripts/mac-region-capture.test.mjs) 按"原生助手加 `--radius`/`--shadow`"重写，但 `macRegionCapture.ts` 没有对应实现 | 测试无法通过，且方向与本方案冲突 |

### 1.3 需要先验证的疑点（第 0 步处理）

- 为什么 `npx tsc --noEmit -p tsconfig.json` 没报 D6：可能 `electron/` 不在该 tsconfig 的 `include` 内，说明主进程代码没有类型门禁。
- `lightOcr.ts` 里"长截图"相关匹配的真实含义。
- 工作区里 39 个未提交文件中，哪些与截图相关，避免重构时覆盖你的其他改动。

---

## 2. 目标与非目标

### 2.1 目标

1. 截图稳定可用：按快捷键必出，不卡死，不残留，不闪黑帧。
2. 多显示器、混合 DPI 正确。
3. 单一实现路径，状态集中管理，可测试。
4. 去用户感知的延迟：遮罩窗口常驻预热，唤起即显示。
5. 支持三种去向：翻译取字（OCR）、写入剪贴板、保存文件。
6. 圆角、阴影、背景统一后处理，Windows 和 macOS 一致。
7. 为长截图和标注预留入口，不需要推倒重来。

### 2.2 非目标（本轮不做）

- Linux 支持。
- 窗口自动吸附（需要获取其他应用窗口矩形，在纯 Electron 里没有可靠方式）。
- 长截图和标注的**完整实现**（只预留入口和数据结构）。
- 录屏、GIF。
- 手机端（Capacitor）截图。

---

## 3. 总体架构

### 3.1 进程与窗口

```mermaid
flowchart LR
  subgraph Main["主进程 electron/capture/"]
    S["CaptureSession<br/>状态机"]
    G["grab.ts<br/>抓屏"]
    W["overlayManager.ts<br/>遮罩窗口池"]
    P["captureProtocol.ts<br/>自定义协议"]
    D["destination.ts<br/>交付"]
  end
  subgraph Overlay["遮罩渲染进程 ?capture=1 (每屏一个)"]
    UI["CaptureOverlay<br/>选区交互"]
    C["compose.ts<br/>裁剪+圆角+阴影"]
  end
  Main2["主窗口<br/>OCR 翻译"]
  S --> G --> P
  S --> W
  W --> UI
  UI -->|"选区 rect"| S
  UI --> C -->|"PNG ArrayBuffer"| S
  S --> D --> Main2
```

### 3.2 模块划分

```
electron/capture/
  index.ts            对外唯一入口：registerCapture(app)、openCapture(destination)
  session.ts          状态机、单例、取消与超时、统一清理
  grab.ts             desktopCapturer 抓屏；按显示器输出 {displayId, bounds, scale, bitmap}
  overlayManager.ts   遮罩窗口预热、每屏一窗、显示、隐藏、销毁、闲置回收
  captureProtocol.ts  devnotes-capture:// 协议，从内存提供底图，避免 base64
  destination.ts      translate / clipboard / save / pin(预留) 的统一出口
  permission.ts       macOS 屏幕录制权限检查与引导
  ipc.ts              集中注册 capture:* 的 IPC，校验 sender
  types.ts            共享类型（Region、DisplayShot、CaptureResult、错误码）
src/components/capture/
  CaptureOverlay.tsx  容器：订阅会话、分发事件
  SelectionLayer.tsx  选区绘制、拖拽、缩放、键盘微调
  Magnifier.tsx       放大镜和取色
  Toolbar.tsx         选区确认后的工具栏
  compose.ts          纯函数：裁剪、圆角、阴影、背景（可单测）
  geometry.ts         纯函数：CSS 像素和物理像素换算、边界约束
```

> 约定：`electron/capture/` 以外不允许再出现 `captureWindow` 之类的状态变量。`main.ts` 只保留一行 `registerCapture(...)`。

### 3.3 状态机

```mermaid
stateDiagram-v2
  [*] --> Idle
  Idle --> Preparing: openCapture(dest)
  Preparing --> Idle: 权限失败 / 抓屏失败
  Preparing --> Selecting: 底图就绪 + 遮罩已显示
  Selecting --> Composing: 用户确认选区
  Selecting --> Cancelled: Esc / 右键 / 失焦 / 显示器变化
  Composing --> Delivering: 得到 PNG
  Composing --> Failed: 合成失败
  Delivering --> Idle: 交付完成
  Cancelled --> Idle
  Failed --> Idle
```

规则：

- 单例。非 `Idle` 时再次触发快捷键，视为"重复触发"，忽略（或在 `Selecting` 时当作取消，由设置决定，默认忽略）。
- 每次会话有唯一 `sessionId`。所有异步回调（抓屏结果、IPC 回包）都带 `sessionId`，对不上的丢弃，**根治旧任务污染新会话**。
- 一个 `AbortController` 贯穿整个会话。取消、应用退出、显示器变化、渲染进程崩溃都走同一个 `teardown(reason)`。
- `teardown` 是幂等的：隐藏遮罩、释放底图、清临时文件、复位状态、通知渲染层。

---

## 4. 抓屏与多屏

### 4.1 流程

1. `Preparing` 阶段在**遮罩显示之前**完成抓屏，否则会拍到自己。
2. `screen.getAllDisplays()` 取全部显示器；对每块屏用 `desktopCapturer.getSources({types:['screen'], thumbnailSize: 物理分辨率})`，按 `display_id` 匹配。
3. 每块屏产出 `DisplayShot { displayId, bounds(逻辑), scaleFactor, bitmap(PNG buffer 或 nativeImage) }`。
4. 鼠标所在的屏作为"主交互屏"，其遮罩先显示并获得焦点。

### 4.2 坐标体系（最容易出错的点，必须统一）

| 坐标 | 单位 | 用途 |
|---|---|---|
| 逻辑坐标 | DIP / CSS 像素 | 窗口位置、鼠标事件、选区 UI |
| 物理坐标 | 实际像素 | 底图像素、裁剪、输出 |

- 底图尺寸按物理分辨率抓取，换算比例以**图像实际宽度除以逻辑宽度**为准，不直接信 `scaleFactor`（Windows 非整数缩放下会有误差）。
- 换算只发生在 `geometry.ts` 一个文件里，并配单元测试（125%、150%、200%、混合 DPI 双屏）。
- 选区跨屏：本轮约束为**选区只能在一块屏内**。拖出边界时钳制在该屏内。跨屏拼接放到后续版本。

### 4.3 已知坑与对策

| 坑 | 对策 |
|---|---|
| macOS 首次抓屏触发系统授权 | 见第 8 节权限流程 |
| `getSources` 在 4K 多屏下可能耗时数百毫秒 | 唤起时并行抓所有屏；遮罩已预热，只需等抓屏结果 |
| DRM 保护内容抓出来是黑的 | 属于系统限制，文档说明，不处理 |
| 抓屏期间屏幕内容在变 | 抓完立即冻结，之后一律使用冻结底图 |
| 显示器热插拔或分辨率改变 | 监听 `display-added/removed/metrics-changed`，会话中触发则取消并提示 |

---

## 5. 遮罩窗口

### 5.1 窗口配置

- 每块屏一个窗口，`x/y/width/height` 取该屏 `bounds`。
- 与剪贴板面板一致的做法：`type: 'panel'`，配合现有 `nonactivating.node`，**macOS 上不抢前台应用的焦点、不切换 Space、不干扰全屏应用**。
- `frame:false`、`alwaysOnTop`（`screen-saver` 层级）、`skipTaskbar`、`hasShadow:false`、`resizable:false`。
- Windows：`focusable:true`，显示时 `focus()`，用 `moveTop()` 保证高于任务栏。
- `webPreferences`：`contextIsolation:true`、`nodeIntegration:false`、`spellcheck:false`、`backgroundThrottling:false`、`sandbox:true`（遮罩不需要 Node）。

### 5.2 不透明窗口，不用透明窗口

当前用 `transparent:true`。透明窗口在 Windows 上有合成层问题，在 macOS 上关闭时容易露出闪烁。新方案：

- 窗口背景设为不透明，底图铺满。
- 只有整屏底图 + 压暗层，没有任何需要透出桌面的内容，所以不需要透明。
- 这直接消除"关闭时露一帧背景色"这一类问题。

### 5.3 预热与生命周期

- 应用启动后空闲时（`app.whenReady` 之后延迟若干秒），创建**一个**隐藏的遮罩窗口并加载 `?capture=1`，页面里只挂一个轻量入口，不加载 App、不加载 OCR。
- 唤起截图时按显示器数量补齐窗口（多出的窗口按需创建，用完与首窗一起隐藏复用）。
- 和剪贴板面板同款回收策略：隐藏后闲置 N 分钟（默认 10 分钟）销毁渲染进程，下次唤起再建。冷启动那一次只是慢一点，不影响正确性。
- **入口轻量化是关键**：`main.tsx` 恢复 `?capture=1` 分支，并**在最前面就分流**，不 import App、不 `loadAiChannel`、不 `loadTranslateConfig`。预热窗口的内存目标：不高于草稿纸小窗。

### 5.4 显示与隐藏（防黑帧）

显示顺序：
1. 底图已通过自定义协议被遮罩的 `<img>` 解码完成（`img.decode()`）。
2. 遮罩渲染进程发 `capture:ready(sessionId)`。
3. 主进程收到后对**所有屏**的窗口一起 `show()`，鼠标所在屏最后 `focus()`。

隐藏顺序：
1. 渲染层先把内容置空（避免下次显示时先闪旧图）。
2. 主进程 `hide()`（不 `close`）。
3. 释放本次底图。

---

## 6. 图像传输

用自定义协议替代 base64：

- 注册 `devnotes-capture://session/<sessionId>/<displayId>.png`，由主进程 `protocol.handle` 从内存返回对应底图。
- 协议只响应**当前会话**的 sessionId，会话结束后立刻失效，其他页面拿不到。
- 遮罩里 `<img src="devnotes-capture://...">` 直接加载，不经过 IPC 序列化，不进 JS 字符串。
- 最终结果（裁剪后的小图）用 `ArrayBuffer` 经 `ipcRenderer.invoke` 传回，不走 base64。

> 需要验证：协议在 `protocol.registerSchemesAsPrivileged` 里要声明 `secure`、`supportFetchAPI`。在第 1 阶段做最小验证。

---

## 7. 选区交互

### 7.1 基础（第 1 阶段必做）

- 按下拖拽画选区，松手进入"已选定"状态，不立即提交。
- 已选定后：可整体拖动，8 个控制点缩放，方向键 1 像素微调，Shift+方向键 10 像素。
- 尺寸标签：显示 `宽 × 高`，贴边时自动换位置。
- 提交：Enter 或双击选区或点击工具栏的"完成"。
- 取消：Esc、右键、点击选区外且未选定。
- 压暗层用 `clip-path` 挖空选区；选区边框与手柄用 SVG，保证物理像素对齐。
- 误触保护：宽或高小于 4 像素视为误触，回到可框选状态（保持现有行为）。

### 7.2 增强（第 3 阶段）

- 放大镜：跟随光标，显示周围像素和坐标。
- 取色：按 `C` 复制颜色值，格式可选 HEX / RGB。
- 工具栏：选区下方浮出，按钮为 复制、保存、翻译取字、取消。放不下时自动换到选区上方或内侧。
- 全屏快捷：双击空白或按 `A` 全选当前屏。

### 7.3 性能约束

- 拖拽过程中只更新一个 `transform/clip-path`，用 `requestAnimationFrame` 合帧，不每次 `mousemove` 都 `setState`（现有实现每次都 setState）。
- 底图不重绘，压暗层与选区是独立层。

---

## 8. 权限与异常

### 8.1 macOS 屏幕录制权限

- 唤起时 `systemPreferences.getMediaAccessStatus('screen')`：
  - `granted`：继续。
  - `denied` / `restricted`：弹窗引导去系统设置，不打开遮罩（保留现有文案，提取到 `permission.ts`）。
  - `not-determined`：先发起一次抓屏触发系统授权弹窗，授权后系统可能要求重启应用；此流程里**遮罩尚未创建**，避免被置顶窗口挡住授权框。
- 抓到的图全黑或只有壁纸（未授权的典型现象）：检测"图像几乎无变化的纯色"并提示去检查权限，而不是继续展示一个无意义的遮罩。

### 8.2 异常矩阵

| 场景 | 处理 |
|---|---|
| 抓屏失败或超时 | 提示"截图失败"，原因写日志，状态回 `Idle` |
| 遮罩渲染进程崩溃 | `render-process-gone` 触发 `teardown`，并重建预热窗口 |
| 遮罩加载超过阈值（预热失败） | 销毁并重建；仍失败则弹错误，不留全屏窗口 |
| 会话中显示器变化 | 取消并提示 |
| 系统睡眠、锁屏 | `suspend` / `lock-screen` 事件取消会话 |
| 会话中应用退出 | `before-quit` 调 `teardown`，不再创建新窗口 |
| 连按快捷键 | 状态机忽略重复触发 |
| 用户点到遮罩之外（多屏另一块屏） | 该屏的遮罩也能响应，点击视为在该屏开始框选 |
| 合成（裁剪、圆角、阴影）失败 | 降级为输出未加样式的原图，并提示 |

### 8.3 不再使用全局 Esc

- Esc 由遮罩窗口自己的 `keydown` 监听。
- 兜底靠主进程的**看门狗**：遮罩显示后若超过设定时间（例如 5 分钟）无任何交互，自动取消。
- 窗口 `blur` 且不是切到另一块遮罩屏时，取消会话（遮罩的窗口都是自己的，切屏不触发取消）。

---

## 9. 后处理（圆角、阴影、背景）

### 9.1 位置与方式

- 放在**遮罩渲染进程**里，用 `OffscreenCanvas`（不可用时回退普通 canvas）。理由：底图已解码在这个进程里，不需要再传一次；不新增 `sharp` 之类的原生依赖，打包不变复杂。
- 纯函数 `compose(image, region, style) -> Blob`，放 `src/components/capture/compose.ts`，可以在 Node 里用 `@napi-rs/canvas` 或 vitest 的 jsdom 环境做单测（若不引入依赖，则至少测几何和参数换算）。

### 9.2 样式参数

| 参数 | 来源 | 说明 |
|---|---|---|
| 圆角半径 | `screenshot-corner-radius` | 单位逻辑像素，按缩放比例换算到物理像素 |
| 阴影 | `screenshot-shadow` | 开启后外扩画布，阴影用 canvas 的 `shadowBlur` |
| 背景 | 新增 `screenshot-background`（透明 / 纯色 / 渐变） | 默认透明 |
| 内边距 | 新增 `screenshot-padding` | 配合阴影和背景使用 |

> 注意：圆角和阴影只对"保存、复制到剪贴板"生效；**OCR 和翻译用原始裁剪图**，不加样式（样式会降低识别率，也无意义）。

### 9.3 目的地与样式的关系

| 去向 | 是否加样式 |
|---|---|
| translate（OCR） | 否 |
| clipboard | 是（读设置） |
| save | 是（读设置） |
| 长截图（预留） | 默认否 |

---

## 10. 交付（destination）

统一接口：

```ts
type Destination = 'translate' | 'clipboard' | 'save'
deliver(result: CaptureResult, dest: Destination): Promise<void>
```

| 去向 | 行为 |
|---|---|
| translate | 复用现有 `deliverCapture` 的链路（主窗口推送与就绪补推），**保留 `pendingCapture` / `captureListenerReady` 的语义但收进 `destination.ts`**，避免"刷新重放上次截图"的老问题（[main.ts L672-L695](file:///Users/mac/QQLink/devNotes-electron/electron/main.ts#L672-L695) 的注释要原样迁移） |
| clipboard | 写系统剪贴板，成功后用系统通知提示，不弹窗 |
| save | 默认保存目录加时间戳文件名；弹出保存对话框可选；保存后在通知里提供"在访达或资源管理器中显示" |

取消时统一发 `capture:cancelled`（已有），渲染层据此清 OCR 队列。

---

## 11. 长截图（预留，第 4 阶段实现）

### 11.1 做法

纯 Electron 方案下，长截图采用"**用户手动滚动，应用持续抓帧拼接**"：

1. 遮罩里选定区域，进入"长截图模式"。
2. 遮罩窗口变成"只保留边框的穿透窗口"：`setIgnoreMouseEvents(true, {forward:true})`，滚轮事件穿透到下面的应用；边框和提示在一个小浮层里。
3. 主进程每 150 毫秒左右按选区矩形抓一帧（`desktopCapturer` 抓该屏后裁剪）。
4. 拼接：对相邻两帧在垂直方向做重叠检测（取一条特征带，按行哈希或模板匹配），只拼接新增部分。
5. 用户点完成或按 Enter 结束，输出拼接后的长图。

### 11.2 约束与风险

- 不做自动滚动（需要原生输入模拟），避免引入 `robotjs` 之类依赖。
- 固定的吸顶或吸底元素会造成重复，需要检测并裁掉。
- 抓帧频率与滚动速度不匹配会丢帧，要给用户"滚慢一点"的提示和进度反馈。
- 此阶段是独立的大工作量，**本轮只在 `CaptureSession` 预留 `mode: 'normal' | 'long'` 与 `pickRegion` 能力，不实现拼接**。

---

## 12. IPC 协议

全部集中在 `electron/capture/ipc.ts`，通道命名统一前缀 `capture:`，并**校验 sender 是遮罩窗口**。

| 通道 | 方向 | 载荷 | 说明 |
|---|---|---|---|
| `capture:start` | 主窗口到主进程 | `{ destination }` | 取代 `start-capture` / `start-screenshot`（保留旧名做一版兼容别名） |
| `capture:session` | 主进程到遮罩 | `{ sessionId, display, shotUrl, settings }` | 下发本屏底图地址与样式设置 |
| `capture:ready` | 遮罩到主进程 | `{ sessionId }` | 底图解码完成，可显示 |
| `capture:commit` | 遮罩到主进程（invoke） | `{ sessionId, png: ArrayBuffer }` | 提交合成后的结果 |
| `capture:cancel` | 遮罩到主进程 | `{ sessionId }` | 取消 |
| `capture:cancelled` | 主进程到主窗口 | 无 | 保持现有名称，渲染层不用改 |
| `capture:ocr-request` / `capture:ocr-ready` | 保持现有 | | 不动，降低迁移风险 |

旧通道 `request-capture-shot`、`finish-capture`、`cancel-capture`、`capture:shown`、`capture:ready` 在迁移完成后删除，同时清理 [preload.ts](file:///Users/mac/QQLink/devNotes-electron/electron/preload.ts) 与 [src/preload.js](file:///Users/mac/QQLink/devNotes-electron/src/preload.js) 与 `src/env.d.ts` 里对应的声明。

---

## 13. 设置与快捷键

- 现有设置项保留并接通：`screenshot-corner-radius`、`screenshot-shadow`。
- 新增：`screenshot-background`、`screenshot-padding`、`screenshot-save-dir`、`screenshot-after-capture`（默认动作）、`screenshot-sound`（可选）。
- 设置页入口在 [GeneralPanel.tsx](file:///Users/mac/QQLink/devNotes-electron/src/components/settings/GeneralPanel.tsx)，快捷键沿用 [shortcutSettings.ts](file:///Users/mac/QQLink/devNotes-electron/src/utils/shortcutSettings.ts)。
- 设置变更后遮罩在**下次会话**生效，不热更新进行中的会话。
- UI 规范遵循仓库约定：控件走 `@/components/ui`，颜色走令牌，不出现 emoji；新增设置组件要在 `registry.ts` 登记，并跑 `npm run check:ui`。
- 遮罩本身属于瞬时浮层，允许小面积毛玻璃，但不要滥用大面积 `backdrop-filter`。

---

## 14. 安全

- 自定义协议只服务当前会话底图，路径带不可猜的 sessionId，会话结束即失效。
- IPC 全部校验 `event.sender` 是否为遮罩窗口，沿用现有的 sender 检查风格。
- 不写长期临时文件；确需落盘时用 `mkdtemp`（0700）并在 `teardown` 中删除。
- 遮罩渲染进程开启 `sandbox`，不暴露 Node。
- 日志不记录图像内容，只记大小、耗时、阶段。

---

## 15. 可观测性

- 复用 `mainLog`，每次会话输出一行摘要：`sessionId`、屏幕数、抓屏耗时、显示耗时、总耗时、去向、结果。
- 错误统一枚举：`PERMISSION_DENIED`、`GRAB_FAILED`、`OVERLAY_LOAD_TIMEOUT`、`OVERLAY_CRASHED`、`DISPLAY_CHANGED`、`COMPOSE_FAILED`、`DELIVER_FAILED`、`CANCELLED`，便于定位。
- 性能预算（作为验收标准）：
  - 快捷键到遮罩可见：预热状态下 ≤ 300 毫秒（单屏 1080p）。
  - 确认选区到结果交付：≤ 200 毫秒（不含 OCR）。
  - 预热窗口常驻内存：不高于草稿纸小窗。

---

## 16. 迁移与清理清单

| 项目 | 处理 |
|---|---|
| `electron/macRegionCapture.ts` | 删除（当前主流程已不使用） |
| `scripts/mac-region-capture.test.mjs` | **你的未提交改动**；方向与方案冲突，改写为针对新模块的测试，动之前先和你确认 |
| `electron/windowsNativeCapture.ts`、`native/win-capture/`、`scripts/build-win-capture.cjs`、`scripts/windows-capture.test.mjs` | 待你决定是否删除；删除时同步清理 `package.json` 的 `extraResources` 与 `scripts/run-electron-builder.cjs` |
| `main.ts` 内的 `openCapture`、`createCaptureWindow`、`grabPrimaryScreen`、`closeCaptureWindow`、相关 IPC | 搬入 `electron/capture/`，`main.ts` 只留注册调用 |
| `src/main.tsx` | 恢复 `?capture=1` 分支，并最先分流 |
| `src/components/capture/CaptureOverlay.tsx` | 按第 3.2 节拆分重写 |
| android 构建产物里的 `CaptureOverlay-*.js` | 属于生成物，不用手改；确认移动端构建不受影响（`BUILD_TARGET=capacitor`） |
| 旧 IPC 通道和 preload 声明 | 迁移完成后一并删除 |

---

## 17. 测试策略

### 17.1 自动化

- 单元测试（不依赖 Electron）：
  - `geometry.ts`：逻辑与物理坐标换算、选区钳制、跨屏边界（含 125%、150%、200%、混合 DPI）。
  - `session.ts`：状态机转换、重复触发、取消、超时、旧 `sessionId` 回调被丢弃。
  - `compose.ts`：圆角和阴影的参数换算与输出尺寸。
  - 目的地：剪贴板、保存、翻译分支。
- 沿用仓库现有的 `scripts/*.test.mjs` 风格，新增 `scripts/capture-*.test.mjs`。
- 每个阶段结束必跑：`npx tsc --noEmit -p tsconfig.json`、`npm run check:ui`、`npx vite build`。
- 如发现 `electron/` 不在类型检查范围内，补一个 `tsconfig.electron.json` 并加入检查，防止 D6 这类签名错误再次逃过。

### 17.2 手动验证矩阵

| 维度 | 取值 |
|---|---|
| 平台 | macOS、Windows |
| 显示器 | 单屏、双屏、混合 DPI、副屏在主屏左侧或上方（负坐标） |
| 前台应用 | 普通窗口、全屏应用、其他 Space、Windows 任务栏自动隐藏 |
| 权限 | 已授权、未授权、被拒绝 |
| 操作 | 框选、拖动、缩放、方向键微调、Esc、右键、失焦、连按快捷键 |
| 去向 | 翻译、剪贴板、保存 |
| 样式 | 无样式、圆角、阴影、圆角加阴影 |
| 异常 | 会话中拔显示器、睡眠唤醒、遮罩进程被杀 |

---

## 18. 分阶段计划

| 阶段 | 内容 | 验收标准 | 风险 |
|---|---|---|---|
| **0 摸底**（不改行为） | 查清 tsc 为何没报 D6；查 `lightOcr.ts` 的长截图匹配；盘点截图相关的未提交改动；确认 `?capture=1` 的删除是否有意 | 产出一份事实清单 | 低 |
| **1 止血与最小闭环** | 恢复 `main.tsx` 的 `?capture=1` 轻量分流；遮罩跑通；macOS 与 Windows 都能"框选到 OCR 或剪贴板" | 单屏下按快捷键必出、能完成、能取消，无残留窗口 | 中，需实测 macOS 首帧 |
| **2 重构为会话** | 新建 `electron/capture/`；状态机；去掉全局变量与全局 Esc；统一 IPC；自定义协议传图 | `main.ts` 中不再有截图状态变量；单元测试通过 | 中 |
| **3 多屏与预热** | 每屏一窗；预热与闲置回收；热插拔与睡眠处理 | 双屏和混合 DPI 矩阵通过；性能预算达标 | 中到高，坐标换算最易出错 |
| **4 体验增强** | 可调选区、放大镜、取色、工具栏、后处理（圆角、阴影、背景）、保存去向、设置页 | 手动矩阵全过；`check:ui` 通过 | 低到中 |
| **5 长截图**（独立立项） | 手动滚动抓帧拼接 | 另行评审 | 高 |

建议先只批准阶段 0 到 2，阶段 3 起根据实测结果再定节奏。

---

## 19. 回滚与发布

- 每个阶段独立提交；阶段 1 完成后即可发给你自测，不等全部完成。
- 阶段 2 迁移期间保留旧 IPC 别名一版，渲染层的 `capture:ocr-request` 链路不改，降低回归面。
- 发版按仓库规则：**只有你明确要求时才发版、bump 版本、触发远程构建**，本方案不包含任何发版动作。

---

## 20. 主要风险与对策

| 风险 | 概率 | 对策 |
|---|---|---|
| macOS 遮罩首帧或关闭时仍有闪烁 | 中 | 不透明窗口、预热、先清内容再隐藏；阶段 1 先实测，不达标再调整 |
| 混合 DPI 坐标换算出错 | 中 | 换算集中在一个文件并配测试；矩阵手测 |
| `nonactivating.node` 在某些环境不可用 | 低 | 沿用剪贴板面板的回退逻辑（`canClipboardWindowFocus`） |
| 自定义协议配置不当导致底图加载失败 | 低 | 阶段 1 最小验证；失败时可退回临时文件加 `file://` |
| 你的未提交改动与重构冲突 | 中 | 阶段 0 盘点；改动前逐文件确认，不使用 `git stash` |

---

## 21. 需要你拍板的事项

1. 是否同意"阶段 0 到 2 先做，阶段 3 起视实测再定"？
2. Windows 原生助手（`native/win-capture` 及相关脚本）是否删除？
3. 遮罩里的"工具栏"是否要放进第一版？还是先只做框选加快捷键？
4. 默认的"完成后动作"：翻译、剪贴板、还是弹出工具栏让用户选？
5. 选区是否允许跨屏？本方案默认**不允许**。
6. 是否同意我动那份未提交的 `scripts/mac-region-capture.test.mjs`（改写）？

---

## 附录 A：阶段 0 摸底结果

| 疑点 | 结论 |
|---|---|
| tsc 为何没报 D6 | 确认原因：`tsconfig.json` 的 `include` 只有 `src`，`electron/` 不在类型检查范围内，主进程代码没有类型门禁。阶段 2 需补 `tsconfig.electron.json` 并纳入检查 |
| `lightOcr.ts` 的"长截图"匹配 | 只是一条注释（单张图识别超时的余量说明），仓库里**没有**长截图实现，长截图属于全新功能 |
| `?capture=1` 入口被删是否有意 | `src/main.tsx` 的未提交改动连注释都同步改成了"三种窗口"，看起来是有意删除（配合 macOS 改走原生框选）。但随后 macOS 又被切到 Electron 遮罩，`main.ts` 仍用 `?capture=1`，两处改动互相矛盾，形成 D1 |
| 工作区里与截图相关的未提交文件 | `electron/main.ts`、`electron/preload.ts`、`src/preload.js`、`src/env.d.ts`、`src/main.tsx`、`src/App.tsx`、`src/utils/ocrRunStore.ts`、`src/utils/translateInbox.ts`、`src/utils/shortcutSettings.ts`、`src/components/settings/GeneralPanel.tsx`、`src/components/settings/settingsSearchIndex.ts`、`scripts/mac-region-capture.test.mjs`、`scripts/run-electron-builder.cjs`、`package.json`。其余（proxy、deskflow 等）与截图无关，重构时不碰 |

## 附录 B：待确认事项的默认处理

在你未另行指定前，按以下默认执行：

1. 先做阶段 0 到 2，阶段 3 起视实测再定。
2. Windows 原生助手相关文件**暂不删除**，仅让主流程不再调用，等遮罩稳定后再单独询问。
3. 第一版不带遮罩工具栏，先做框选、确认、取消。
4. 默认去向沿用现有：快捷键触发翻译取字，独立截图写剪贴板。
5. 选区不允许跨屏。
6. 不改 `scripts/mac-region-capture.test.mjs`，该文件保持原样，等你确认后再处理。
