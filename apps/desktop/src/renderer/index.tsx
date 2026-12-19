import { App, createUiApi } from '@novel-studio/ui'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

const container = document.getElementById('root')

if (!container) {
  throw new Error('Renderer root element #root was not found')
}

const api = createUiApi(window.novelStudio.invoke, window.novelStudio.saveBeforeUnload)

createRoot(container).render(
  <StrictMode>
    <App api={api} />
  </StrictMode>
)
