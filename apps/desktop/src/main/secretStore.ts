import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app, safeStorage } from 'electron'
import { AppError } from '@novel-studio/core'
import type { SecretStore } from '@novel-studio/server'

const SECRETS_FILE_NAME = 'ai-secrets.json'
const SECRETS_FILE_VERSION = 1

interface SecretsFile {
  version: number
  /** Map of secret key (`ai:<providerId>`) to base64 `safeStorage` ciphertext. */
  secrets: Record<string, string>
}

function isStringRecord(value: unknown): value is Record<string, string> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false
  }
  return Object.values(value).every((entry) => typeof entry === 'string')
}

/**
 * Electron main-process `SecretStore` backed by OS-level `safeStorage`.
 *
 * Plaintext keys are never written to disk: `safeStorage.encryptString` output
 * is base64-encoded into `userData/ai-secrets.json`, written with an atomic
 * temp-file + rename. Storing or decrypting a key requires OS encryption and
 * throws `SECURE_STORAGE_UNAVAILABLE` without it; `delete` stays available so
 * an unreadable key can always be cleared. A corrupt/unparseable secrets file
 * is moved aside as `<file>.corrupt-<timestamp>` and treated as empty, so a
 * later save can overwrite it instead of locking the user out of settings.
 */
export class EncryptedFileSecretStore implements SecretStore {
  private readonly filePath: string

  constructor(filePath: string = join(app.getPath('userData'), SECRETS_FILE_NAME)) {
    this.filePath = filePath
  }

  async get(key: string): Promise<string | null> {
    const encoded = this.read().secrets[key]
    if (encoded === undefined) {
      return null
    }
    this.assertEncryptionAvailable()
    try {
      return safeStorage.decryptString(Buffer.from(encoded, 'base64'))
    } catch {
      throw new AppError('INTERNAL', '无法解密已保存的 API Key，请重新输入')
    }
  }

  async set(key: string, value: string): Promise<void> {
    this.assertEncryptionAvailable()
    const ciphertext = safeStorage.encryptString(value).toString('base64')
    const data = this.read()
    data.secrets[key] = ciphertext
    this.write(data)
  }

  async delete(key: string): Promise<void> {
    const data = this.read()
    if (data.secrets[key] === undefined) {
      return
    }
    // Deleting needs no encryption: it must work even when the stored value
    // can no longer be decrypted or OS encryption is unavailable.
    delete data.secrets[key]
    this.write(data)
  }

  private assertEncryptionAvailable(): void {
    if (!safeStorage.isEncryptionAvailable()) {
      throw new AppError('SECURE_STORAGE_UNAVAILABLE', '系统安全存储不可用，无法安全保存 API Key')
    }
  }

  private read(): SecretsFile {
    if (!existsSync(this.filePath)) {
      return { version: SECRETS_FILE_VERSION, secrets: {} }
    }

    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
    } catch {
      // Self-heal a corrupt file: move it aside (best effort) and treat the
      // store as empty so the next save can write a fresh file.
      try {
        renameSync(this.filePath, `${this.filePath}.corrupt-${Date.now()}`)
      } catch {
        // The caller can still continue with an empty in-memory store.
      }
      return { version: SECRETS_FILE_VERSION, secrets: {} }
    }

    if (typeof parsed !== 'object' || parsed === null) {
      return { version: SECRETS_FILE_VERSION, secrets: {} }
    }

    const secrets = (parsed as { secrets?: unknown }).secrets
    return {
      version: SECRETS_FILE_VERSION,
      secrets: isStringRecord(secrets) ? secrets : {}
    }
  }

  private write(data: SecretsFile): void {
    mkdirSync(dirname(this.filePath), { recursive: true })
    const tempPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`
    try {
      writeFileSync(tempPath, JSON.stringify(data), { encoding: 'utf8', mode: 0o600 })
      renameSync(tempPath, this.filePath)
    } catch (error) {
      try {
        rmSync(tempPath, { force: true })
      } catch {
        // Keep the original write failure.
      }
      throw new AppError(
        'INTERNAL',
        `无法写入 API Key 存储文件：${error instanceof Error ? error.message : String(error)}`
      )
    }
  }
}
