import type { BlueprintDirection } from '@novel-studio/core'
import { useId } from 'react'

export interface DirectionPickerProps {
  directions: BlueprintDirection[]
  selectedId: string | null
  onSelect(direction: BlueprintDirection): void
}

const DIRECTION_KEYS = ['A', 'B', 'C', 'D', 'E']

/** P03's lower half: pick one tone/direction before generating the blueprint. */
export function DirectionPicker({ directions, selectedId, onSelect }: DirectionPickerProps) {
  const headingId = useId()

  return (
    <fieldset className="direction-picker" aria-labelledby={headingId}>
      <legend id={headingId} className="wizard-section-title">
        选一个方向
      </legend>
      <p className="wizard-section-subtitle">选方向不是选结局；是选气质和主要矛盾。</p>

      <div className="direction-grid">
        {directions.map((direction, index) => {
          const selected = direction.id === selectedId
          return (
            <label
              key={direction.id}
              className={selected ? 'direction-card selected' : 'direction-card'}
            >
              <input
                className="visually-hidden"
                type="radio"
                name="blueprint-direction"
                value={direction.id}
                checked={selected}
                aria-label={direction.title}
                onChange={() => onSelect(direction)}
              />
              <span className="direction-kicker">
                方向 {DIRECTION_KEYS[index] ?? index + 1}
              </span>
              <span className="direction-title">{direction.title}</span>
              <span className="direction-tone">{direction.tone}</span>
              <span className="direction-summary">{direction.summary}</span>
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}
