/**
 * Electron 适配器 —— 全项目唯一允许出现 `window.electronAPI` 的地方。
 *
 * 上层业务一律通过 ./index 导出的 `platform` 调用，本文件负责把
 * `window.electronAPI` 的可选方法收成确定的契约：存在就转发，缺失就抛
 * NotSupportedError，不让 undefined 泄漏到业务层。
 */
import type { NativeBridge, Platform } from './types'
import { NotSupportedError } from './types'

function getApi() {
  const api = window.electronAPI
  if (!api) throw new NotSupportedError('electron bridge')
  return api
}

export const electronPlatform: Platform = {
  kind: 'electron',

  store: {
    get: (key) => getApi().storeGet(key),
    set: (key, value) => getApi().storeSet(key, value),
    delete: (key) => getApi().storeDelete(key),
    flushSync: (key, value) => Boolean(getApi().storeSetSync?.(key, value)),
  },

  window: {
    minimize: () => void getApi().minimizeWindow(),
    maximize: () => void getApi().maximizeWindow(),
    close: () => void getApi().closeWindow(),
  },

  clipboard: {
    read: () => getApi().clipboardRead!(),
    write: (text) => getApi().clipboardWrite!(text),
  },

  app: {
    getVersion: () => getApi().getAppVersion(),
  },

  notifications: {
    show: (title, body, options) => getApi().showNotification(title, body, options),
  },

  translate: {
    fetch: (req) => getApi().translateFetch!(req),
  },

  proxy: {
    get: () => getApi().getProxyConfig!(),
    set: (cfg) => getApi().setProxyConfig!(cfg),
    test: () => getApi().testProxy!(),
  },

  systemProxy: {
    get: () => getApi().getSystemProxy!(),
    set: (cfg) => getApi().setSystemProxy!(cfg),
  },

  proxyClient: {
    getState: () => getApi().proxyClientState!(),
    addNodes: (links) => getApi().proxyClientAddNodes!(links),
    importSubscription: (url) => getApi().proxyClientImportSubscription!(url),
    removeNode: (id) => getApi().proxyClientRemoveNode!(id),
    selectNode: (id) => getApi().proxyClientSelectNode!(id),
    start: () => getApi().proxyClientStart!(),
    stop: () => getApi().proxyClientStop!(),
    testLatency: (id) => getApi().proxyClientTestLatency!(id),
    setLocalPort: (port) => getApi().proxyClientSetPort!(port),
    setRouteMode: (mode) => getApi().proxyClientSetMode!(mode),
  },

  notes: {
    open: () => getApi().notesOpenFile!(),
    save: (opts) => getApi().notesSaveFile!(opts),
    onFlushRequest: (cb) => getApi().onNotesFlushRequest!(cb),
    onKeepAliveReleaseRequest: (cb) => getApi().onKeepAliveReleaseRequest!(cb),
  },

  shell: {
    openExternal: (url) => getApi().openExternal!(url),
  },

  openTool: (toolId) => getApi().openTool(toolId),

  onOpenFileRequest: (cb) => getApi().onOpenFileRequest!(cb),

  notifyRendererReady: () => getApi().notifyRendererReady!(),

  get native() {
    return getApi() as NativeBridge
  },
}
