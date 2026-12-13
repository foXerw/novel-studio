/**
 * Storage boundary for sensitive values (AI provider API keys).
 *
 * Implementations live in the main process only: the Electron implementation
 * encrypts with `safeStorage`, and tests use `MemorySecretStore`. Values are
 * addressed by an opaque key such as `ai:<providerId>`.
 */
export interface SecretStore {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  delete(key: string): Promise<void>
}
