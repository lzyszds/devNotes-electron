import { create } from 'zustand'
import { platform } from '../platform'
import type { GitCachedRepository, GitWorkspacePrefs } from '../types/git'

const STORE_KEY = 'devnotes-git-workspace-v1'
const MAX_REPOSITORIES = 12

interface GitWorkspaceState extends GitWorkspacePrefs {
  hydrated: boolean
  load: () => Promise<void>
  remember: (repo: GitCachedRepository) => Promise<void>
  setActive: (path: string) => Promise<void>
  remove: (path: string) => Promise<void>
}

function normalizePrefs(value: unknown): GitWorkspacePrefs {
  if (!value || typeof value !== 'object') return { repositories: [] }
  const raw = value as Partial<GitWorkspacePrefs>
  const repositories = Array.isArray(raw.repositories)
    ? raw.repositories.filter((item): item is GitCachedRepository => Boolean(item && typeof item.path === 'string' && typeof item.name === 'string'))
      .sort((a, b) => b.lastOpenedAt - a.lastOpenedAt)
      .slice(0, MAX_REPOSITORIES)
    : []
  return { repositories, activePath: typeof raw.activePath === 'string' ? raw.activePath : undefined }
}

async function persist(state: Pick<GitWorkspaceState, 'repositories' | 'activePath'>) {
  await platform.store.set(STORE_KEY, { repositories: state.repositories, activePath: state.activePath })
}

export const useGitWorkspaceStore = create<GitWorkspaceState>((set, get) => ({
  repositories: [],
  activePath: undefined,
  hydrated: false,
  load: async () => {
    if (get().hydrated) return
    const prefs = normalizePrefs(await platform.store.get<GitWorkspacePrefs>(STORE_KEY))
    set({ ...prefs, hydrated: true })
  },
  remember: async (repo) => {
    const repositories = [repo, ...get().repositories.filter((item) => item.path !== repo.path)].slice(0, MAX_REPOSITORIES)
    const next = { repositories, activePath: repo.path }
    set(next)
    await persist(next)
  },
  setActive: async (path) => {
    set({ activePath: path })
    await persist({ repositories: get().repositories, activePath: path })
  },
  remove: async (path) => {
    const repositories = get().repositories.filter((item) => item.path !== path)
    const activePath = get().activePath === path ? repositories[0]?.path : get().activePath
    const next = { repositories, activePath }
    set(next)
    await persist(next)
  },
}))
