import type { StateStorage } from "zustand/middleware";
import { platform } from "../platform";

/**
 * zustand persist → 主进程 electron-store（经 Platform 端口）。
 *
 * 走 platform.store 后不再直接摸 window.electronAPI：
 * 桌面端转发到 electron-store，移动端落 Capacitor Preferences，
 * 纯 Web 退到进程内 Map（见 platform/web.ts），绝不回写 localStorage。
 *
 * zustand 传入的是 JSON 字符串；我们 parse 后把对象交给 store，
 * 读回时再 stringify，避免存储层里再套一层转义字符串。
 */
export const electronPersistStorage: StateStorage = {
  getItem: async (name) => {
    try {
      const value = await platform.store.get<string>(name);
      if (value == null) return null;
      return typeof value === "string" ? value : JSON.stringify(value);
    } catch {
      return null;
    }
  },
  setItem: async (name, value) => {
    try {
      let parsed: unknown = value;
      try {
        parsed = JSON.parse(value);
      } catch {
        /* 非 JSON 就原样存 */
      }
      await platform.store.set(name, parsed);
    } catch {
      /* 写失败不抛到 UI */
    }
  },
  removeItem: async (name) => {
    try {
      await platform.store.delete(name);
    } catch {
      /* ignore */
    }
  },
};
