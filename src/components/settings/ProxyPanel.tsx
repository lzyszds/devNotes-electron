/*
 * 设置面板里的「网络代理」入口保留旧文件路径，导出新的代理工作台。
 *
 * 真正的实现在 src/components/proxy/ProxyWorkbench.tsx：DashboardLayout 与工具注册
 * 都按 network-proxy 路由 lazy import 这个文件，薄壳导出保证路由与引用零改动。
 */
export { default } from "../proxy/ProxyWorkbench";
