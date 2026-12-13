import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { daysAgo, makeProject } from '../test/mockApi'
import { ProjectCard } from './ProjectCard'

describe('ProjectCard', () => {
  it('renders name, genre, word count, status, and last opened', () => {
    render(
      <ProjectCard
        project={makeProject({
          name: '长夜行',
          genre: '仙侠',
          wordCount: 12_345,
          lastOpenedAt: daysAgo(3)
        })}
        onOpen={vi.fn()}
      />
    )

    expect(screen.getByText('长夜行')).toBeInTheDocument()
    expect(screen.getByText('仙侠')).toBeInTheDocument()
    expect(screen.getByText('1.2 万字')).toBeInTheDocument()
    expect(screen.getByText('连载中')).toBeInTheDocument()
    expect(screen.getByText('上次打开 · 3 天前')).toBeInTheDocument()
  })

  it('formats small word counts in 字', () => {
    render(<ProjectCard project={makeProject({ wordCount: 980 })} onOpen={vi.fn()} />)

    expect(screen.getByText('980 字')).toBeInTheDocument()
  })

  it('truncates long titles while keeping the full title available', () => {
    const longName = '长夜漫漫无尽时灯火阑珊处又逢君'.repeat(4)

    render(<ProjectCard project={makeProject({ name: longName })} onOpen={vi.fn()} />)

    const title = screen.getByText(longName)
    expect(title).toHaveClass('project-card-name')
    expect(title).toHaveAttribute('title', longName)
  })

  it('renders a cover placeholder', () => {
    render(<ProjectCard project={makeProject()} onOpen={vi.fn()} />)

    expect(screen.getByText('封面占位')).toBeInTheDocument()
  })

  it('is a button that opens the project on click', () => {
    const onOpen = vi.fn()

    render(<ProjectCard project={makeProject({ id: 'p1' })} onOpen={onOpen} />)

    const card = screen.getByRole('button', { name: '打开《测试项目》' })
    expect(card.tagName).toBe('BUTTON')

    fireEvent.click(card)
    expect(onOpen).toHaveBeenCalledWith('p1')
  })
})
