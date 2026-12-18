import type { BackupListView, BackupReason, RestoreAuditView } from '@novel-studio/core'
import { useEffect, useId, useState } from 'react'
import { AppShell } from '../components/AppShell'
import { Badge } from '../components/Badge'
import { Button } from '../components/Button'
import { Statusbar } from '../components/Statusbar'
import { Topbar } from '../components/Topbar'
import type { UiApi } from '../lib/api'
import { errorMessage } from '../lib/errors'
import { formatDateTime, formatFileSize } from '../lib/format'

export interface BackupPageProps {
  api: UiApi
  onBack: () => void
}

type BackupState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; view: BackupListView }

type ConfirmState = { backupId: string; action: 'restore' | 'delete' } | null

const REASON_LABELS: Record<BackupReason, string> = {
  manual: '手动备份',
  auto_open: '打开前自动备份',
  auto_close: '关闭时自动备份',
  daily: '每日备份',
  pre_migration: '迁移前备份',
  pre_restore: '恢复前备份'
}

const RETENTION_HINT = '请输入 1 到 50 之间的整数'
const DAILY_INTERVAL_INVALID_MESSAGE = '请输入 1 到 30 之间的整数'

/**
 * M9 backup and sharing page for the active project: create manual backups,
 * restore or delete existing snapshots with inline confirmation, tune the
 * retention limit, and export the whole project as a `.zip` archive.
 */
export function BackupPage({ api, onBack }: BackupPageProps) {
  const baseId = useId()
  const retentionInputId = `${baseId}-retention`
  const dailyIntervalInputId = `${baseId}-daily-interval`

  const [state, setState] = useState<BackupState>({ status: 'loading' })
  const [attempt, setAttempt] = useState(0)
  const [retentionInput, setRetentionInput] = useState('')
  const [confirm, setConfirm] = useState<ConfirmState>(null)

  const [backingUp, setBackingUp] = useState(false)
  const [backupSuccess, setBackupSuccess] = useState<string | null>(null)
  const [backupError, setBackupError] = useState<string | null>(null)

  const [retentionHint, setRetentionHint] = useState<string | null>(null)
  const [retentionSuccess, setRetentionSuccess] = useState<string | null>(null)
  const [retentionError, setRetentionError] = useState<string | null>(null)
  const [savingRetention, setSavingRetention] = useState(false)

  const [actionBusyId, setActionBusyId] = useState<string | null>(null)
  const [listActionSuccess, setListActionSuccess] = useState<string | null>(null)
  const [listActionError, setListActionError] = useState<string | null>(null)

  const [autoBackupInput, setAutoBackupInput] = useState(true)
  const [dailyIntervalInput, setDailyIntervalInput] = useState('1')
  const [autoSaving, setAutoSaving] = useState(false)
  const [autoSuccess, setAutoSuccess] = useState<string | null>(null)
  const [autoError, setAutoError] = useState<string | null>(null)

  const [restoreAudit, setRestoreAudit] = useState<RestoreAuditView[]>([])

  const [exporting, setExporting] = useState(false)
  const [exportSuccess, setExportSuccess] = useState<string | null>(null)
  const [exportError, setExportError] = useState<string | null>(null)
  const [pickerError, setPickerError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setState({ status: 'loading' })

    Promise.all([api.backups.list(), api.backups.getAutoBackup(), api.backups.listRestoreAudit()])
      .then(([view, autoBackup, audit]) => {
        if (!active) return
        setState({ status: 'ready', view })
        setRetentionInput(String(view.retention))
        setAutoBackupInput(autoBackup.autoBackup)
        setDailyIntervalInput(String(autoBackup.dailyIntervalDays))
        setAutoSuccess(null)
        setAutoError(null)
        setRestoreAudit(audit)
      })
      .catch((error: unknown) => {
        if (!active) return
        setState({ status: 'error', message: errorMessage(error) })
      })

    return () => {
      active = false
    }
  }, [api, attempt])

  const readyView = state.status === 'ready' ? state.view : null
  const anyBusy =
    backingUp || savingRetention || autoSaving || actionBusyId !== null || exporting

  async function handleCreateBackup() {
    if (backingUp || anyBusy) return
    setBackingUp(true)
    setBackupSuccess(null)
    setBackupError(null)
    setConfirm(null)
    try {
      const view = await api.backups.create()
      setState({ status: 'ready', view })
      setBackupSuccess('已创建备份')
    } catch (error) {
      setBackupError(errorMessage(error))
    } finally {
      setBackingUp(false)
    }
  }

  async function handleSaveRetention() {
    if (savingRetention || anyBusy) return
    setRetentionSuccess(null)
    setRetentionError(null)
    const trimmed = retentionInput.trim()
    if (!/^\d+$/.test(trimmed)) {
      setRetentionHint(RETENTION_HINT)
      return
    }
    const value = Number.parseInt(trimmed, 10)
    if (!Number.isInteger(value) || value < 1 || value > 50) {
      setRetentionHint(RETENTION_HINT)
      return
    }
    setRetentionHint(null)
    setSavingRetention(true)
    try {
      const view = await api.backups.setRetention({ retention: value })
      setState({ status: 'ready', view })
      setRetentionInput(String(view.retention))
      setRetentionSuccess('保留策略已保存')
    } catch (error) {
      setRetentionError(errorMessage(error))
    } finally {
      setSavingRetention(false)
    }
  }

  async function handleSaveAutoBackup() {
    if (autoSaving || anyBusy) return
    setAutoSuccess(null)
    setAutoError(null)
    const trimmed = dailyIntervalInput.trim()
    const days = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      setAutoError(DAILY_INTERVAL_INVALID_MESSAGE)
      return
    }
    setAutoSaving(true)
    try {
      const view = await api.backups.setAutoBackup({
        autoBackup: autoBackupInput,
        dailyIntervalDays: days
      })
      setAutoBackupInput(view.autoBackup)
      setDailyIntervalInput(String(view.dailyIntervalDays))
      setAutoSuccess('自动备份设置已保存')
    } catch (error) {
      setAutoError(errorMessage(error))
    } finally {
      setAutoSaving(false)
    }
  }

  function requestConfirm(backupId: string, action: 'restore' | 'delete') {
    if (actionBusyId !== null) return
    setListActionSuccess(null)
    setListActionError(null)
    setConfirm({ backupId, action })
  }

  async function handleRestore(backupId: string) {
    if (actionBusyId !== null) return
    setActionBusyId(backupId)
    setListActionSuccess(null)
    setListActionError(null)
    try {
      await api.backups.restore({ backupId })
      const [view, audit] = await Promise.all([
        api.backups.list(),
        api.backups.listRestoreAudit()
      ])
      setState({ status: 'ready', view })
      setRestoreAudit(audit)
      setListActionSuccess('已从备份恢复项目')
    } catch (error) {
      setListActionError(errorMessage(error))
    } finally {
      setConfirm(null)
      setActionBusyId(null)
    }
  }

  async function handleTogglePin(backup: { id: string; pinned: boolean }) {
    if (actionBusyId !== null) return
    setActionBusyId(backup.id)
    setListActionSuccess(null)
    setListActionError(null)
    try {
      const view = await api.backups.setPinned({ backupId: backup.id, pinned: !backup.pinned })
      setState({ status: 'ready', view })
      setListActionSuccess(backup.pinned ? '已取消锁定备份' : '已锁定备份')
    } catch (error) {
      setListActionError(errorMessage(error))
    } finally {
      setActionBusyId(null)
    }
  }

  async function handleDelete(backupId: string) {
    if (actionBusyId !== null) return
    setActionBusyId(backupId)
    setListActionSuccess(null)
    setListActionError(null)
    try {
      const view = await api.backups.delete({ backupId })
      setState({ status: 'ready', view })
      setListActionSuccess('已删除备份')
    } catch (error) {
      setListActionError(errorMessage(error))
    } finally {
      setConfirm(null)
      setActionBusyId(null)
    }
  }

  async function handleExportArchive() {
    if (exporting || anyBusy) return
    setExporting(true)
    setExportSuccess(null)
    setExportError(null)
    setPickerError(null)
    let destinationDir: string | null
    try {
      destinationDir = await api.app.pickPath({ kind: 'folder' })
    } catch (error) {
      setPickerError(errorMessage(error))
      setExporting(false)
      return
    }
    if (destinationDir === null) {
      setExporting(false)
      return
    }
    try {
      const result = await api.projects.exportArchive({ destinationDir })
      setExportSuccess(`已导出项目压缩包：${result.path}`)
    } catch (error) {
      setExportError(errorMessage(error))
    } finally {
      setExporting(false)
    }
  }

  return (
    <AppShell
      topbar={
        <Topbar
          subtitle="备份与分享"
          actions={
            <Button variant="ghost" onClick={onBack}>
              返回工作室
            </Button>
          }
        />
      }
      statusbar={<Statusbar>备份与分享 · 数据保存在本机</Statusbar>}
    >
      <div className="backup-page">
        <header className="import-head">
          <p className="eyebrow">备份</p>
          <h1 className="import-title">备份与分享</h1>
          <p className="import-subtitle">
            为当前项目创建本地备份、从历史备份恢复，或把整个项目打包成 .zip 项目压缩包分享给他人。
          </p>
        </header>

        {state.status === 'loading' ? (
          <section className="backup-loading" aria-busy="true" data-testid="backup-loading">
            <p className="import-busy" role="status">
              正在载入备份…
            </p>
          </section>
        ) : null}

        {state.status === 'error' ? (
          <div className="alert alert-danger" role="alert">
            <div className="alert-body">
              <strong>备份载入失败</strong>
              <p>{state.message}</p>
            </div>
            <Button onClick={() => setAttempt((value) => value + 1)}>重试</Button>
          </div>
        ) : null}

        {readyView !== null ? (
          <>
            <section className="import-card" aria-label="备份操作">
              <div className="backup-section-head">
                <h2 className="import-section-title">备份与恢复</h2>
                <p className="import-hint-text">
                  打开、关闭、每日首次打开、迁移前和恢复前会自动创建备份；每次创建备份后按保留数量清理更早的
                  未锁定备份，锁定的备份不会被自动清理。
                </p>
              </div>

              <div className="import-actions">
                <Button
                  variant="primary"
                  onClick={() => {
                    void handleCreateBackup()
                  }}
                  disabled={backingUp || anyBusy}
                >
                  立即备份
                </Button>
                {backingUp ? (
                  <p className="import-busy" role="status">
                    正在创建备份…
                  </p>
                ) : null}
                {backupSuccess !== null ? (
                  <p className="backup-success" role="status">
                    {backupSuccess}
                  </p>
                ) : null}
              </div>
              {backupError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>备份失败</strong>
                    <p>{backupError}</p>
                  </div>
                </div>
              ) : null}

              <div className="import-field">
                <label className="import-label" htmlFor={retentionInputId}>
                  保留备份数量
                </label>
                <div className="import-path-row">
                  <input
                    id={retentionInputId}
                    className="import-input backup-retention-input"
                    inputMode="numeric"
                    value={retentionInput}
                    aria-invalid={retentionHint !== null}
                    onChange={(event) => {
                      setRetentionInput(event.target.value)
                      setRetentionHint(null)
                      setRetentionSuccess(null)
                      setRetentionError(null)
                    }}
                  />
                  <Button
                    onClick={() => {
                      void handleSaveRetention()
                    }}
                    disabled={savingRetention || anyBusy}
                  >
                    保存保留策略
                  </Button>
                  {savingRetention ? (
                    <p className="import-busy" role="status">
                      正在保存保留策略…
                    </p>
                  ) : null}
                </div>
                <p className="import-hint-text">
                  保留最近的 N 份未锁定备份（1–50），更早的未锁定备份会在下一次创建备份后自动清理；锁定的备份
                  不受保留策略影响。
                </p>
                {retentionHint !== null ? (
                  <p className="import-hint-error" role="alert">
                    {retentionHint}
                  </p>
                ) : null}
                {retentionSuccess !== null ? (
                  <p className="backup-success" role="status">
                    {retentionSuccess}
                  </p>
                ) : null}
                {retentionError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>保存失败</strong>
                      <p>{retentionError}</p>
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="import-field">
                <label className="backup-checkbox">
                  <input
                    type="checkbox"
                    checked={autoBackupInput}
                    disabled={anyBusy}
                    onChange={(event) => {
                      setAutoBackupInput(event.target.checked)
                      setAutoSuccess(null)
                      setAutoError(null)
                    }}
                  />
                  <span>启用自动备份</span>
                </label>
                <p className="import-hint-text">
                  开启后，打开项目与关闭项目时会自动创建备份，并每隔 K 天（UTC）首次打开时创建一份每日备份；K 为 1 表示每天一份。手动备份、迁移前备份与恢复前备份不受影响。
                </p>
                <div className="import-field">
                  <label className="import-label" htmlFor={dailyIntervalInputId}>
                    每日备份间隔（天）
                  </label>
                  <input
                    id={dailyIntervalInputId}
                    className="import-input backup-retention-input"
                    inputMode="numeric"
                    value={dailyIntervalInput}
                    disabled={anyBusy}
                    onChange={(event) => {
                      setDailyIntervalInput(event.target.value)
                      setAutoSuccess(null)
                      setAutoError(null)
                    }}
                  />
                  <p className="import-hint-text">请输入 1 到 30 之间的整数（默认 1）。</p>
                </div>
                <div className="import-actions">
                  <Button
                    onClick={() => {
                      void handleSaveAutoBackup()
                    }}
                    disabled={autoSaving || anyBusy}
                  >
                    {autoSaving ? '保存中…' : '保存自动备份设置'}
                  </Button>
                  {autoSuccess !== null ? (
                    <p className="backup-success" role="status">
                      {autoSuccess}
                    </p>
                  ) : null}
                </div>
                {autoError !== null ? (
                  <div className="alert alert-danger" role="alert">
                    <div className="alert-body">
                      <strong>保存失败</strong>
                      <p>{autoError}</p>
                    </div>
                  </div>
                ) : null}
              </div>
            </section>

            <section className="import-card" aria-label="备份记录">
              <div className="backup-section-head">
                <h2 className="import-section-title">备份记录</h2>
                <p className="import-hint-text">
                  保留最近 {readyView.retention} 份未锁定备份；锁定的备份不计入保留数量且不会被自动清理；恢复会
                  覆盖当前项目数据库（恢复前会自动创建备份）。
                </p>
              </div>

              {listActionError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>操作失败</strong>
                    <p>{listActionError}</p>
                  </div>
                </div>
              ) : null}
              {listActionSuccess !== null ? (
                <p className="backup-success" role="status">
                  {listActionSuccess}
                </p>
              ) : null}

              {readyView.backups.length === 0 ? (
                <p className="import-hint-text">还没有备份。</p>
              ) : (
                <ul className="backup-list" aria-label="备份列表">
                  {readyView.backups.map((backup) => {
                    const confirming =
                      confirm?.backupId === backup.id ? confirm.action : null
                    const rowBusy = actionBusyId === backup.id
                    const rowLocked = actionBusyId !== null
                    return (
                      <li className="backup-item" key={backup.id}>
                        <div className="backup-item-head">
                          <strong className="backup-item-reason">
                            {REASON_LABELS[backup.reason]}
                          </strong>
                          {backup.pinned ? <Badge tone="ok">已锁定</Badge> : null}
                          {!backup.exists ? <Badge tone="warn">文件缺失</Badge> : null}
                        </div>
                        <p className="backup-item-meta">
                          <span>{formatDateTime(backup.createdAt)}</span>
                          <span>{formatFileSize(backup.sizeBytes)}</span>
                          <span className="backup-item-file">{backup.fileName}</span>
                        </p>

                        {confirming === 'restore' ? (
                          <div className="backup-confirm">
                            <span>确认恢复到此备份？当前项目数据会被覆盖，恢复前会自动创建一份备份。</span>
                            <div className="backup-actions">
                              <Button
                                size="sm"
                                disabled={rowBusy}
                                onClick={() => {
                                  void handleRestore(backup.id)
                                }}
                              >
                                确认恢复
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={rowBusy}
                                onClick={() => setConfirm(null)}
                              >
                                取消
                              </Button>
                              {rowBusy ? (
                                <span className="import-busy" role="status">
                                  正在从备份恢复…
                                </span>
                              ) : null}
                            </div>
                          </div>
                        ) : confirming === 'delete' ? (
                          <div className="backup-confirm">
                            <span>确认删除这份备份？</span>
                            <div className="backup-actions">
                              <Button
                                size="sm"
                                disabled={rowBusy}
                                onClick={() => {
                                  void handleDelete(backup.id)
                                }}
                              >
                                确认删除
                              </Button>
                              <Button
                                size="sm"
                                variant="ghost"
                                disabled={rowBusy}
                                onClick={() => setConfirm(null)}
                              >
                                取消
                              </Button>
                            </div>
                          </div>
                        ) : (
                          <div className="backup-actions">
                            <Button
                              size="sm"
                              disabled={!backup.exists || rowLocked}
                              onClick={() => requestConfirm(backup.id, 'restore')}
                            >
                              恢复
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={rowLocked || (!backup.exists && !backup.pinned)}
                              aria-pressed={backup.pinned}
                              onClick={() => {
                                void handleTogglePin(backup)
                              }}
                            >
                              {backup.pinned ? '解锁' : '锁定'}
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={rowLocked}
                              onClick={() => requestConfirm(backup.id, 'delete')}
                            >
                              删除
                            </Button>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section className="import-card" aria-label="恢复记录">
              <div className="backup-section-head">
                <h2 className="import-section-title">恢复记录</h2>
                <p className="import-hint-text">
                  最近 20 次成功从备份恢复的记录；删除备份不会影响这里的历史。
                </p>
              </div>
              {restoreAudit.length === 0 ? (
                <p className="import-hint-text">还没有恢复记录。</p>
              ) : (
                <ul className="backup-list" aria-label="恢复记录列表">
                  {restoreAudit.map((entry) => (
                    <li className="backup-item" key={entry.id}>
                      <div className="backup-item-head">
                        <strong className="backup-item-reason">
                          {`从${REASON_LABELS[entry.backupReason]}恢复`}
                        </strong>
                        <Badge tone={entry.preRestoreBackupId !== null ? 'ok' : 'neutral'}>
                          {entry.preRestoreBackupId !== null
                            ? '已创建恢复前快照'
                            : '未记录恢复前快照'}
                        </Badge>
                      </div>
                      <p className="backup-item-meta">
                        <span>{`恢复于 ${formatDateTime(entry.restoredAt)}`}</span>
                        <span className="backup-item-file">{entry.backupFileName}</span>
                      </p>
                    </li>
                  ))}
                </ul>
              )}
            </section>

            <section className="import-card" aria-label="项目压缩包">
              <div className="backup-section-head">
                <h2 className="import-section-title">项目压缩包</h2>
                <p className="import-hint-text">
                  把当前项目（project.json、project.db 与 assets
                  等文件）打包为 .zip 项目压缩包，可用于分享或备份；不包含锁文件、历史备份与导出快照。
                </p>
              </div>
              <div className="import-actions">
                <Button
                  onClick={() => {
                    void handleExportArchive()
                  }}
                  disabled={exporting || anyBusy}
                >
                  导出项目压缩包
                </Button>
                {exporting ? (
                  <p className="import-busy" role="status">
                    正在导出项目压缩包…
                  </p>
                ) : null}
                {exportSuccess !== null ? (
                  <p className="backup-success" role="status">
                    {exportSuccess}
                  </p>
                ) : null}
              </div>
              {pickerError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>无法选择导出目录</strong>
                    <p>{pickerError}</p>
                  </div>
                </div>
              ) : null}
              {exportError !== null ? (
                <div className="alert alert-danger" role="alert">
                  <div className="alert-body">
                    <strong>导出失败</strong>
                    <p>{exportError}</p>
                  </div>
                </div>
              ) : null}
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  )
}
