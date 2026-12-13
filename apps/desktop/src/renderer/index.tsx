import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from '@novel-studio/ui'
import '@novel-studio/ui/styles/tokens.css'

const container = document.getElementById('root')

if (!container) {
  throw new Error('Renderer root element #root was not found')
}

createRoot(container).render(
  <StrictMode>
    <App />
  </StrictMode>
)
