import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { ProjectManifestSchema, newId, type ProjectManifest } from '@novel-studio/core'

/** Files and folders that make up a project folder (`docs/02-data-model.md` §2). */
export const PROJECT_MANIFEST_FILE = 'project.json'
export const PROJECT_DB_FILE = 'project.db'
export const TRASH_DIR_NAME = '.trash'
export const PROJECT_SUBDIRECTORIES = ['assets', 'exports', 'backups'] as const

const ILLEGAL_PUNCTUATION = '<>:"/\\|?*'
const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i
const MAX_FOLDER_NAME_LENGTH = 80

function isIllegalCharacter(character: string): boolean {
  const code = character.codePointAt(0) ?? 0
  return (
    ILLEGAL_PUNCTUATION.includes(character) ||
    code <= 0x1f ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0xd800 && code <= 0xdfff)
  )
}

/**
 * Turns a human title into a folder name that is safe on Windows, macOS, and
 * Linux. Chinese characters are kept; illegal characters, control characters,
 * and trailing dots/spaces are removed. Reserved device names are prefixed so
 * the result is never `CON`, `PRN`, `NUL`, `COM1`, etc.
 */
export function sanitizeFolderName(title: string): string {
  let name = ''
  for (const character of title.normalize('NFC')) {
    name += isIllegalCharacter(character) ? '-' : character
  }
  name = name.replace(/-{2,}/g, '-')
  name = name.replace(/^[\s.-]+|[\s.-]+$/g, '')

  const characters = Array.from(name)
  if (characters.length > MAX_FOLDER_NAME_LENGTH) {
    name = characters
      .slice(0, MAX_FOLDER_NAME_LENGTH)
      .join('')
      .replace(/[\s.-]+$/g, '')
  }

  if (name.length === 0) {
    return 'project'
  }
  if (WINDOWS_RESERVED_NAMES.test(name) || WINDOWS_RESERVED_NAMES.test(name.split('.')[0])) {
    name = `_${name}`
  }
  return name
}

/**
 * Project folder name: sanitized title plus the first eight UUID characters.
 * The suffix keeps folders unique even when different titles sanitize alike.
 */
export function makeProjectFolderName(title: string, id: string): string {
  return `${sanitizeFolderName(title)}-${id.slice(0, 8)}`
}

/**
 * Canonical location of a deleted project's folder inside the workspace trash.
 *
 * The library row's `folder_path` is rewritten to this path on delete, so
 * restore/scan/backup code can always trust `folder_path` to point at the real
 * folder even though the folder is no longer in the workspace root.
 */
export function trashPath(workspaceDir: string, projectId: string): string {
  return join(workspaceDir, TRASH_DIR_NAME, projectId)
}

function manifestPath(projectDir: string): string {
  return join(projectDir, PROJECT_MANIFEST_FILE)
}

/**
 * Writes `project.json` atomically (same-directory temp file + rename) and
 * returns the exact serialized text so callers can hash what was written.
 */
export function writeProjectManifest(projectDir: string, manifest: ProjectManifest): string {
  const serialized = `${JSON.stringify(manifest, null, 2)}\n`
  const target = manifestPath(projectDir)
  const temp = join(projectDir, `.${PROJECT_MANIFEST_FILE}.${process.pid}.${newId()}.tmp`)

  try {
    writeFileSync(temp, serialized, 'utf8')
    renameSync(temp, target)
  } catch (error) {
    rmSync(temp, { force: true })
    throw error
  }

  return serialized
}

/** Reads and validates `project.json`. Corrupt manifests throw instead of guessing. */
export function readProjectManifest(projectDir: string): ProjectManifest {
  const parsed: unknown = JSON.parse(readFileSync(manifestPath(projectDir), 'utf8'))
  return ProjectManifestSchema.parse(parsed)
}
