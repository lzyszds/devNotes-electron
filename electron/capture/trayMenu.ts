import type { Menu, Tray } from 'electron'

// macOS Events.h 虚拟键码，与快捷键录制使用的物理键一致。
const keys: Record<string, number> = {
  A: 0, S: 1, D: 2, F: 3, H: 4, G: 5, Z: 6, X: 7, C: 8, V: 9, B: 11, Q: 12, W: 13, E: 14, R: 15, Y: 16, T: 17,
  1: 18, 2: 19, 3: 20, 4: 21, 6: 22, 5: 23, '=': 24, 9: 25, 7: 26, '-': 27, 8: 28, 0: 29,
  ']': 30, O: 31, U: 32, '[': 33, I: 34, P: 35, RETURN: 36, L: 37, J: 38, "'": 39, K: 40, ';': 41,
  '\\': 42, ',': 43, '/': 44, N: 45, M: 46, '.': 47, TAB: 48, SPACE: 49, '`': 50, BACKSPACE: 51, ESCAPE: 53,
  NUMDEC: 65, NUMMULT: 67, NUMADD: 69, NUMDIV: 75, NUMSUB: 78, NUM0: 82, NUM1: 83, NUM2: 84, NUM3: 85,
  NUM4: 86, NUM5: 87, NUM6: 88, NUM7: 89, NUM8: 91, NUM9: 92, HOME: 115, PAGEUP: 116, DELETE: 117,
  END: 119, PAGEDOWN: 121, LEFT: 123, RIGHT: 124, DOWN: 125, UP: 126,
  F1: 122, F2: 120, F3: 99, F4: 118, F5: 96, F6: 97, F7: 98, F8: 100, F9: 101, F10: 109,
  F11: 103, F12: 111, F13: 105, F14: 107, F15: 113, F16: 106, F17: 64, F18: 79, F19: 80, F20: 90,
}
const flags: Record<string, number> = {
  SHIFT: 1 << 17, CONTROL: 1 << 18, CTRL: 1 << 18, ALT: 1 << 19, OPTION: 1 << 19,
  COMMAND: 1 << 20, CMD: 1 << 20, COMMANDORCONTROL: 1 << 20, CMDORCTRL: 1 << 20,
}

type Shortcut = { accelerator: string; action: () => void }

function parseShortcut({ accelerator, action }: Shortcut) {
  const parts = accelerator.toUpperCase().split('+')
  const key = keys[parts.pop()!]
  if (key === undefined || parts.some((part) => !flags[part])) return null
  const modifiers = parts.reduce((mask, part) => mask | flags[part], 0)
  return { key, modifiers, action }
}

export function createTrayMenuCapture(tray: Tray, isDown?: (key: number, modifiers: number) => boolean) {
  let tracking: { menu: Menu } | null = null
  let pending: Menu | null = null
  let opening = false
  let shortcuts: NonNullable<ReturnType<typeof parseShortcut>>[] = []
  let timer: ReturnType<typeof setInterval> | undefined

  function watchShortcuts() {
    clearInterval(timer)
    if (!tracking || !isDown || !shortcuts.length) return
    const pressed = () => shortcuts.find(({ key, modifiers }) => isDown(key, modifiers))
    let last = pressed()
    timer = setInterval(() => {
      const current = pressed()
      if (current && current !== last && !opening) current.action()
      last = current
    }, 25)
  }

  function setShortcuts(bindings: Shortcut[]) {
    shortcuts = bindings.map(parseShortcut).filter((binding) => binding !== null)
    watchShortcuts()
  }

  function install(menu: Menu) {
    if (tracking) {
      pending = menu
      return
    }
    menu.on('menu-will-show', () => {
      tracking = { menu }
      watchShortcuts()
    })
    menu.on('menu-will-close', () => {
      if (tracking?.menu !== menu) return
      tracking = null
      clearInterval(timer)
      if (pending && !tray.isDestroyed()) {
        const next = pending
        pending = null
        install(next)
      }
    })
    tray.setContextMenu(menu)
  }

  async function capture(open: () => Promise<void>) {
    if (opening) return
    const menu = tracking
    if (!menu) return open()
    opening = true
    try {
      // open 在底图抓取并交给遮罩后返回；提前关闭会让菜单从截图消失。
      await open()
    } finally {
      opening = false
      if (tracking === menu && !tray.isDestroyed()) tray.closeContextMenu()
    }
  }

  return { install, capture, setShortcuts }
}
