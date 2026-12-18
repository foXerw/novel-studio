import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import {
  makeBackupListView,
  makeBackupView,
  makeProject,
  makeProjectArchiveView,
  mockApi,
  type MockApiOverrides
} from '../test/mockApi'
import { BackupPage } from './BackupPage'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const createdAt = new Date(2026, 0, 2, 9, 5, 30).toISOString()

function sampleBackup(overrides: Parameters<typeof makeBackupView>[0] = {}) {
  return makeBackupView({ createdAt, sizeBytes: 1536, ...overrides })
}

function renderBackup(overrides: MockApiOverrides = {}) {
  const onBack = vi.fn()
  const api = mockApi(overrides)
  render(<BackupPage api={api} onBack={onBack} />)
  return { onBack, api }
}

describe('BackupPage', () => {
  it('shows a loading state, then renders retention, backup list, archive section, and back action', async () => {
    const pending = deferred<ReturnType<typeof makeBackupListView>>()
    const list = vi.fn<UiApi['backups']['list']>(() => pending.promise)
    const { onBack } = renderBackup({ backups: { list } })

    expect(screen.getByRole('heading', { level: 1, name: '备份与分享' })).toBeInTheDocument()
    expect(screen.getByText('正在载入备份…')).toBeInTheDocument()

    pending.resolve(makeBackupListView({ backups: [sampleBackup()], retention: 5 }))

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    expect(screen.getByText('2026-01-02 09:05')).toBeInTheDocument()
    expect(screen.getByText('1.5 KB')).toBeInTheDocument()
    expect(screen.getByText('manual-2026-01-02.db')).toBeInTheDocument()
    expect(screen.getByLabelText('保留备份数量')).toHaveValue('5')
    expect(screen.getByRole('button', { name: '立即备份' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '保存保留策略' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '导出项目压缩包' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '恢复' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '删除' })).toBeEnabled()
    expect(screen.queryByText('还没有备份。')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('shows an empty list state when there are no backups', async () => {
    renderBackup({
      backups: { list: async () => makeBackupListView({ backups: [], retention: 5 }) }
    })
    expect(await screen.findByText('还没有备份。')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: '恢复' })).not.toBeInTheDocument()
  })

  it('shows a load error and reloads on retry', async () => {
    const list = vi
      .fn<UiApi['backups']['list']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '磁盘读取失败'))
      .mockResolvedValueOnce(makeBackupListView({ backups: [sampleBackup()], retention: 5 }))
    renderBackup({ backups: { list } })

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('备份载入失败')
    expect(alert).toHaveTextContent('磁盘读取失败')

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
  })

  it('creates a manual backup from the returned list view and shows busy and success states', async () => {
    const updated = makeBackupListView({
      backups: [sampleBackup({ id: 'backup-2', reason: 'manual', fileName: 'manual-new.db' }), sampleBackup()],
      retention: 5
    })
    const pending = deferred<ReturnType<typeof makeBackupListView>>()
    const create = vi.fn<UiApi['backups']['create']>(() => pending.promise)
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        create
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    const createButton = screen.getByRole('button', { name: '立即备份' })
    fireEvent.click(createButton)

    expect(createButton).toBeDisabled()
    expect(screen.getByText('正在创建备份…')).toBeInTheDocument()
    expect(create).toHaveBeenCalledTimes(1)

    pending.resolve(updated)
    expect(await screen.findByText('已创建备份')).toBeInTheDocument()
    expect(screen.getAllByText('手动备份')).toHaveLength(2)
    expect(createButton).toBeEnabled()
  })

  it('shows a create backup error and keeps the page usable', async () => {
    const create = vi
      .fn<UiApi['backups']['create']>()
      .mockRejectedValue(new UiError('INTERNAL', '备份项目数据库失败：磁盘已满'))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        create
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '立即备份' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('备份失败')
    expect(alert).toHaveTextContent('磁盘已满')
    expect(screen.getByRole('button', { name: '立即备份' })).toBeEnabled()
  })

  it('validates retention locally and saves a valid retention value', async () => {
    const pending = deferred<ReturnType<typeof makeBackupListView>>()
    const setRetention = vi.fn<UiApi['backups']['setRetention']>(() => pending.promise)
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        setRetention
      }
    })

    const input = await screen.findByLabelText('保留备份数量')
    const saveButton = screen.getByRole('button', { name: '保存保留策略' })

    for (const invalid of ['0', '51', '2.5', 'abc', '']) {
      fireEvent.change(input, { target: { value: invalid } })
      fireEvent.click(saveButton)
      expect(await screen.findByRole('alert')).toHaveTextContent('请输入 1 到 50 之间的整数')
    }
    expect(setRetention).not.toHaveBeenCalled()

    fireEvent.change(input, { target: { value: ' 12 ' } })
    fireEvent.click(saveButton)
    expect(saveButton).toBeDisabled()
    expect(setRetention).toHaveBeenCalledWith({ retention: 12 })

    pending.resolve(makeBackupListView({ backups: [sampleBackup()], retention: 12 }))
    expect(await screen.findByText('保留策略已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('保留备份数量')).toHaveValue('12')
    expect(saveButton).toBeEnabled()
  })

  it('shows a retention save error', async () => {
    const setRetention = vi
      .fn<UiApi['backups']['setRetention']>()
      .mockRejectedValue(new UiError('INVALID_INPUT', '保留设置无效'))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        setRetention
      }
    })

    await screen.findByLabelText('保留备份数量')
    fireEvent.change(screen.getByLabelText('保留备份数量'), { target: { value: '8' } })
    fireEvent.click(screen.getByRole('button', { name: '保存保留策略' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('保留设置无效')
  })

  it('restores a backup only after inline confirmation and reloads the list', async () => {
    const view = makeBackupListView({ backups: [sampleBackup()], retention: 5 })
    const list = vi
      .fn<UiApi['backups']['list']>()
      .mockResolvedValueOnce(view)
      .mockResolvedValueOnce(view)
    const pending = deferred<ReturnType<typeof makeProject>>()
    const restore = vi.fn<UiApi['backups']['restore']>(() => pending.promise)
    renderBackup({ backups: { list, restore } })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    expect(screen.getByText('确认恢复到此备份？当前项目数据会被覆盖，恢复前会自动创建一份备份。')).toBeInTheDocument()
    expect(restore).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '取消' }))
    expect(screen.queryByText('确认恢复到此备份？当前项目数据会被覆盖，恢复前会自动创建一份备份。')).not.toBeInTheDocument()
    expect(restore).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    const confirmButton = screen.getByRole('button', { name: '确认恢复' })
    fireEvent.click(confirmButton)
    expect(confirmButton).toBeDisabled()
    expect(screen.getByText('正在从备份恢复…')).toBeInTheDocument()
    expect(restore).toHaveBeenCalledWith({ backupId: 'backup-1' })

    pending.resolve(makeProject())
    expect(await screen.findByText('已从备份恢复项目')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
    expect(screen.getByRole('button', { name: '恢复' })).toBeEnabled()
  })

  it('shows a restore error and clears the confirmation', async () => {
    const restore = vi
      .fn<UiApi['backups']['restore']>()
      .mockRejectedValue(new UiError('INVALID_INPUT', '备份数据库无效'))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        restore
      }
    })

    await screen.findByText('手动备份')
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    fireEvent.click(screen.getByRole('button', { name: '确认恢复' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('操作失败')
    expect(alert).toHaveTextContent('备份数据库无效')
    expect(screen.queryByRole('button', { name: '确认恢复' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '恢复' })).toBeEnabled()
  })

  it('disables restore for a missing backup file and marks it', async () => {
    renderBackup({
      backups: {
        list: async () =>
          makeBackupListView({
            backups: [sampleBackup({ exists: false })],
            retention: 5
          })
      }
    })

    expect(await screen.findByText('文件缺失')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '恢复' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '锁定' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '删除' })).toBeEnabled()
  })

  it('deletes a backup after inline confirmation and adopts the returned list view', async () => {
    const remove = vi
      .fn<UiApi['backups']['delete']>()
      .mockResolvedValue(makeBackupListView({ backups: [], retention: 5 }))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        delete: remove
      }
    })

    await screen.findByText('手动备份')
    fireEvent.click(screen.getByRole('button', { name: '删除' }))
    expect(screen.getByText('确认删除这份备份？')).toBeInTheDocument()
    expect(remove).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '确认删除' }))
    expect(await screen.findByText('已删除备份')).toBeInTheDocument()
    expect(remove).toHaveBeenCalledWith({ backupId: 'backup-1' })
    expect(screen.getByText('还没有备份。')).toBeInTheDocument()
  })

  it('exports a project archive to a picked folder and shows the returned path', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>(async () => 'C:/dest')
    const exportArchive = vi
      .fn<UiApi['projects']['exportArchive']>()
      .mockResolvedValue(makeProjectArchiveView({ path: 'C:/dest/星海.zip' }))
    renderBackup({
      pickPath,
      exportArchive,
      backups: { list: async () => makeBackupListView({ backups: [], retention: 5 }) }
    })

    await screen.findByText('还没有备份。')
    fireEvent.click(screen.getByRole('button', { name: '导出项目压缩包' }))

    await waitFor(() =>
      expect(exportArchive).toHaveBeenCalledWith({ destinationDir: 'C:/dest' })
    )
    expect(pickPath).toHaveBeenCalledWith({ kind: 'folder' })
    expect(await screen.findByText('已导出项目压缩包：C:/dest/星海.zip')).toBeInTheDocument()
  })

  it('does nothing when the export folder picker is cancelled', async () => {
    const pickPath = vi.fn<UiApi['app']['pickPath']>(async () => null)
    const exportArchive = vi.fn<UiApi['projects']['exportArchive']>()
    renderBackup({
      pickPath,
      exportArchive,
      backups: { list: async () => makeBackupListView({ backups: [], retention: 5 }) }
    })

    await screen.findByText('还没有备份。')
    fireEvent.click(screen.getByRole('button', { name: '导出项目压缩包' }))

    await waitFor(() => expect(pickPath).toHaveBeenCalledTimes(1))
    expect(exportArchive).not.toHaveBeenCalled()
    expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: '导出项目压缩包' })).toBeEnabled()
  })

  it('shows picker and export errors, and busy state while exporting', async () => {
    const pickPath = vi
      .fn<UiApi['app']['pickPath']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '无法打开目录选择器'))
      .mockResolvedValueOnce('C:/dest')
      .mockResolvedValueOnce('C:/dest')
    const pending = deferred<ReturnType<typeof makeProjectArchiveView>>()
    const exportArchive = vi
      .fn<UiApi['projects']['exportArchive']>()
      .mockRejectedValueOnce(new UiError('INTERNAL', '磁盘已满'))
      .mockReturnValueOnce(pending.promise)
    renderBackup({
      pickPath,
      exportArchive,
      backups: { list: async () => makeBackupListView({ backups: [], retention: 5 }) }
    })

    await screen.findByText('还没有备份。')
    const exportButton = screen.getByRole('button', { name: '导出项目压缩包' })

    fireEvent.click(exportButton)
    let alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('无法选择导出目录')
    expect(alert).toHaveTextContent('无法打开目录选择器')
    expect(exportArchive).not.toHaveBeenCalled()

    fireEvent.click(exportButton)
    alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('导出失败')
    expect(alert).toHaveTextContent('磁盘已满')

    fireEvent.click(exportButton)
    expect(exportButton).toBeDisabled()
    expect(screen.getByText('正在导出项目压缩包…')).toBeInTheDocument()
    pending.resolve(makeProjectArchiveView())
    expect(await screen.findByText('已导出项目压缩包：C:/workspace/星海.zip')).toBeInTheDocument()
    expect(exportButton).toBeEnabled()
  })

  it('shows the pre_restore reason and pinned badge, and unpins a pinned backup', async () => {
    const pinnedBackup = sampleBackup({
      id: 'backup-pre',
      reason: 'pre_restore',
      fileName: 'pre_restore-2026-01-02.db',
      pinned: true
    })
    const unpinnedView = makeBackupListView({
      backups: [{ ...pinnedBackup, pinned: false }],
      retention: 5
    })
    const setPinned = vi.fn<UiApi['backups']['setPinned']>(async () => unpinnedView)
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [pinnedBackup], retention: 5 }),
        setPinned
      }
    })

    expect(await screen.findByText('恢复前备份')).toBeInTheDocument()
    expect(screen.getByText('已锁定')).toBeInTheDocument()
    const toggle = screen.getByRole('button', { name: '解锁' })
    expect(toggle).toHaveAttribute('aria-pressed', 'true')
    expect(toggle).toBeEnabled()
    expect(screen.getByRole('button', { name: '恢复' })).toBeEnabled()
    expect(screen.getByRole('button', { name: '删除' })).toBeEnabled()

    fireEvent.click(toggle)
    await waitFor(() =>
      expect(setPinned).toHaveBeenCalledWith({ backupId: 'backup-pre', pinned: false })
    )
    expect(await screen.findByText('已取消锁定备份')).toBeInTheDocument()
    expect(screen.queryByText('已锁定')).not.toBeInTheDocument()
    const unpinnedToggle = screen.getByRole('button', { name: '锁定' })
    expect(unpinnedToggle).toHaveAttribute('aria-pressed', 'false')
  })

  it('pins an unpinned backup with busy and success states and shows pin errors', async () => {
    const pending = deferred<ReturnType<typeof makeBackupListView>>()
    const setPinned = vi
      .fn<UiApi['backups']['setPinned']>()
      .mockReturnValueOnce(pending.promise)
      .mockRejectedValueOnce(new UiError('NOT_FOUND', '备份不存在'))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        setPinned
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    const pinButton = screen.getByRole('button', { name: '锁定' })
    expect(pinButton).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(pinButton)

    expect(setPinned).toHaveBeenCalledWith({ backupId: 'backup-1', pinned: true })
    expect(pinButton).toBeDisabled()
    expect(screen.getByRole('button', { name: '恢复' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '删除' })).toBeDisabled()

    pending.resolve(
      makeBackupListView({ backups: [sampleBackup({ pinned: true })], retention: 5 })
    )
    expect(await screen.findByText('已锁定备份')).toBeInTheDocument()
    expect(screen.getByText('已锁定')).toBeInTheDocument()
    const unpinButton = screen.getByRole('button', { name: '解锁' })
    expect(unpinButton).toHaveAttribute('aria-pressed', 'true')
    expect(unpinButton).toBeEnabled()

    // A failing pin keeps the current list and shows an alert.
    fireEvent.click(unpinButton)
    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('操作失败')
    expect(alert).toHaveTextContent('备份不存在')
    expect(screen.getByRole('button', { name: '解锁' })).toBeEnabled()
    expect(setPinned).toHaveBeenCalledTimes(2)
  })


  it('loads the automatic backup switch, saves a toggled value, and shows busy and success states', async () => {
    const pending = deferred<{ autoBackup: boolean; dailyIntervalDays: number }>()
    const getAutoBackup = vi.fn<UiApi['backups']['getAutoBackup']>(async () => ({
      autoBackup: true,
      dailyIntervalDays: 1
    }))
    const setAutoBackup = vi.fn<UiApi['backups']['setAutoBackup']>(() => pending.promise)
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        getAutoBackup,
        setAutoBackup
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    expect(getAutoBackup).toHaveBeenCalledTimes(1)
    const checkbox = screen.getByRole('checkbox', { name: '启用自动备份' })
    expect(checkbox).toBeChecked()
    const saveButton = screen.getByRole('button', { name: '保存自动备份设置' })
    expect(saveButton).toBeEnabled()
    const intervalInput = screen.getByLabelText('每日备份间隔（天）')
    expect(intervalInput).toHaveValue('1')

    fireEvent.click(checkbox)
    expect(checkbox).not.toBeChecked()
    fireEvent.change(intervalInput, { target: { value: '7' } })
    fireEvent.click(saveButton)

    expect(setAutoBackup).toHaveBeenCalledWith({ autoBackup: false, dailyIntervalDays: 7 })
    expect(saveButton).toBeDisabled()
    expect(screen.getByRole('button', { name: '保存中…' })).toBeDisabled()
    expect(screen.getByRole('button', { name: '立即备份' })).toBeDisabled()
    expect(screen.getByRole('checkbox', { name: '启用自动备份' })).toBeDisabled()
    expect(screen.getByLabelText('每日备份间隔（天）')).toBeDisabled()

    pending.resolve({ autoBackup: false, dailyIntervalDays: 7 })
    expect(await screen.findByText('自动备份设置已保存')).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: '启用自动备份' })).not.toBeChecked()
    expect(screen.getByRole('checkbox', { name: '启用自动备份' })).toBeEnabled()
    expect(screen.getByLabelText('每日备份间隔（天）')).toHaveValue('7')
    expect(screen.getByRole('button', { name: '保存自动备份设置' })).toBeEnabled()
  })

  it('shows an automatic backup save error and keeps the chosen value for retry', async () => {
    const setAutoBackup = vi
      .fn<UiApi['backups']['setAutoBackup']>()
      .mockRejectedValue(new UiError('INTERNAL', '磁盘已满'))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        getAutoBackup: async () => ({ autoBackup: false, dailyIntervalDays: 1 }),
        setAutoBackup
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    const checkbox = screen.getByRole('checkbox', { name: '启用自动备份' })
    expect(checkbox).not.toBeChecked()
    fireEvent.click(checkbox)
    fireEvent.click(screen.getByRole('button', { name: '保存自动备份设置' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('磁盘已满')
    expect(setAutoBackup).toHaveBeenCalledWith({ autoBackup: true, dailyIntervalDays: 1 })
    expect(screen.getByRole('checkbox', { name: '启用自动备份' })).toBeChecked()
    expect(screen.getByRole('button', { name: '保存自动备份设置' })).toBeEnabled()
  })


  it('shows the empty restore audit state', async () => {
    const listRestoreAudit = vi.fn<UiApi['backups']['listRestoreAudit']>(async () => [])
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [], retention: 5 }),
        listRestoreAudit
      }
    })

    expect(await screen.findByRole('heading', { name: '恢复记录' })).toBeInTheDocument()
    expect(screen.getByText('还没有恢复记录。')).toBeInTheDocument()
    expect(listRestoreAudit).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('list', { name: '恢复记录列表' })).not.toBeInTheDocument()
  })

  it('lists restore audit entries with reason labels, snapshot badges, and times', async () => {
    const listRestoreAudit = vi.fn<UiApi['backups']['listRestoreAudit']>(async () => [
      {
        id: 'audit-2',
        projectId: 'p1',
        backupId: 'backup-pre',
        backupReason: 'pre_restore' as const,
        backupFileName: 'pre_restore-2026-01-03.db',
        backupCreatedAt: createdAt,
        preRestoreBackupId: null,
        restoredAt: new Date(2026, 0, 3, 10, 30, 0).toISOString()
      },
      {
        id: 'audit-1',
        projectId: 'p1',
        backupId: 'backup-1',
        backupReason: 'manual' as const,
        backupFileName: 'manual-2026-01-02.db',
        backupCreatedAt: createdAt,
        preRestoreBackupId: 'backup-2',
        restoredAt: createdAt
      }
    ])
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [], retention: 5 }),
        listRestoreAudit
      }
    })

    expect(await screen.findByText('还没有备份。')).toBeInTheDocument()
    const list = screen.getByRole('list', { name: '恢复记录列表' })
    const rows = within(list).getAllByRole('listitem')
    expect(rows).toHaveLength(2)
    expect(rows[0]).toHaveTextContent('从恢复前备份恢复')
    expect(rows[0]).toHaveTextContent('未记录恢复前快照')
    expect(rows[0]).toHaveTextContent('恢复于 2026-01-03 10:30')
    expect(rows[0]).toHaveTextContent('pre_restore-2026-01-03.db')
    expect(rows[0]).not.toHaveTextContent('已创建恢复前快照')
    expect(rows[1]).toHaveTextContent('从手动备份恢复')
    expect(rows[1]).toHaveTextContent('已创建恢复前快照')
    expect(rows[1]).toHaveTextContent('恢复于 2026-01-02 09:05')
    expect(rows[1]).toHaveTextContent('manual-2026-01-02.db')
  })

  it('refreshes the restore audit after a successful restore', async () => {
    const list = vi.fn<UiApi['backups']['list']>(async () =>
      makeBackupListView({ backups: [sampleBackup()], retention: 5 })
    )
    const listRestoreAudit = vi
      .fn<UiApi['backups']['listRestoreAudit']>()
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'audit-1',
          projectId: 'p1',
          backupId: 'backup-1',
          backupReason: 'manual' as const,
          backupFileName: 'manual-2026-01-02.db',
          backupCreatedAt: createdAt,
          preRestoreBackupId: 'backup-2',
          restoredAt: createdAt
        }
      ])
    const restore = vi.fn<UiApi['backups']['restore']>(async () => makeProject())
    renderBackup({ backups: { list, listRestoreAudit, restore } })

    expect(await screen.findByText('还没有恢复记录。')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '恢复' }))
    fireEvent.click(screen.getByRole('button', { name: '确认恢复' }))

    expect(await screen.findByText('已从备份恢复项目')).toBeInTheDocument()
    expect(await screen.findByText('从手动备份恢复')).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(2)
    expect(listRestoreAudit).toHaveBeenCalledTimes(2)
    expect(screen.queryByText('还没有恢复记录。')).not.toBeInTheDocument()
  })


  it('validates the daily backup interval locally and saves a valid value with the switch', async () => {
    const setAutoBackup = vi.fn<UiApi['backups']['setAutoBackup']>(async (input) => ({
      autoBackup: input.autoBackup,
      dailyIntervalDays: input.dailyIntervalDays
    }))
    renderBackup({
      backups: {
        list: async () => makeBackupListView({ backups: [sampleBackup()], retention: 5 }),
        getAutoBackup: async () => ({ autoBackup: true, dailyIntervalDays: 5 }),
        setAutoBackup
      }
    })

    expect(await screen.findByText('手动备份')).toBeInTheDocument()
    const intervalInput = screen.getByLabelText('每日备份间隔（天）')
    expect(intervalInput).toHaveValue('5')
    const saveButton = screen.getByRole('button', { name: '保存自动备份设置' })

    for (const invalid of ['0', '31', '1.5', 'abc', '']) {
      fireEvent.change(intervalInput, { target: { value: invalid } })
      fireEvent.click(saveButton)
      const alert = await screen.findByRole('alert')
      expect(alert).toHaveTextContent('保存失败')
      expect(alert).toHaveTextContent('请输入 1 到 30 之间的整数')
    }
    expect(setAutoBackup).not.toHaveBeenCalled()

    fireEvent.change(intervalInput, { target: { value: ' 3 ' } })
    fireEvent.click(saveButton)
    await waitFor(() =>
      expect(setAutoBackup).toHaveBeenCalledWith({ autoBackup: true, dailyIntervalDays: 3 })
    )
    expect(await screen.findByText('自动备份设置已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('每日备份间隔（天）')).toHaveValue('3')
    expect(screen.getByRole('button', { name: '保存自动备份设置' })).toBeEnabled()
  })

})
