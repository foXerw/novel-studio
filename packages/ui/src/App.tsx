import { APP_NAME } from '@novel-studio/core'

export function App() {
  return (
    <main
      style={{
        minHeight: '100vh',
        display: 'grid',
        placeItems: 'center',
        background: 'var(--bg)',
        color: 'var(--ink)',
        fontFamily: 'var(--font-ui)'
      }}
    >
      <section style={{ textAlign: 'center' }}>
        <h1 style={{ margin: 0, fontSize: 32, fontWeight: 600, letterSpacing: '0.02em' }}>
          {APP_NAME}
        </h1>
        <p style={{ margin: '10px 0 0', color: 'var(--ink-muted)', fontSize: 14 }}>M1 地基</p>
      </section>
    </main>
  )
}
