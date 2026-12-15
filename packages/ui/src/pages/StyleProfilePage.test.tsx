import type { StyleProfileView } from '@novel-studio/core'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { UiError, type UiApi } from '../lib/api'
import { makeStyleProfileView, mockApi } from '../test/mockApi'
import { StyleProfilePage } from './StyleProfilePage'

interface RenderOptions {
  get?: UiApi['style']['get']
  save?: UiApi['style']['save']
}

function renderPage(options: RenderOptions = {}) {
  const onBack = vi.fn()
  const get = options.get ?? vi.fn<UiApi['style']['get']>(async () => null)
  const save =
    options.save ??
    vi.fn<UiApi['style']['save']>(async (input) =>
      makeStyleProfileView({
        name: input.name,
        pov: input.pov,
        tense: input.tense,
        narrativeDistance: input.narrativeDistance,
        tone: input.tone,
        sentenceRhythm: input.sentenceRhythm,
        vocabulary: input.vocabulary,
        dialogueStyle: input.dialogueStyle,
        bannedPhrases: [...input.bannedPhrases],
        sampleText: input.sampleText
      })
    )
  const api = mockApi({ style: { get, save } })
  render(<StyleProfilePage api={api} onBack={onBack} />)
  return { onBack, get, save }
}

describe('StyleProfilePage', () => {
  it('shows a loading state while the style profile loads', () => {
    const pending: UiApi['style']['get'] = () => new Promise(() => {})
    renderPage({ get: pending })

    expect(screen.getByText('正在载入文风档案…')).toBeInTheDocument()
    expect(screen.getByText('正在载入文风档案…').closest('[aria-busy="true"]')).not.toBeNull()
    expect(screen.getByRole('heading', { level: 1, name: '文风档案' })).toBeInTheDocument()
  })

  it('loads defaults when no profile exists and back calls onBack', async () => {
    const { onBack, get } = renderPage()

    expect(await screen.findByLabelText('名称')).toHaveValue('默认文风')
    expect(get).toHaveBeenCalledTimes(1)
    expect(screen.getByLabelText('视角')).toHaveValue('')
    expect(screen.getByLabelText('时态')).toHaveValue('')
    expect(screen.getByLabelText('叙述距离')).toHaveValue('')
    expect(screen.getByLabelText('语气')).toHaveValue('')
    expect(screen.getByLabelText('句长节奏')).toHaveValue('')
    expect(screen.getByLabelText('用词偏好')).toHaveValue('')
    expect(screen.getByLabelText('对话风格')).toHaveValue('')
    expect(screen.getByLabelText('禁用表达（每行一条）')).toHaveValue('')
    expect(screen.getByLabelText('风格样章')).toHaveValue('')

    fireEvent.click(screen.getByRole('button', { name: '返回工作室' }))
    expect(onBack).toHaveBeenCalledTimes(1)
  })

  it('prefills an existing profile including banned phrase lines', async () => {
    const profile = makeStyleProfileView({
      name: '冷峻叙事',
      pov: '第三人称',
      tense: '过去时',
      narrativeDistance: '限定视角',
      tone: '冷峻',
      sentenceRhythm: '短句为主',
      vocabulary: '朴素',
      dialogueStyle: '克制',
      bannedPhrases: ['仿佛', '似乎'],
      sampleText: '雨落在青石板上。'
    })
    renderPage({ get: vi.fn(async () => profile) })

    expect(await screen.findByLabelText('名称')).toHaveValue('冷峻叙事')
    expect(screen.getByLabelText('视角')).toHaveValue('第三人称')
    expect(screen.getByLabelText('时态')).toHaveValue('过去时')
    expect(screen.getByLabelText('叙述距离')).toHaveValue('限定视角')
    expect(screen.getByLabelText('语气')).toHaveValue('冷峻')
    expect(screen.getByLabelText('句长节奏')).toHaveValue('短句为主')
    expect(screen.getByLabelText('用词偏好')).toHaveValue('朴素')
    expect(screen.getByLabelText('对话风格')).toHaveValue('克制')
    expect(screen.getByLabelText('禁用表达（每行一条）')).toHaveValue('仿佛\n似乎')
    expect(screen.getByLabelText('风格样章')).toHaveValue('雨落在青石板上。')
  })

  it('shows a load error and retries loading the profile', async () => {
    const get = vi
      .fn<UiApi['style']['get']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '文风读取失败'))
      .mockResolvedValueOnce(makeStyleProfileView({ name: '恢复文风' }))
    renderPage({ get })

    expect(await screen.findByText('文风读取失败')).toBeInTheDocument()
    expect(screen.getByText('文风档案载入失败')).toBeInTheDocument()
    expect(screen.queryByLabelText('名称')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: '重试' }))
    expect(await screen.findByLabelText('名称')).toHaveValue('恢复文风')
    expect(get).toHaveBeenCalledTimes(2)
  })

  it('saves the exact payload with a trimmed name and split banned phrases', async () => {
    const { save } = renderPage()
    await screen.findByLabelText('名称')

    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '  冷峻克制  ' } })
    fireEvent.change(screen.getByLabelText('视角'), { target: { value: ' 第一人称 ' } })
    fireEvent.change(screen.getByLabelText('时态'), { target: { value: '过去时' } })
    fireEvent.change(screen.getByLabelText('叙述距离'), { target: { value: ' 贴近 ' } })
    fireEvent.change(screen.getByLabelText('语气'), { target: { value: '克制' } })
    fireEvent.change(screen.getByLabelText('句长节奏'), { target: { value: '短句为主' } })
    fireEvent.change(screen.getByLabelText('用词偏好'), { target: { value: '朴素' } })
    fireEvent.change(screen.getByLabelText('对话风格'), { target: { value: '简洁' } })
    fireEvent.change(screen.getByLabelText('禁用表达（每行一条）'), {
      target: { value: '  仿佛  \r\n似乎\n\n 好像 \n  ' }
    })
    fireEvent.change(screen.getByLabelText('风格样章'), {
      target: { value: '  雨夜原文  \n第二行' }
    })

    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith({
      name: '冷峻克制',
      pov: ' 第一人称 ',
      tense: '过去时',
      narrativeDistance: ' 贴近 ',
      tone: '克制',
      sentenceRhythm: '短句为主',
      vocabulary: '朴素',
      dialogueStyle: '简洁',
      bannedPhrases: ['仿佛', '似乎', '好像'],
      sampleText: '  雨夜原文  \n第二行'
    })
  })

  it('shows an inline hint for a blank name and makes no save call', async () => {
    const { save } = renderPage()
    const name = await screen.findByLabelText('名称')
    fireEvent.change(name, { target: { value: '我的文风' } })
    fireEvent.change(screen.getByLabelText('语气'), { target: { value: '克制' } })

    fireEvent.change(name, { target: { value: '   ' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    expect(screen.getByText('请填写文风名称')).toBeInTheDocument()
    expect(save).not.toHaveBeenCalled()
    expect(name).toHaveValue('   ')
    expect(screen.getByLabelText('语气')).toHaveValue('克制')

    fireEvent.change(name, { target: { value: '' } })
    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    expect(save).not.toHaveBeenCalled()
    expect(screen.getByText('请填写文风名称')).toBeInTheDocument()
  })

  it('shows a saved status and adopts the returned profile as form state', async () => {
    const returned = makeStyleProfileView({
      name: '规范名',
      pov: '归一视角',
      tense: '归一过去时',
      narrativeDistance: '归一距离',
      tone: '归一语气',
      sentenceRhythm: '归一节奏',
      vocabulary: '归一用词',
      dialogueStyle: '归一对话',
      bannedPhrases: ['甲', '乙'],
      sampleText: '归一后的样章'
    })
    const save = vi.fn<UiApi['style']['save']>(async () => returned)
    renderPage({ save })

    await screen.findByLabelText('名称')
    fireEvent.change(screen.getByLabelText('名称'), { target: { value: '  原名  ' } })
    fireEvent.change(screen.getByLabelText('视角'), { target: { value: '原视角' } })
    fireEvent.change(screen.getByLabelText('禁用表达（每行一条）'), {
      target: { value: ' 甲 \n乙\n\n' }
    })
    fireEvent.change(screen.getByLabelText('风格样章'), { target: { value: '原样章' } })

    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    expect(save).toHaveBeenCalledWith(
      expect.objectContaining({
        name: '原名',
        pov: '原视角',
        bannedPhrases: ['甲', '乙'],
        sampleText: '原样章'
      })
    )

    expect(await screen.findByText('已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('名称')).toHaveValue('规范名')
    expect(screen.getByLabelText('视角')).toHaveValue('归一视角')
    expect(screen.getByLabelText('时态')).toHaveValue('归一过去时')
    expect(screen.getByLabelText('叙述距离')).toHaveValue('归一距离')
    expect(screen.getByLabelText('语气')).toHaveValue('归一语气')
    expect(screen.getByLabelText('句长节奏')).toHaveValue('归一节奏')
    expect(screen.getByLabelText('用词偏好')).toHaveValue('归一用词')
    expect(screen.getByLabelText('对话风格')).toHaveValue('归一对话')
    expect(screen.getByLabelText('禁用表达（每行一条）')).toHaveValue('甲\n乙')
    expect(screen.getByLabelText('风格样章')).toHaveValue('归一后的样章')
  })

  it('shows a save error alert, keeps inputs, and retries successfully', async () => {
    const save = vi
      .fn<UiApi['style']['save']>()
      .mockRejectedValueOnce(new UiError('IPC_ERROR', '磁盘只读'))
      .mockResolvedValueOnce(makeStyleProfileView({ name: '重试成功' }))
    renderPage({ save })

    const name = await screen.findByLabelText('名称')
    fireEvent.change(name, { target: { value: '  我的文风  ' } })
    fireEvent.change(screen.getByLabelText('语气'), { target: { value: '冷峻' } })

    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('保存失败')
    expect(alert).toHaveTextContent('磁盘只读')
    expect(name).toHaveValue('  我的文风  ')
    expect(screen.getByLabelText('语气')).toHaveValue('冷峻')

    fireEvent.click(screen.getByRole('button', { name: '保存' }))
    await waitFor(() => expect(save).toHaveBeenCalledTimes(2))
    expect(await screen.findByText('已保存')).toBeInTheDocument()
    expect(screen.getByLabelText('名称')).toHaveValue('重试成功')
  })

  it('disables the save button while a save is in flight', async () => {
    let resolveSave!: (view: StyleProfileView) => void
    const save = vi.fn<UiApi['style']['save']>(
      () =>
        new Promise<StyleProfileView>((resolve) => {
          resolveSave = resolve
        })
    )
    renderPage({ save })

    await screen.findByLabelText('名称')
    fireEvent.click(screen.getByRole('button', { name: '保存' }))

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1))
    const button = screen.getByRole('button', { name: '保存' })
    expect(button).toBeDisabled()
    fireEvent.click(button)
    expect(save).toHaveBeenCalledTimes(1)

    await act(async () => {
      resolveSave(makeStyleProfileView({ name: '默认文风' }))
    })
    expect(await screen.findByText('已保存')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: '保存' })).toBeEnabled()
  })
})
