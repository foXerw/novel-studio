import type { NovelStudioApi } from '../preload'

declare global {
  interface Window {
    novelStudio: NovelStudioApi
  }
}
