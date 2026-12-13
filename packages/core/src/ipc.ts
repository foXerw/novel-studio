/**
 * IPC contract shared by the main process, preload bridge, and renderer.
 *
 * Task 2 ships only the first channel. Later tasks extend `IpcChannels` and
 * `IpcContract` additively; the channel-name test (unique + namespaced) stays
 * valid as entries are appended.
 */

export type IpcResult<T> =
  { ok: true; data: T } | { ok: false; error: { code: string; message: string } }

/** Request/response shape for a single IPC channel. */
export interface IpcMethod<Input = unknown, Output = unknown> {
  input: Input
  output: Output
}

export const IpcChannels = {
  appGetVersion: 'app:getVersion'
} as const

export type IpcContract = {
  [IpcChannels.appGetVersion]: IpcMethod<void, string>
}

export type IpcChannel = keyof IpcContract
export type IpcInput<K extends IpcChannel> = IpcContract[K]['input']
export type IpcOutput<K extends IpcChannel> = IpcContract[K]['output']
