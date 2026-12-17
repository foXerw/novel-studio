import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { App } from './App'
import {
  makeAnchor,
  makeBackupListView,
  makeBlueprintView,
  makeBudgetOverviewView,
  makeChapter,
  makeChapterDetail,
  makeChapterRevision,
  makeChapterView,
  makeConsistencyOverview,
  makeImpactItemView,
  makeManuscriptPreviewView,
  makePlanItem,
  makeProject,
  makeProjectReviewIssueView,
  makeReviewInboxView,
  makeStaleChapterView,
  makeStyleProfileView,
  mockApi
} from './test/mockApi'

const EMPTY_COPY = '你脑子里那个故事，可以从一句话开始'

const APPROVED_ANCHOR = makeAnchor({
  id: 'a1',
  title: '雨夜相遇',
  hardness: 'must',
  approvedAt: '2026-01-02T00:00:00.000Z'
})

/** A blueprint whose anchors are approved but whose plan still needs sign-off. */
function blueprintAwaitingApproval() {
  return makeBlueprintView({
    anchors: [APPROVED_ANCHOR],
    planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'proposed' })]
  })
}

function approvedBlueprint() {
  return makeBlueprintView({
    anchors: [APPROVED_ANCHOR],
    planItems: [makePlanItem({ id: 'v1', title: '第一卷 · 雨夜', status: 'approved' })]
  })
}

function studioChapters() {
  return [
    makeChapter({
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'canon',
      wordCount: 1200
    })
  ]
}

function canonChapterView() {
  return makeChapterView({
    chapter: makeChapterDetail({
      id: 'chapter-1',
      order: 1,
      title: '第一章 雨夜',
      status: 'canon',
      canonRevisionId: 'rev-1',
      wordCount: 5
    }),
    plan: {
      id: 'chapter-1',
      title: '第一章 雨夜',
      summary: '雨夜，林昼在城门口遇见旧友。',
      beats: ['影子开口']
    },
    revision: makeChapterRevision({
      id: 'rev-1',
      chapterId: 'chapter-1',
      content: '定稿正文。',
      status: 'canon'
    })
  })
}

describe('App', () => {
  it('navigates between the library, new-story placeholder, and AI settings', async () => {
    render(<App api={mockApi()} />)

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '新建故事' }))
    expect(screen.getByRole('heading', { name: '新建故事' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '设置' }))
    expect(await screen.findByRole('heading', { name: 'AI 服务' })).toBeInTheDocument()
    expect(await screen.findByText('先配置 AI')).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
  })

  it('navigates from the library to the import page and back', async () => {
    render(<App api={mockApi()} />)

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    expect(await screen.findByRole('heading', { name: '导入手稿或项目' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回书库' }))
    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
  })

  it('imports a manuscript and opens the new project in the studio', async () => {
    const open = vi.fn(async () => makeProject())
    const previewManuscript = vi.fn(async () =>
      makeManuscriptPreviewView({ suggestedTitle: '长夜行' })
    )
    const importManuscript = vi.fn(async () => makeProject({ id: 'p1', name: '长夜行' }))

    render(
      <App
        api={mockApi({
          list: async () => [],
          open,
          previewManuscript,
          importManuscript,
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          }
        })}
      />
    )

    expect(await screen.findByText(EMPTY_COPY)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: '导入' }))
    expect(await screen.findByRole('heading', { name: '导入手稿或项目' })).toBeInTheDocument()

    fireEvent.change(screen.getByLabelText('手稿文件或文件夹路径'), {
      target: { value: 'D:/手稿/长夜行.md' }
    })
    fireEvent.click(screen.getByRole('button', { name: '解析手稿' }))
    expect(await screen.findByText('共 1 章 · 约 1200 字')).toBeInTheDocument()
    expect(screen.getByLabelText('项目标题')).toHaveValue('长夜行')

    fireEvent.click(screen.getByRole('button', { name: '导入手稿' }))

    await waitFor(() => expect(open).toHaveBeenCalledWith({ projectId: 'p1' }))
    expect(importManuscript).toHaveBeenCalledWith({
      path: 'D:/手稿/长夜行.md',
      title: '长夜行'
    })
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('opens a project through the API and shows the blueprint review', async () => {
    const open = vi.fn(async () => makeProject())

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    await waitFor(() => expect(open).toHaveBeenCalledWith({ projectId: 'p1' }))
    expect(await screen.findByText('还没有蓝图')).toBeInTheDocument()
  })

  it('opens an approved project in the studio and an unapproved one in blueprint review', async () => {
    const approved = render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
    approved.unmount()

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => null) }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByText('还没有蓝图')).toBeInTheDocument()
  })

  it('routes from blueprint approval to the studio and from a chapter back to the studio', async () => {
    const open = vi.fn(async () => makeProject())
    const approve = vi.fn(async () => approvedBlueprint())

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          open,
          blueprint: { get: async () => blueprintAwaitingApproval(), approve },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '蓝图审阅' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '批准蓝图' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
    expect(await screen.findByText('蓝图已批准')).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '打开定稿' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '第一章 雨夜' })
    ).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('keeps the library with the open-error banner when the blueprint cannot be read', async () => {
    const open = vi.fn(async () => makeProject())

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          open,
          blueprint: {
            get: async () => {
              throw new Error('蓝图读取失败')
            }
          }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('无法打开项目：蓝图读取失败')
    expect(open).toHaveBeenCalledTimes(1)
    expect(await screen.findByRole('button', { name: '打开《测试项目》' })).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: '蓝图审阅' })).not.toBeInTheDocument()
  })

  it('routes to the studio with a success banner after the blueprint is approved', async () => {
    const open = vi.fn(async () => makeProject())
    const get = vi.fn(async () => blueprintAwaitingApproval())
    const approve = vi.fn(async () => approvedBlueprint())

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          open,
          blueprint: { get, approve }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    fireEvent.click(await screen.findByRole('button', { name: '批准蓝图' }))

    expect(await screen.findByText('蓝图已批准')).toBeInTheDocument()
    expect(approve).toHaveBeenCalledTimes(1)
    expect(
      await screen.findByRole('heading', { name: '这份蓝图还没有可写的章节' })
    ).toBeInTheDocument()
  })

  it('routes from the studio to consistency, back to the studio, and into a stale chapter', async () => {
    const overview = vi.fn(async () =>
      makeConsistencyOverview({
        ledgerVersion: 3,
        staleChapters: [
          makeStaleChapterView({
            chapterId: 'chapter-1',
            order: 1,
            title: '第一章 雨夜',
            pendingImpacts: 1,
            maxSeverity: 'high'
          })
        ],
        impactItems: [
          makeImpactItemView({
            id: 'impact-1',
            targetChapterId: 'chapter-1',
            targetChapterTitle: '第一章 雨夜',
            targetChapterStatus: 'canon'
          })
        ]
      })
    )

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          consistency: { overview }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '一致性' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '一致性与影响' })
    ).toBeInTheDocument()
    expect(await screen.findByText('账本版本 v3')).toBeInTheDocument()
    expect(overview).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '一致性' }))
    fireEvent.click(await screen.findByRole('button', { name: '打开章节' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '第一章 雨夜' })
    ).toBeInTheDocument()
  })

  it('routes from the studio to the review inbox, back, and opens a chapter from the inbox', async () => {
    const inbox = vi.fn(async () =>
      makeReviewInboxView({
        issues: [
          makeProjectReviewIssueView({
            id: 'issue-1',
            layer: 'L2',
            severity: 'high',
            category: 'pacing',
            status: 'open',
            title: '卷内节奏拖沓',
            chapterId: 'chapter-1',
            chapterTitle: '第一章 雨夜'
          })
        ]
      })
    )

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          reviews: { inbox }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '审阅' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '审阅收件箱' })
    ).toBeInTheDocument()
    expect(await screen.findByText('第 1 章 · 第一章 雨夜')).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(await screen.findByRole('button', { name: '审阅' }))
    await screen.findByRole('heading', { level: 1, name: '审阅收件箱' })
    fireEvent.click(await screen.findByRole('button', { name: '打开章节' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '第一章 雨夜' })
    ).toBeInTheDocument()
    expect(inbox).toHaveBeenCalledTimes(2)
  })

  it('routes from the studio to the style profile and back', async () => {
    const styleGet = vi.fn(async () => makeStyleProfileView({ name: '冷峻叙事' }))

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          style: { get: styleGet }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '文风' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '文风档案' })
    ).toBeInTheDocument()
    expect(await screen.findByLabelText('名称')).toHaveValue('冷峻叙事')
    expect(styleGet).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('routes from the studio to the story doctor and back', async () => {
    const runs = vi.fn(async () => [])

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          storyDoctor: { runs }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '故事医生' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '故事医生' })
    ).toBeInTheDocument()
    expect(
      await screen.findByText('故事医生只修正事实账本，不修改章节正文。')
    ).toBeInTheDocument()
    expect(runs).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('routes from the studio to the backup page and back', async () => {
    const list = vi.fn(async () => makeBackupListView({ backups: [], retention: 5 }))

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          backups: { list }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '备份' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '备份与分享' })
    ).toBeInTheDocument()
    expect(list).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('routes from the studio to the budget page and back', async () => {
    const getOverview = vi.fn(async () => makeBudgetOverviewView({ month: '2026-12' }))

    render(
      <App
        api={mockApi({
          list: async () => [makeProject()],
          blueprint: { get: vi.fn(async () => approvedBlueprint()) },
          chapters: {
            list: async () => studioChapters(),
            get: async () => canonChapterView()
          },
          budget: { getOverview }
        })}
      />
    )

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '成本' }))
    expect(
      await screen.findByRole('heading', { level: 1, name: '成本与预算' })
    ).toBeInTheDocument()
    expect(getOverview).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(await screen.findByRole('heading', { name: '章节工作室' })).toBeInTheDocument()
  })

  it('shows a Chinese banner when opening a project fails', async () => {
    const open = vi.fn(async () => {
      throw new Error('项目文件夹不存在')
    })

    render(<App api={mockApi({ list: async () => [makeProject()], open })} />)

    fireEvent.click(await screen.findByRole('button', { name: '打开《测试项目》' }))

    const banner = await screen.findByRole('alert')
    expect(banner).toHaveTextContent('无法打开项目：项目文件夹不存在')
    expect(screen.queryByRole('heading', { name: '蓝图审阅' })).not.toBeInTheDocument()
  })
})
