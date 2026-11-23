import { platform } from '../platform'
/**
 * 同步口令派生出的本地加密密钥。
 *
 * 为什么单独一个文件：cloudflareSync 只关心「怎么用」，密钥怎么派生集中在这里，
 * 主进程侧的钥匙串存储（electron/syncSecrets）对应的是「存什么」，
 * 两边不各写一份盐，避免「同一口令解不开同一份数据」。
 */
const CRYPT_CONTEXT = 'devnotes-sync-crypt/v1:'

type SyncSecrets = { workerToken: string; encryptionPassword: string }

/**
 * 口令不落渲染层持久态：启动时从主进程（钥匙串 / 进程内存）取，
 * 之后每次保存配置只经 IPC 单向前送，不回读明文。
 */
export async function loadSyncSecrets(): Promise<SyncSecrets & { remembered: boolean; available: boolean }> {
  const api = platform.native
  if (!api?.syncSecretsLoad) return { workerToken: '', encryptionPassword: '', remembered: false, available: false }
  try {
    return await api.syncSecretsLoad()
  } catch {
    return { workerToken: '', encryptionPassword: '', remembered: false, available: false }
  }
}

export async function saveSyncSecrets(
  payload: Partial<SyncSecrets> & { remember?: boolean },
): Promise<{ remembered: boolean; available: boolean }> {
  const api = platform.native
  if (!api?.syncSecretsSave) throw new Error('当前环境不支持安全存储（缺少主进程桥）')
  return api.syncSecretsSave(payload)
}

export async function clearSyncSecrets(): Promise<void> {
  await platform.native.syncSecretsClear()
}

/** 口令 → AES-256-GCM 密钥（不可导出、只能加解密） */
export async function deriveSyncCryptKey(password: string): Promise<CryptoKey> {
  const material = await window.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(CRYPT_CONTEXT + password),
  )
  return window.crypto.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ])
}
