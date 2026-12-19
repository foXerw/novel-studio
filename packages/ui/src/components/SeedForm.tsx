import { useId } from 'react'
import { Button } from './Button'

export interface SeedFormProps {
  fixedTitle?: boolean
  title: string
  seed: string
  submitting: boolean
  onTitleChange(value: string): void
  onSeedChange(value: string): void
  onSubmit(): void
}

/** P02: the seed step. The story text is the only required input. */
export function SeedForm({
  fixedTitle,
  title,
  seed,
  submitting,
  onTitleChange,
  onSeedChange,
  onSubmit
}: SeedFormProps) {
  const headingId = useId()
  const titleId = useId()
  const seedId = useId()
  const seedEmpty = seed.trim().length === 0

  return (
    <section className="seed-step" aria-labelledby={headingId}>
      <div className="wizard-section-head">
        <h2 id={headingId} className="wizard-section-title">
          你的故事，从一句话开始
        </h2>
        <p className="wizard-section-subtitle">
          不需要大纲、不需要提示词技巧。写下你想看的那个故事。
        </p>
      </div>

      <form
        className="seed-form"
        onSubmit={(event) => {
          event.preventDefault()
          onSubmit()
        }}
      >
        <div className="wizard-field">
          <label className="wizard-label" htmlFor={titleId}>
            书名（可选）
          </label>
          <input
            id={titleId}
            className="wizard-input"
            readOnly={fixedTitle}
            value={title}
            placeholder="未命名故事"
            autoComplete="off"
            onChange={(event) => onTitleChange(event.target.value)}
          />
        </div>

        <div className="wizard-field">
          <label className="wizard-label" htmlFor={seedId}>
            你的故事
          </label>
          <p className="wizard-hint-text">用单独一行写「必留：主角从不说谎」这类长期约束。延后揭晓的秘密请在蓝图中设置生效章。</p>
          <textarea
            id={seedId}
            className="wizard-textarea"
            rows={7}
            value={seed}
            placeholder="在这里写下任何东西：一句话、一个场景、一个人物、一个结局……"
            onChange={(event) => onSeedChange(event.target.value)}
          />
        </div>

        <div className="seed-foot">
          <span className="wizard-hint-text">提交后将把种子发给所选 AI 服务商，可能产生费用。</span>
          <Button type="submit" variant="primary" disabled={seedEmpty || submitting}>
            {submitting ? '正在开始…' : '让 AI 理解我的故事'}
          </Button>
        </div>
      </form>

      <div className="wizard-hints">
        <div className="wizard-hint">
          <strong>AI 不会替你决定</strong>
          <span>它会先复述理解、列出锚点和空白，再让你选方向。</span>
        </div>
        <div className="wizard-hint">
          <strong>你随时可以改</strong>
          <span>锚点、设定、方向都能在下一步修改或重新生成。</span>
        </div>
      </div>
    </section>
  )
}
