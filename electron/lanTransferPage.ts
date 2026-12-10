/**
 * 局域网中转台的网页端页面（手机 / 另一台电脑浏览器访问）。由电脑端服务直接返回，没有任何外部资源。
 *
 * 视觉体系与桌面端保持一致：冷白毛玻璃 + 克制靛蓝（#3B5BD9）+ 翡翠绿（#1F7A68）+ 丹红（#D1453B），
 * 窄屏为流畅单栏，宽屏（>= 860px）自动切换为双栏悬浮胶囊布局。
 *
 * 兼容性目标：iOS 9+ Safari、Android 4.4+ 系统 WebView（Chromium 37+）。
 * - JS 只用 ES5：var、function、字符串拼接，不用箭头函数、const、模板字符串、Promise、fetch。
 * - 网络请求全部走 XMLHttpRequest，DOM 只用 ES5 时代就有的 API。
 * - CSS 不用变量（var）、flex 的 gap、inset、aspect-ratio；动画和变换加 -webkit- 前缀；
 *   安全区用 env() 时前面必须先写一条不带 env 的兜底声明。
 * - 深色模式用 prefers-color-scheme，旧浏览器不认识时自动落回浅色。
 */
export const LAN_TRANSFER_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="color-scheme" content="light dark" />
<title>devNotes · 局域网互传</title>
<style>
  * { -webkit-box-sizing: border-box; box-sizing: border-box; -webkit-tap-highlight-color: rgba(0,0,0,0); }
  html, body { margin: 0; padding: 0; min-height: 100%; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Helvetica Neue", "Microsoft YaHei", Arial, sans-serif;
    font-size: 14px;
    line-height: 1.5;
    color: #11151C;
    background-color: #EEF2F8;
    background-image:
      -webkit-radial-gradient(12% 0%, ellipse closest-side, rgba(59,91,217,0.14), rgba(59,91,217,0)),
      -webkit-radial-gradient(92% 100%, ellipse closest-side, rgba(31,122,104,0.10), rgba(31,122,104,0)),
      linear-gradient(rgba(17,21,28,0.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(17,21,28,0.035) 1px, transparent 1px);
    background-image:
      radial-gradient(820px 460px at 12% -6%, rgba(59,91,217,0.14), transparent 62%),
      radial-gradient(700px 420px at 92% 104%, rgba(31,122,104,0.10), transparent 62%),
      linear-gradient(rgba(17,21,28,0.035) 1px, transparent 1px),
      linear-gradient(90deg, rgba(17,21,28,0.035) 1px, transparent 1px);
    background-size: 100% 100%, 100% 100%, 28px 28px, 28px 28px;
    padding: 14px 14px 28px;
    padding-bottom: 28px;
    padding-bottom: calc(env(safe-area-inset-bottom) + 28px);
    -webkit-font-smoothing: antialiased;
  }

  .shell { max-width: 580px; margin: 0 auto; }

  /* 悬浮胶囊容器 */
  .capsule {
    background: rgba(255,255,255,0.92);
    border: 1px solid rgba(17,21,28,0.08);
    border-radius: 20px;
    box-shadow: 0 1px 0 rgba(255,255,255,0.92) inset, 0 1px 2px rgba(17,21,28,0.04), 0 16px 36px -18px rgba(23,31,53,0.22);
    overflow: hidden;
  }
  .capsule + .capsule { margin-top: 14px; }

  .hub-capsule { padding: 16px; }
  .stream-capsule { padding: 0; }

  /* 顶部品牌与在线状态 */
  .hub-head { overflow: hidden; padding: 0 2px 12px; }
  .brand { float: left; overflow: hidden; }
  .brand-icon {
    float: left; width: 32px; height: 32px; border-radius: 10px;
    background: #3B5BD9;
    background-image: -webkit-linear-gradient(145deg, #5B7BF0, #3B5BD9);
    background-image: linear-gradient(145deg, #5B7BF0, #3B5BD9);
    box-shadow: 0 4px 12px -3px rgba(59,91,217,0.45);
    text-align: center; line-height: 32px;
  }
  .brand-icon svg { display: inline-block; vertical-align: middle; width: 16px; height: 16px; color: #ffffff; }
  .brand-text { float: left; margin-left: 10px; }
  .brand-text h1 { margin: 0; font-size: 15px; font-weight: 650; letter-spacing: -0.02em; line-height: 1.25; }
  .brand-text p { margin: 1px 0 0; font-size: 11.5px; color: #5B6474; }

  .status-pill {
    float: right; margin-top: 4px; padding: 4px 10px; border-radius: 999px;
    background: #E8F5F1; color: #1F7A68; font-size: 11.5px; font-weight: 600;
  }
  .status-pill.offline { background: #FDECEA; color: #D1453B; }
  .status-dot {
    display: inline-block; width: 6px; height: 6px; margin-right: 5px; border-radius: 50%;
    background: #1F7A68; vertical-align: middle;
  }
  .status-pill.offline .status-dot { background: #D1453B; }

  /* 子卡片 */
  .sub-card {
    background: #FFFFFF;
    border: 1px solid rgba(17,21,28,0.08);
    border-radius: 14px;
    padding: 11px 12px;
  }
  .sub-card + .sub-card { margin-top: 10px; }

  .sub-head { overflow: hidden; margin-bottom: 8px; font-size: 11.5px; font-weight: 600; color: #5B6474; }
  .sub-head .l { float: left; }
  .sub-head .r { float: right; font-weight: 500; color: #3B5BD9; }

  /* 设备名输入行 */
  .name-row { overflow: hidden; }
  .name-btn {
    float: right; margin-left: 8px; height: 34px; padding: 0 12px;
    border: 1px solid rgba(59,91,217,0.24); border-radius: 9px;
    background: #EDF1FE; color: #2A44B4;
    font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer;
    -webkit-appearance: none; appearance: none;
  }
  .name-btn:active { opacity: 0.8; }
  .name-input-wrap { overflow: hidden; }
  .name-input {
    display: block; width: 100%; height: 34px; padding: 0 10px; margin: 0;
    border: 1px solid rgba(17,21,28,0.10); border-radius: 9px;
    background: #F6F8FC; color: #11151C;
    font: inherit; font-size: 13.5px; outline: none;
    -webkit-appearance: none; appearance: none;
  }
  .name-input:focus { border-color: #3B5BD9; background: #FFFFFF; }
  .hint { margin: 6px 2px 0; font-size: 11.5px; color: #6E7787; }

  /* 快捷文件投递区 */
  .pick-box {
    position: relative; display: block; width: 100%; padding: 16px 12px; text-align: center;
    border: 1.5px dashed rgba(59,91,217,0.34); border-radius: 14px;
    background: #F4F7FF; color: #2A44B4; cursor: pointer; overflow: hidden;
    margin-top: 10px;
  }
  .pick-box:active { background: #E9EFFD; }
  .pick-title { display: block; font-size: 13.5px; font-weight: 600; color: #2A44B4; }
  .pick-sub { display: block; margin-top: 3px; font-size: 11.5px; color: #5B6474; }
  .pick-box input { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }

  /* 右侧工具栏 + 分段器 */
  .stream-bar {
    padding: 12px 14px;
    border-bottom: 1px solid rgba(17,21,28,0.06);
    background: rgba(248,250,253,0.7);
  }
  .seg {
    padding: 3px; border-radius: 12px;
    background: rgba(17,21,28,0.055);
    overflow: hidden;
  }
  .seg button {
    float: left; width: 50%; margin: 0; padding: 7px 8px; border: 0; border-radius: 9px;
    font: inherit; font-size: 13px; font-weight: 600; color: #5B6474;
    background: transparent; cursor: pointer;
    -webkit-appearance: none; appearance: none;
  }
  .seg button.on {
    background: #FFFFFF; color: #11151C;
    box-shadow: 0 1px 3px rgba(17,21,28,0.08), 0 2px 8px -3px rgba(17,21,28,0.10);
  }
  .seg-cnt {
    display: inline-block; margin-left: 5px; padding: 0 6px; border-radius: 999px;
    background: rgba(17,21,28,0.06); color: #5B6474; font-size: 11px; font-weight: 600;
  }
  .seg button.on .seg-cnt { background: #EDF1FE; color: #3B5BD9; }
  .dot {
    display: inline-block; width: 6px; height: 6px; margin-left: 5px; border-radius: 50%;
    background: #3B5BD9; vertical-align: middle;
  }
  .dot.off { display: none; }

  /* 传输流区域 */
  .stream-body { padding: 12px 14px; min-height: 180px; }
  .off { display: none !important; }
  .pane.off { display: none; }

  .list-head { overflow: hidden; margin: 0 2px 8px; font-size: 11.5px; font-weight: 600; color: #6E7787; }
  .list-head .l { float: left; }
  .list-head .r { float: right; }

  ul { list-style: none; margin: 0; padding: 0; }
  li {
    padding: 10px; margin-top: 8px;
    border: 1px solid rgba(17,21,28,0.07);
    border-radius: 14px;
    background: #FFFFFF;
    -webkit-animation: rise 0.28s ease-out both;
    animation: rise 0.28s ease-out both;
  }
  li:first-child { margin-top: 0; }

  .rec-row { overflow: hidden; }
  .rec-icon {
    float: left; width: 40px; height: 40px; margin-right: 10px;
    border-radius: 10px; border: 1px solid rgba(59,91,217,0.16);
    background: #EDF1FE; overflow: hidden;
  }
  .rec-icon.file { border-color: rgba(31,122,104,0.18); background: #E8F5F1; }
  .rec-icon svg { display: block; width: 40px; height: 40px; }

  .rec-right { float: right; margin-left: 8px; padding-top: 4px; }
  .rec-main { overflow: hidden; }
  .rec-title {
    font-size: 13.5px; font-weight: 600; color: #11151C;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
  }
  .rec-meta { margin-top: 2px; font-size: 11.5px; color: #6E7787; }
  .tag-edited {
    display: inline-block; margin-left: 5px; padding: 0 5px; border-radius: 5px;
    background: #F1F3F8; color: #5B6474; font-size: 10px; font-weight: 500;
  }

  .txt-box {
    margin-top: 8px; padding: 8px 10px; border-radius: 10px;
    background: #F6F8FC; border: 1px solid rgba(17,21,28,0.06);
    font-size: 13px; line-height: 1.55; color: #11151C;
    white-space: pre-wrap; word-wrap: break-word; word-break: break-all;
    max-height: 140px; overflow: auto;
  }

  .act {
    display: inline-block; padding: 5px 11px; border: 1px solid rgba(59,91,217,0.22); border-radius: 9px;
    background: #EDF1FE; color: #2A44B4; font: inherit; font-size: 12px; font-weight: 600;
    text-decoration: none; cursor: pointer; -webkit-appearance: none; appearance: none;
  }
  .act.done { background: #E8F5F1; border-color: rgba(31,122,104,0.25); color: #1F7A68; }

  .state { display: inline-block; padding: 3px 8px; border-radius: 999px; font-size: 11px; font-weight: 600; }
  .state.ok { background: #E8F5F1; color: #1F7A68; }
  .state.err { background: #FDECEA; color: #D1453B; }
  .state.busy { background: #EDF1FE; color: #3B5BD9; }

  .bar { height: 4px; margin-top: 7px; border-radius: 4px; background: rgba(17,21,28,0.08); overflow: hidden; }
  .bar i { display: block; height: 100%; width: 0; background: #3B5BD9; -webkit-transition: width 0.15s linear; transition: width 0.15s linear; }
  .retry {
    display: inline-block; margin-top: 6px; padding: 3px 8px;
    border: 1px solid rgba(209,69,59,0.28); border-radius: 7px;
    background: #FDECEA; color: #D1453B; font: inherit; font-size: 11.5px; font-weight: 600; cursor: pointer;
  }

  .empty {
    padding: 36px 12px; text-align: center; color: #6E7787; font-size: 13px;
  }
  .empty small { display: block; margin-top: 4px; font-size: 11.5px; color: #8A93A3; }

  /* 底部两层现代发送区 */
  .composer-wrap {
    padding: 12px 14px 14px;
    border-top: 1px solid rgba(17,21,28,0.06);
    background: rgba(241,243,248,0.55);
  }
  .composer-card {
    background: #FFFFFF;
    border: 1px solid rgba(17,21,28,0.12);
    border-radius: 15px;
    padding: 10px 11px 8px;
    box-shadow: 0 2px 10px -6px rgba(17,21,28,0.12);
  }
  .composer-input {
    display: block; width: 100%; min-height: 60px; max-height: 150px; padding: 0; margin: 0;
    border: 0; background: transparent; color: #11151C;
    font: inherit; font-size: 14px; line-height: 1.55; outline: none; resize: vertical;
    -webkit-appearance: none; appearance: none;
  }
  .composer-bar {
    overflow: hidden; margin-top: 8px; padding-top: 8px;
    border-top: 1px solid rgba(17,21,28,0.06);
  }
  .attach-btn {
    position: relative; float: left; padding: 5px 10px;
    border: 1px solid rgba(17,21,28,0.10); border-radius: 9px;
    background: #F6F8FC; color: #3A4350; font-size: 12px; font-weight: 600;
    cursor: pointer; overflow: hidden;
  }
  .attach-btn input { position: absolute; top: 0; left: 0; width: 100%; height: 100%; opacity: 0; cursor: pointer; }
  .send-btn {
    float: right; padding: 6px 14px; border: 0; border-radius: 9px;
    background: #3B5BD9; color: #FFFFFF; font: inherit; font-size: 12.5px; font-weight: 600;
    cursor: pointer; -webkit-appearance: none; appearance: none;
    box-shadow: 0 4px 12px -4px rgba(59,91,217,0.5);
  }
  .send-btn[disabled] { opacity: 0.42; box-shadow: none; cursor: default; }

  .foot-note {
    margin-top: 12px; text-align: center; color: #6E7787; font-size: 11.5px; line-height: 1.6;
  }

  /* 桌面浏览器拖拽上传遮罩 */
  .drop-mask {
    position: fixed; top: 14px; right: 14px; bottom: 14px; left: 14px;
    border-radius: 22px; border: 2px dashed #3B5BD9;
    background: rgba(237,241,254,0.92);
    text-align: center; display: none; z-index: 50;
  }
  .drop-mask.on { display: block; }
  .drop-inner {
    position: absolute; top: 50%; left: 0; right: 0; margin-top: -32px;
    color: #2A44B4;
  }
  .drop-inner strong { display: block; font-size: 17px; }
  .drop-inner span { display: block; margin-top: 4px; font-size: 12.5px; color: #5B6474; }

  /* Toast */
  .toast {
    position: fixed; left: 50%; bottom: 24px; margin-left: -120px; width: 240px; padding: 9px 16px;
    border-radius: 999px; background: rgba(17,21,28,0.92); color: #F7F8FC;
    font-size: 13px; font-weight: 600; text-align: center;
    box-shadow: 0 10px 28px -8px rgba(0,0,0,0.4); opacity: 0; visibility: hidden; z-index: 60;
    -webkit-transition: opacity 0.25s ease, visibility 0.25s; transition: opacity 0.25s ease, visibility 0.25s;
  }
  .toast.show { opacity: 1; visibility: visible; }

  @-webkit-keyframes rise { from { opacity: 0; -webkit-transform: translateY(8px); } to { opacity: 1; -webkit-transform: none; } }
  @keyframes rise { from { opacity: 0; transform: translateY(8px); } to { opacity: 1; transform: none; } }

  /* 宽屏（电脑浏览器访问）双栏独立悬浮胶囊 */
  @media (min-width: 860px) {
    body { padding: 20px; }
    .shell { max-width: 1080px; overflow: hidden; }
    .hub-capsule { float: left; width: 320px; }
    .stream-capsule { margin-left: 336px; margin-top: 0; }
    .capsule + .capsule { margin-top: 0; }
    .stream-body { min-height: 360px; max-height: 520px; overflow-y: auto; }
  }

  @media (prefers-color-scheme: dark) {
    body { color: #EDF0F6; background-color: #0E1117; background-image: none; }
    .capsule { background: #161B24; border-color: rgba(255,255,255,0.08); box-shadow: 0 14px 36px -18px rgba(0,0,0,0.65); }
    .sub-card, li, .composer-card { background: #1C2230; border-color: rgba(255,255,255,0.08); }
    .stream-bar { background: rgba(28,34,48,0.6); border-bottom-color: rgba(255,255,255,0.06); }
    .composer-wrap { background: rgba(14,17,23,0.55); border-top-color: rgba(255,255,255,0.06); }
    .seg { background: rgba(255,255,255,0.07); }
    .seg button { color: #9BA5B8; }
    .seg button.on { background: #242C3D; color: #EDF0F6; }
    .seg-cnt { background: rgba(255,255,255,0.08); color: #9BA5B8; }
    .seg button.on .seg-cnt { background: rgba(91,123,240,0.22); color: #93AEFF; }
    .name-input, .txt-box, .attach-btn { background: #121720; border-color: rgba(255,255,255,0.09); color: #EDF0F6; }
    .composer-input, .rec-title { color: #EDF0F6; }
    .brand-text p, .sub-head, .hint, .rec-meta, .empty, .foot-note, .list-head { color: #9BA5B8; }
    .pick-box { background: rgba(59,91,217,0.10); border-color: rgba(91,123,240,0.35); }
    .pick-title { color: #93AEFF; }
    .pick-sub { color: #9BA5B8; }
    .name-btn, .act { background: rgba(59,91,217,0.18); border-color: rgba(91,123,240,0.3); color: #A6BCFF; }
    .act.done, .state.ok, .status-pill { background: rgba(31,122,104,0.2); color: #67D4BA; border-color: rgba(103,212,186,0.25); }
    .status-pill.offline, .state.err { background: rgba(209,69,59,0.2); color: #F5928B; }
    .rec-icon { background: rgba(59,91,217,0.18); border-color: rgba(91,123,240,0.25); }
    .rec-icon.file { background: rgba(31,122,104,0.18); border-color: rgba(103,212,186,0.22); }
    .tag-edited { background: rgba(255,255,255,0.08); color: #9BA5B8; }
    .drop-mask { background: rgba(22,27,36,0.92); border-color: #5B7BF0; }
    .drop-inner { color: #A6BCFF; }
  }
  @media (prefers-reduced-motion: reduce) {
    li { -webkit-animation: none; animation: none; }
  }
</style>
</head>
<body>
<div class="shell">
  <!-- 左侧连接与设备胶囊 -->
  <aside class="capsule hub-capsule">
    <div class="hub-head">
      <div class="brand">
        <div class="brand-icon">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="M5 12l7-7 7 7"/></svg>
        </div>
        <div class="brand-text">
          <h1>局域网互传</h1>
          <p>同一 Wi-Fi 双向快传</p>
        </div>
      </div>
      <span id="conn-pill" class="status-pill"><i class="status-dot"></i><span id="conn-text">已连接</span></span>
    </div>

    <div class="sub-card">
      <div class="sub-head"><span class="l">这台设备的名字</span><span class="r" id="name-state"></span></div>
      <div class="name-row">
        <button id="save-name" class="name-btn" type="button">保存</button>
        <div class="name-input-wrap">
          <input id="device-name" class="name-input" type="text" maxlength="24" placeholder="例如：我的 iPhone、办公电脑" />
        </div>
      </div>
      <p class="hint">电脑端会按这个名字展示与筛选你的记录</p>
    </div>

    <label class="pick-box">
      <span class="pick-title">选择文件或图片发送到电脑</span>
      <span class="pick-sub">支持多选，选完自动上传（单文件上限 200 MB）</span>
      <input id="file-top" type="file" multiple />
    </label>

    <div class="foot-note">
      仅在同一局域网下可用<br />
      电脑端刷新口令或关闭互传后，此页面会失效
    </div>
  </aside>

  <!-- 右侧收发流与发送胶囊 -->
  <main class="capsule stream-capsule">
    <div class="stream-bar">
      <div class="seg">
        <button id="tab-send" class="on" type="button">发给电脑<span class="seg-cnt" id="sent-count">0</span></button>
        <button id="tab-recv" type="button">从电脑获取<span class="seg-cnt" id="recv-count">0</span><span class="dot off" id="recv-dot"></span></button>
      </div>
    </div>

    <div class="stream-body">
      <!-- 发给电脑记录 -->
      <div id="pane-send" class="pane">
        <div id="sent-empty" class="empty">
          还没有发出的内容
          <small>在下方输入文字发送，或点击添加文件 / 拖拽文件到此窗口</small>
        </div>
        <div id="sent-section" class="off">
          <div class="list-head"><span class="l">本次发送</span><span class="r">自动同步至电脑</span></div>
          <ul id="sent-list"></ul>
        </div>
      </div>

      <!-- 从电脑获取记录 -->
      <div id="pane-recv" class="pane off">
        <div class="list-head"><span class="l">电脑发来的内容</span><span class="r">每 2 秒自动同步</span></div>
        <ul id="recv-list"></ul>
        <div class="empty" id="recv-empty">
          电脑端还没有发送内容
          <small>在电脑端添加文件或文字后，会实时出现在这里</small>
        </div>
      </div>
    </div>

    <!-- 底部两层发送区 -->
    <div class="composer-wrap">
      <div class="composer-card">
        <textarea id="text" class="composer-input" placeholder="粘贴验证码、链接、Token 或一段文字发送到电脑…"></textarea>
        <div class="composer-bar">
          <label class="attach-btn">
            + 添加文件
            <input id="file-bar" type="file" multiple />
          </label>
          <button id="send-text" class="send-btn" type="button" disabled="disabled">发送到电脑</button>
        </div>
      </div>
    </div>
  </main>
</div>

<div class="drop-mask" id="drop-mask">
  <div class="drop-inner">
    <strong>松开即可发送到电脑</strong>
    <span>支持任意图片、文档或压缩包</span>
  </div>
</div>

<div class="toast" id="toast"></div>

<script>
(function () {
  var base = location.pathname.replace(/\\/+$/, '');
  var MAX = 200 * 1024 * 1024;
  var toastTimer = null;
  var sentCount = 0;
  var seenRecv = {};
  var recvReady = false;
  var failStreak = 0;

  var TEXT_ICON =
    '<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<rect x="9" y="8" width="22" height="24" rx="4" fill="#ffffff" stroke="#BAC7F2" stroke-width="1"/>' +
      '<rect x="13" y="13" width="9" height="2.4" rx="1.2" fill="#3B5BD9"/>' +
      '<rect x="13" y="18" width="14" height="2" rx="1" fill="#CBD5E1"/>' +
      '<rect x="13" y="22" width="11" height="2" rx="1" fill="#CBD5E1"/>' +
      '<rect x="13" y="26" width="7" height="2" rx="1" fill="#E2E8F0"/>' +
    '</svg>';

  var FILE_ICON =
    '<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg">' +
      '<path d="M8 13C8 11.34 9.34 10 11 10H17L19.5 13H29C30.66 13 32 14.34 32 16V27C32 28.66 30.66 30 29 30H11C9.34 30 8 28.66 8 27V13Z" fill="#1F7A68" opacity="0.82"/>' +
      '<rect x="10.5" y="16" width="19" height="11.5" rx="2.5" fill="#ffffff" opacity="0.94"/>' +
      '<rect x="14" y="20" width="12" height="2" rx="1" fill="#7CC9B8"/>' +
      '<rect x="14" y="23.5" width="8" height="2" rx="1" fill="#B5E3D8"/>' +
    '</svg>';

  function $(id) { return document.getElementById(id); }

  /* ---------- 设备名与设备信息 ---------- */
  var NAME_KEY = 'lan-device-name';
  var hints = { screen: '', lang: '', platform: '', platformVersion: '', model: '', touch: '' };
  var memoryName = '';

  function loadName() {
    if (memoryName) return memoryName;
    try { memoryName = window.localStorage.getItem(NAME_KEY) || ''; } catch (e) { memoryName = ''; }
    return memoryName;
  }

  function saveName(value) {
    memoryName = value;
    try { window.localStorage.setItem(NAME_KEY, value); return true; } catch (e) { return false; }
  }

  function collectHints() {
    try {
      hints.lang = navigator.language || '';
      hints.touch = String(navigator.maxTouchPoints || 0);
      hints.screen = (window.screen.width || 0) + 'x' + (window.screen.height || 0) + '@' + (window.devicePixelRatio || 1);
      hints.platform = navigator.platform || '';
    } catch (e) {}
    var data = navigator.userAgentData;
    if (!data) return;
    if (data.platform) hints.platform = data.platform;
    if (!data.getHighEntropyValues) return;
    try {
      data.getHighEntropyValues(['model', 'platformVersion']).then(function (values) {
        if (values.model) hints.model = values.model;
        if (values.platformVersion) hints.platformVersion = values.platformVersion;
      }, function () {});
    } catch (e) {}
  }

  function hintHeaders() {
    var out = {};
    var name = loadName();
    if (name) out['X-Lan-Device'] = encodeURIComponent(name);
    if (hints.screen) out['X-Lan-Screen'] = hints.screen;
    if (hints.lang) out['X-Lan-Lang'] = hints.lang;
    if (hints.platform) out['X-Lan-Platform'] = hints.platform;
    if (hints.platformVersion) out['X-Lan-Platform-Version'] = hints.platformVersion;
    if (hints.model) out['X-Lan-Model'] = hints.model;
    if (hints.touch) out['X-Lan-Touch'] = hints.touch;
    return out;
  }

  function show(node, visible) {
    if (!node) return;
    if (visible) { node.className = node.className.replace(/\\boff\\b/g, '').replace(/\\s+$/, ''); }
    else if (node.className.indexOf('off') < 0) { node.className += ' off'; }
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text !== undefined) node.appendChild(document.createTextNode(String(text)));
    return node;
  }

  function fmt(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(2) + ' MB';
  }

  function fmtTime(ts) {
    if (!ts) return '';
    var d = new Date(ts);
    var hh = d.getHours();
    var mm = d.getMinutes();
    return (hh < 10 ? '0' : '') + hh + ':' + (mm < 10 ? '0' : '') + mm;
  }

  function toast(text) {
    var node = $('toast');
    node.innerHTML = '';
    node.appendChild(document.createTextNode(text));
    node.className = 'toast show';
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { node.className = 'toast'; }, 1800);
  }

  function vibrate(pattern) {
    if (navigator.vibrate) navigator.vibrate(pattern);
  }

  function setOnline(online) {
    var pill = $('conn-pill');
    var label = $('conn-text');
    pill.className = online ? 'status-pill' : 'status-pill offline';
    label.innerHTML = '';
    label.appendChild(document.createTextNode(online ? '已连接' : '连接断开'));
  }

  function request(method, url, body, headers, onProgress, onDone) {
    var xhr;
    try { xhr = new XMLHttpRequest(); } catch (e) { onDone(false, 0, ''); return; }
    xhr.open(method, url, true);
    var all = hintHeaders();
    if (headers) {
      for (var key in headers) {
        if (headers.hasOwnProperty(key)) all[key] = headers[key];
      }
    }
    for (var head in all) {
      if (all.hasOwnProperty(head)) xhr.setRequestHeader(head, all[head]);
    }
    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = function (e) {
        if (e.lengthComputable) onProgress(e.loaded / e.total);
      };
    }
    xhr.onreadystatechange = function () {
      if (xhr.readyState !== 4) return;
      var ok = xhr.status >= 200 && xhr.status < 300;
      onDone(ok, xhr.status, xhr.responseText || '');
    };
    xhr.send(body);
  }

  function copyText(text, done) {
    function fallback() {
      var area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', 'readonly');
      area.style.position = 'absolute';
      area.style.top = '0';
      area.style.left = '-9999px';
      document.body.appendChild(area);
      var ok = false;
      if (/iPhone|iPad|iPod/i.test(navigator.userAgent)) {
        area.contentEditable = 'true';
        area.readOnly = true;
        var range = document.createRange();
        range.selectNodeContents(area);
        var sel = window.getSelection();
        sel.removeAllRanges();
        sel.addRange(range);
        area.setSelectionRange(0, text.length);
      } else {
        area.select();
      }
      try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
      document.body.removeChild(area);
      done(ok);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        navigator.clipboard.writeText(text).then(function () { done(true); }, fallback);
        return;
      } catch (e) {}
    }
    fallback();
  }

  /* ---------- 标签切换 ---------- */
  function setTab(sendSide) {
    $('tab-send').className = sendSide ? 'on' : '';
    $('tab-recv').className = sendSide ? '' : 'on';
    show($('pane-send'), sendSide);
    show($('pane-recv'), !sendSide);
    if (!sendSide) show($('recv-dot'), false);
  }
  $('tab-send').onclick = function () { setTab(true); };
  $('tab-recv').onclick = function () { setTab(false); };

  /* ---------- 发给电脑 ---------- */
  function addSent(kind, name, sub) {
    var li = el('li');
    var row = el('div', 'rec-row');
    var icon = el('div', kind === 'file' ? 'rec-icon file' : 'rec-icon');
    icon.innerHTML = kind === 'file' ? FILE_ICON : TEXT_ICON;
    var right = el('div', 'rec-right');
    var state = el('span', 'state busy', '发送中');
    right.appendChild(state);

    var main = el('div', 'rec-main');
    var titleNode = el('div', 'rec-title', name);
    var subNode = el('div', 'rec-meta', sub);
    var bar = el('div', 'bar');
    var fill = el('i');
    bar.appendChild(fill);
    main.appendChild(titleNode);
    main.appendChild(subNode);
    main.appendChild(bar);

    row.appendChild(icon);
    row.appendChild(right);
    row.appendChild(main);
    li.appendChild(row);

    var list = $('sent-list');
    list.insertBefore(li, list.firstChild);
    show($('sent-section'), true);
    show($('sent-empty'), false);
    setTab(true);
    sentCount += 1;
    $('sent-count').innerHTML = '';
    $('sent-count').appendChild(document.createTextNode(String(sentCount)));
    return { li: li, main: main, sub: subNode, bar: bar, fill: fill, state: state };
  }

  function setState(item, kind, text) {
    item.state.className = 'state ' + kind;
    item.state.innerHTML = '';
    item.state.appendChild(document.createTextNode(text));
  }

  function failSent(item, message, retry) {
    setState(item, 'err', '失败');
    item.sub.innerHTML = '';
    item.sub.appendChild(document.createTextNode(message));
    item.fill.style.width = '0';
    if (retry) {
      var btn = el('button', 'retry', '重新发送');
      btn.type = 'button';
      btn.onclick = function () {
        item.main.removeChild(btn);
        setState(item, 'busy', '发送中');
        item.sub.innerHTML = '';
        item.sub.appendChild(document.createTextNode('重新发送中…'));
        retry();
      };
      item.main.appendChild(btn);
    }
  }

  function sendFile(file, item) {
    request(
      'POST',
      base + '/upload',
      file,
      {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name || 'file')
      },
      function (ratio) { item.fill.style.width = Math.round(ratio * 100) + '%'; },
      function (ok, status) {
        if (ok) {
          item.fill.style.width = '100%';
          show(item.bar, false);
          item.sub.innerHTML = '';
          item.sub.appendChild(document.createTextNode('已到电脑 · ' + fmt(file.size) + ' · ' + fmtTime(new Date().getTime())));
          setState(item, 'ok', '已发送');
          vibrate(18);
        } else {
          failSent(item, status === 413 ? '文件超过 200 MB' : '网络断开，请确认同一 Wi-Fi', function () { sendFile(file, item); });
        }
      }
    );
  }

  function handleFileList(rawList) {
    var files = [];
    for (var i = 0; i < rawList.length; i += 1) files.push(rawList[i]);
    for (var j = 0; j < files.length; j += 1) {
      (function (file) {
        var item = addSent('file', file.name || '文件', fmt(file.size) + ' · 发送中');
        if (file.size > MAX) {
          failSent(item, '文件超过 200 MB', null);
          return;
        }
        sendFile(file, item);
      })(files[j]);
    }
  }

  function bindFileInput(id) {
    var input = $(id);
    if (!input) return;
    input.onchange = function () {
      var list = this.files || [];
      if (list.length) handleFileList(list);
      this.value = '';
    };
  }
  bindFileInput('file-top');
  bindFileInput('file-bar');

  function updateTextButton() {
    $('send-text').disabled = !$('text').value.replace(/^\\s+|\\s+$/g, '');
  }
  $('text').oninput = updateTextButton;
  $('text').onkeyup = updateTextButton;
  $('text').onkeydown = function (event) {
    event = event || window.event;
    if (event.keyCode === 13 && !event.shiftKey && !event.isComposing) {
      if (event.preventDefault) event.preventDefault();
      sendText();
    }
  };

  function sendText() {
    var value = $('text').value.replace(/^\\s+|\\s+$/g, '');
    if (!value) return;
    var btn = $('send-text');
    btn.disabled = true;
    var label = value.length > 36 ? value.slice(0, 36) + '…' : value;
    var item = addSent('text', label, value.length + ' 字 · 发送中');
    request(
      'POST',
      base + '/text',
      JSON.stringify({ text: value }),
      { 'Content-Type': 'application/json' },
      null,
      function (ok) {
        if (ok) {
          item.fill.style.width = '100%';
          show(item.bar, false);
          setState(item, 'ok', '已发送');
          item.sub.innerHTML = '';
          item.sub.appendChild(document.createTextNode('已到电脑 · ' + value.length + ' 字 · ' + fmtTime(new Date().getTime())));
          $('text').value = '';
          vibrate(18);
          toast('已发送到电脑');
        } else {
          failSent(item, '网络断开，请确认同一 Wi-Fi', function () { sendText(); });
        }
        updateTextButton();
      }
    );
  }
  $('send-text').onclick = sendText;

  /* ---------- 桌面浏览器拖拽上传 ---------- */
  (function () {
    var mask = $('drop-mask');
    var depth = 0;
    function hasFiles(e) {
      var dt = e && e.dataTransfer;
      if (!dt || !dt.types) return false;
      for (var i = 0; i < dt.types.length; i += 1) {
        if (dt.types[i] === 'Files') return true;
      }
      return false;
    }
    if (!window.addEventListener) return;
    window.addEventListener('dragenter', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
      depth += 1;
      mask.className = 'drop-mask on';
    }, false);
    window.addEventListener('dragover', function (e) {
      if (!hasFiles(e)) return;
      e.preventDefault();
    }, false);
    window.addEventListener('dragleave', function (e) {
      if (!hasFiles(e)) return;
      depth -= 1;
      if (depth <= 0) { depth = 0; mask.className = 'drop-mask'; }
    }, false);
    window.addEventListener('drop', function (e) {
      e.preventDefault();
      depth = 0;
      mask.className = 'drop-mask';
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) {
        handleFileList(e.dataTransfer.files);
      }
    }, false);
  })();

  /* ---------- 从电脑获取 ---------- */
  function renderRecv(list) {
    var ul = $('recv-list');
    ul.innerHTML = '';
    $('recv-count').innerHTML = '';
    $('recv-count').appendChild(document.createTextNode(String(list.length)));
    show($('recv-empty'), list.length === 0);
    for (var i = 0; i < list.length; i += 1) {
      (function (item) {
        var li = el('li');
        var row = el('div', 'rec-row');
        var icon = el('div', item.kind === 'file' ? 'rec-icon file' : 'rec-icon');
        icon.innerHTML = item.kind === 'file' ? FILE_ICON : TEXT_ICON;
        var right = el('div', 'rec-right');
        var main = el('div', 'rec-main');
        var timeStr = item.addedAt ? (' · ' + fmtTime(item.addedAt)) : '';

        if (item.kind === 'file') {
          main.appendChild(el('div', 'rec-title', item.name));
          main.appendChild(el('div', 'rec-meta', fmt(item.size) + timeStr));
          var link = el('a', 'act', '下载');
          link.href = base + '/download/' + item.id;
          link.setAttribute('download', item.name);
          right.appendChild(link);
          row.appendChild(icon);
          row.appendChild(right);
          row.appendChild(main);
          li.appendChild(row);
          ul.appendChild(li);
          return;
        }

        var preview = item.text.length > 34 ? item.text.slice(0, 34) + '…' : item.text;
        var title = el('div', 'rec-title', preview);
        var meta = el('div', 'rec-meta', item.text.length + ' 字' + timeStr);
        if (item.edited) {
          meta.appendChild(el('span', 'tag-edited', '已编辑'));
        }
        main.appendChild(title);
        main.appendChild(meta);

        var copy = el('button', 'act', '复制');
        copy.type = 'button';
        copy.onclick = function () {
          copyText(item.text, function (ok) {
            if (ok) {
              copy.innerHTML = '';
              copy.appendChild(document.createTextNode('已复制'));
              copy.className = 'act done';
              setTimeout(function () {
                copy.innerHTML = '';
                copy.appendChild(document.createTextNode('复制'));
                copy.className = 'act';
              }, 1300);
            } else {
              toast('复制失败，请长按文字手动复制');
            }
          });
        };
        right.appendChild(copy);
        row.appendChild(icon);
        row.appendChild(right);
        row.appendChild(main);
        li.appendChild(row);
        li.appendChild(el('div', 'txt-box', item.text));
        ul.appendChild(li);
      })(list[i]);
    }
  }

  function poll() {
    request('GET', base + '/state?_=' + new Date().getTime(), null, null, null, function (ok, status, text) {
      if (!ok) {
        failStreak += 1;
        if (failStreak >= 2) setOnline(false);
        return;
      }
      failStreak = 0;
      setOnline(true);
      var data;
      try { data = JSON.parse(text); } catch (e) { return; }
      var list = data.outbox || [];
      var fresh = false;
      for (var i = 0; i < list.length; i += 1) {
        if (!seenRecv[list[i].id]) {
          seenRecv[list[i].id] = true;
          if (recvReady) fresh = true;
        }
      }
      recvReady = true;
      renderRecv(list);
      if (fresh && $('pane-recv').className.indexOf('off') >= 0) {
        show($('recv-dot'), true);
        toast('电脑发来了新内容');
        vibrate([20, 40, 20]);
      }
    });
  }

  collectHints();
  poll();
  setInterval(poll, 2000);

  /* ---------- 设备名输入框 ---------- */
  (function () {
    var input = $('device-name');
    var state = $('name-state');
    function mark(text) {
      state.innerHTML = '';
      state.appendChild(document.createTextNode(text));
    }
    var saved = loadName();
    if (saved) { input.value = saved; mark('已记住'); }

    function save() {
      var value = input.value.replace(/^\\s+|\\s+$/g, '').slice(0, 24);
      input.value = value;
      var stored = saveName(value);
      if (!value) { mark('未设置'); return; }
      mark(stored ? '已记住' : '仅本次有效');
      toast('电脑端会显示「' + value + '」');
      poll();
    }

    $('save-name').onclick = save;
    input.onkeydown = function (event) {
      event = event || window.event;
      if (event.keyCode !== 13) return;
      if (event.preventDefault) event.preventDefault();
      if (event.isComposing) return;
      save();
    };
  })();
})();
</script>
</body>
</html>
`
