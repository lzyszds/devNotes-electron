#include <node_api.h>
#include <unistd.h>
#import <AppKit/AppKit.h>
#import <CoreGraphics/CoreGraphics.h>

/*
 * 把窗口设成 non-activating：交互（点击、hover、成为 key window）不会激活 app，
 * 唤出面板前那个应用的焦点得以保留。
 *
 * 关键：用 N-API（node_api.h）而不是 V8 API —— N-API 是稳定 ABI，用 Node headers
 * 编译出的 .node 在 Electron 里也能直接加载，不用 electron-rebuild。
 */

static NSWindow* WindowFromArgs(napi_env env, napi_callback_info info) {
  size_t argc = 1;
  napi_value args[1];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);

  void* data = nullptr;
  size_t len = 0;
  if (argc < 1 ||
      napi_get_buffer_info(env, args[0], &data, &len) != napi_ok ||
      !data ||
      len < sizeof(void*)) {
    napi_throw_type_error(env, nullptr, "expected window handle Buffer");
    return nil;
  }

  // getNativeWindowHandle 返回的 Buffer 内容是 NSView* 的地址值（8 字节）
  NSView* view = *reinterpret_cast<NSView* const*>(data);
  NSWindow* window = view ? [view window] : nil;
  if (!window) {
    napi_throw_type_error(env, nullptr, "no NSWindow for the given handle");
    return nil;
  }
  return window;
}

static napi_value MakeNonActivating(napi_env env, napi_callback_info info) {
  NSWindow* window = WindowFromArgs(env, info);
  if (!window) return nullptr;

  // 追加 nonactivating mask —— 注意是 |= 追加，绝不能 setStyleMask 整体覆盖，
  // 否则会丢掉窗口原有的边框/标题等样式。
  window.styleMask |= NSWindowStyleMaskNonactivatingPanel;

  // 事后改 mask，WindowServer 不会自动更新激活标签，必须手动同步。
  // _setPreventsActivation: 是 NSWindow 的私有 SPI（对应 kCGSPreventsActivationTagBit）。
  SEL sel = NSSelectorFromString(@"_setPreventsActivation:");
  if ([window respondsToSelector:sel]) {
    [window performSelector:sel withObject:@(YES)];
  }

  return nullptr;
}

/*
 * 关掉 macOS 原生窗口显示/隐藏动画（默认会有从中心放大弹出的过渡）：
 * 截图遮罩窗需要像素级无缝切入，设为 NSWindowAnimationBehaviorNone 后
 * orderFront / orderOut 均为零动画瞬时落屏。
 */
static napi_value DisableWindowAnimation(napi_env env, napi_callback_info info) {
  NSWindow* window = WindowFromArgs(env, info);
  if (!window) return nullptr;

  window.animationBehavior = NSWindowAnimationBehaviorNone;
  return nullptr;
}

/*
 * 阶段 1（预提交底图）：把常驻窗置到屏幕层但保持 alpha=0 且穿透鼠标、不抢 keyWindow。
 * 这样 Chromium 在 macOS 上会立即解除隐藏态的合成挂起，在完全不可见的状态下把新底图
 * 真正画进 IOSurface，同时前台应用保持 key 状态，阴影不会提前失焦。
 */
static napi_value PrepareNonActivatingPanel(napi_env env, napi_callback_info info) {
  NSWindow* window = WindowFromArgs(env, info);
  if (!window) return nullptr;

  window.alphaValue = 0.0;
  window.ignoresMouseEvents = YES;
  [window orderFrontRegardless];
  return nullptr;
}

/*
 * 阶段 2（瞬时显屏）：底图已提交到 IOSurface 后，同一帧内恢复不透明、接管鼠标并成为
 * keyWindow。由于不透明底图已完整盖住桌面，前台窗口辞去 key 时的阴影变化完全被遮住，
 * 不会再出现「阴影闪一下」。
 */
static napi_value ShowNonActivatingPanel(napi_env env, napi_callback_info info) {
  NSWindow* window = WindowFromArgs(env, info);
  if (!window) return nullptr;

  window.ignoresMouseEvents = NO;
  window.alphaValue = 1.0;
  [window orderFrontRegardless];
  [window makeKeyWindow];
  return nullptr;
}

/*
 * 枚举当前屏幕上可见的外部应用窗口（按 WindowServer 从前到后的 Z 序返回），
 * 供截图框选前自动吸附窗口外框。排除自身进程、桌面壁纸层及过小辅助窗口。
 */
static napi_value ListVisibleWindows(napi_env env, napi_callback_info info) {
  napi_value result;
  napi_create_array(env, &result);

  CFArrayRef windowList = CGWindowListCopyWindowInfo(
      kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements,
      kCGNullWindowID);
  if (!windowList) return result;

  CFIndex count = CFArrayGetCount(windowList);
  uint32_t outIndex = 0;

  for (CFIndex i = 0; i < count; i++) {
    CFDictionaryRef dict = (CFDictionaryRef)CFArrayGetValueAtIndex(windowList, i);
    if (!dict) continue;

    // 过滤隐藏或全透明窗口
    NSNumber* alphaNum = (__bridge NSNumber*)CFDictionaryGetValue(dict, kCGWindowAlpha);
    if (alphaNum && [alphaNum doubleValue] <= 0.01) continue;

    NSString* owner = (__bridge NSString*)CFDictionaryGetValue(dict, kCGWindowOwnerName);
    NSString* name = (__bridge NSString*)CFDictionaryGetValue(dict, kCGWindowName);

    // 保留常规应用窗口（layer 0）、浮动面板/通知弹窗（layer 3）以及 macOS 顶部菜单栏（layer 24，高度 <= 64）；
    // 跳过覆盖全屏的 Dock（layer 20）与其他系统覆盖层。
    NSNumber* layerNum = (__bridge NSNumber*)CFDictionaryGetValue(dict, kCGWindowLayer);
    int layer = layerNum ? [layerNum intValue] : 0;

    CFDictionaryRef boundsDict = (CFDictionaryRef)CFDictionaryGetValue(dict, kCGWindowBounds);
    CGRect rect = CGRectZero;
    if (!boundsDict || !CGRectMakeWithDictionaryRepresentation(boundsDict, &rect)) continue;
    if (rect.size.width < 24 || rect.size.height < 20) continue;

    BOOL isMenubar = (layer == 24 && owner && [owner isEqualToString:@"Window Server"] &&
                      name && [name isEqualToString:@"Menubar"] && rect.size.height <= 64);

    if (!isMenubar) {
      if (layer != 0 && layer != 3) continue;
      if (owner && ([owner isEqualToString:@"Window Server"] ||
                    [owner isEqualToString:@"Dock"] ||
                    [owner isEqualToString:@"程序坞"] ||
                    [owner isEqualToString:@"SystemUIServer"])) {
        continue;
      }
    }
    NSString* title = owner ?: @"";
    if (name && name.length > 0 && owner && owner.length > 0) {
      title = [NSString stringWithFormat:@"%@ · %@", owner, name];
    } else if (name && name.length > 0) {
      title = name;
    }

    napi_value obj;
    napi_create_object(env, &obj);

    napi_value vx, vy, vw, vh, vt;
    napi_create_double(env, rect.origin.x, &vx);
    napi_create_double(env, rect.origin.y, &vy);
    napi_create_double(env, rect.size.width, &vw);
    napi_create_double(env, rect.size.height, &vh);
    const char* utf8 = [title UTF8String] ?: "";
    napi_create_string_utf8(env, utf8, NAPI_AUTO_LENGTH, &vt);

    napi_set_named_property(env, obj, "x", vx);
    napi_set_named_property(env, obj, "y", vy);
    napi_set_named_property(env, obj, "width", vw);
    napi_set_named_property(env, obj, "height", vh);
    napi_set_named_property(env, obj, "title", vt);

    napi_set_element(env, result, outIndex++, obj);
  }

  CFRelease(windowList);
  return result;
}

/*
 * 在指定屏幕坐标发送平滑像素级滚轮事件，供长截图「自动滚动」模式驱动底层窗口向下滚动。
 * 使用 kCGScrollEventUnitPixel，负值 deltaY 表示向下滚动内容。
 */
static napi_value SendScrollWheel(napi_env env, napi_callback_info info) {
  size_t argc = 3;
  napi_value args[3];
  napi_get_cb_info(env, info, &argc, args, nullptr, nullptr);
  if (argc < 3) return nullptr;

  double x = 0;
  double y = 0;
  int32_t deltaY = -240;
  napi_get_value_double(env, args[0], &x);
  napi_get_value_double(env, args[1], &y);
  napi_get_value_int32(env, args[2], &deltaY);

  CGPoint loc = CGPointMake(x, y);
  CGEventRef moveEvent = CGEventCreateMouseEvent(NULL, kCGEventMouseMoved, loc, kCGMouseButtonLeft);
  if (moveEvent) {
    CGEventPost(kCGHIDEventTap, moveEvent);
    CFRelease(moveEvent);
  }
  CGEventRef scrollEvent = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitPixel, 1, deltaY);
  if (scrollEvent) {
    CGEventSetLocation(scrollEvent, loc);
    CGEventPost(kCGHIDEventTap, scrollEvent);
    CFRelease(scrollEvent);
  }
  return nullptr;
}

NAPI_MODULE_INIT() {
  napi_value fn;
  napi_create_function(env, "makeNonActivating", NAPI_AUTO_LENGTH,
                       MakeNonActivating, nullptr, &fn);
  napi_set_named_property(env, exports, "makeNonActivating", fn);

  napi_value disableAnimFn;
  napi_create_function(env, "disableWindowAnimation", NAPI_AUTO_LENGTH,
                       DisableWindowAnimation, nullptr, &disableAnimFn);
  napi_set_named_property(env, exports, "disableWindowAnimation", disableAnimFn);

  napi_value preparePanelFn;
  napi_create_function(env, "prepareNonActivatingPanel", NAPI_AUTO_LENGTH,
                       PrepareNonActivatingPanel, nullptr, &preparePanelFn);
  napi_set_named_property(env, exports, "prepareNonActivatingPanel", preparePanelFn);

  napi_value showPanelFn;
  napi_create_function(env, "showNonActivatingPanel", NAPI_AUTO_LENGTH,
                       ShowNonActivatingPanel, nullptr, &showPanelFn);
  napi_set_named_property(env, exports, "showNonActivatingPanel", showPanelFn);

  napi_value listWindowsFn;
  napi_create_function(env, "listVisibleWindows", NAPI_AUTO_LENGTH,
                       ListVisibleWindows, nullptr, &listWindowsFn);
  napi_set_named_property(env, exports, "listVisibleWindows", listWindowsFn);

  napi_value sendScrollFn;
  napi_create_function(env, "sendScrollWheel", NAPI_AUTO_LENGTH,
                       SendScrollWheel, nullptr, &sendScrollFn);
  napi_set_named_property(env, exports, "sendScrollWheel", sendScrollFn);
  return exports;
}
