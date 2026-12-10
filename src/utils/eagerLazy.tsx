import React, { lazy, type ComponentType } from 'react'

export interface EagerLazyComponent<P = any> extends React.FC<P> {
  /** 预加载模块；resolve 后再次渲染直接同步返回真实组件，不再触发 React.lazy / Suspense 挂起 */
  preload: () => Promise<void>
  /** 模块是否已经解析完成，可同步直出 */
  isLoaded: () => boolean
}

/**
 * 可同步直出的懒加载包装器。
 *
 * 为什么不用裸 React.lazy：
 * React.lazy 内部的 _status 在首次渲染前永远是 Uninitialized。即便外部提前
 * 调过 import() 让浏览器缓存了模块，首次渲染时 React.lazy 仍会 throw 一个
 * 已 resolve 的 Promise；而新挂载的 <Suspense> 边界不会被 startTransition
 * 拦住，React 会立刻提交一帧空白 fallback，再在微任务后硬切出真实内容。
 *
 * 用这个包装器后：只要在路由提交前 await Comp.preload()，resolved 引用就已就绪，
 * 渲染那一帧直接同步返回真实组件，0 Suspense 挂起、0 空白帧。
 * 若有极端路径绕过了 preload 直接渲染，仍自动回退到内部 React.lazy 由 Suspense 兜底。
 */
export function createEagerLazy<P = any>(
  loader: () => Promise<{ default: ComponentType<P> }>,
  displayName?: string,
): EagerLazyComponent<P> {
  let resolved: ComponentType<P> | null = null
  let pending: Promise<void> | null = null

  const loadOnce = () =>
    loader().then((mod) => {
      resolved = mod.default
      return mod
    })

  const LazyFallback = lazy(loadOnce as () => Promise<{ default: ComponentType<any> }>)

  const preload = (): Promise<void> => {
    if (resolved) return Promise.resolve()
    if (!pending) {
      pending = loadOnce()
        .then(() => undefined)
        .catch((err) => {
          // 失败后清掉 pending，允许下次重试，不把错误锁死
          pending = null
          throw err
        })
    }
    return pending
  }

  const EagerComponent: EagerLazyComponent<P> = ((props: P) => {
    if (resolved) {
      const Resolved = resolved as ComponentType<any>
      return <Resolved {...(props as any)} />
    }
    return <LazyFallback {...(props as any)} />
  }) as EagerLazyComponent<P>

  EagerComponent.displayName = displayName || 'EagerLazy'
  EagerComponent.preload = preload
  EagerComponent.isLoaded = () => resolved !== null

  return EagerComponent
}
