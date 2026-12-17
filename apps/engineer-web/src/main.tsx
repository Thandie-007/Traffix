import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../../../shared/theme/theme.css'
import './index.css'

document.documentElement.dataset.app = 'engineer'
import App from './App.tsx'
import { AuthGate } from '../../../shared/auth'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AuthGate app="ENGINEER">
      <App />
    </AuthGate>
  </StrictMode>,
)
