import type { ProjectStatus, ProjectSummary } from '@novel-studio/core'
import { formatLastOpened, formatWordCount } from '../lib/format'
import { Badge, type BadgeTone } from './Badge'

export interface ProjectCardProps {
  project: ProjectSummary
  onOpen: (projectId: string) => void
}

const STATUS_META: Record<ProjectStatus, { label: string; tone: BadgeTone }> = {
  active: { label: '连载中', tone: 'ok' },
  archived: { label: '已归档', tone: 'neutral' },
  trash: { label: '回收站', tone: 'danger' }
}

export function ProjectCard({ project, onOpen }: ProjectCardProps) {
  const status = STATUS_META[project.status]

  return (
    <button
      type="button"
      className="project-card"
      onClick={() => onOpen(project.id)}
      aria-label={`打开《${project.name}》`}
    >
      <span className="project-cover" data-testid="project-cover">
        <span className="project-cover-label">封面占位</span>
      </span>
      <span className="project-card-body">
        <span className="project-card-top">
          <span className="project-card-name" title={project.name}>
            {project.name}
          </span>
          <Badge tone={status.tone}>{status.label}</Badge>
        </span>
        <span className="project-card-genre">{project.genre ?? '未设类型'}</span>
        <span className="project-card-meta">
          <Badge>{formatWordCount(project.wordCount)}</Badge>
          <span className="project-card-opened">
            上次打开 · {formatLastOpened(project.lastOpenedAt)}
          </span>
        </span>
      </span>
    </button>
  )
}
