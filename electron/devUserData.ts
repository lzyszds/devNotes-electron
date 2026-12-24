import { app } from 'electron'
import path from 'path'

/*
 * 开发实例独占一个 userData 目录，必须是 main.ts 里最先被 import 的模块。
 *
 * 为什么：package.json 的 name 是 devnotes，打包版 productName 是 devNotes，两者只差大小写，
 * macOS 默认的大小写不敏感文件系统上解析到同一个目录。开发实例于是和正式版共用 config.json、
 * proxy-core（sing-box 二进制 / active-config）以及「系统 DNS 备份」「系统代理备份」。
 * 后果：启动开发版时，它把正式版留在配置里的 DNS 备份当成「上次残留」去还原，
 * 退出时又把「指向本机 7890 的系统代理」当成自己的关掉，正式版的代理就这样被带挂。
 * 现在开发实例改用 devNotes-dev，彼此的状态完全隔离。
 */
if (!app.isPackaged) {
  app.setPath('userData', path.join(app.getPath('appData'), 'devNotes-dev'))
}
