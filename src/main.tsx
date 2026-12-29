import { createRoot } from 'react-dom/client'
import './styles/base.css'
import App from './App'
import { preloadBank } from './services/soundfont'
void preloadBank()
createRoot(document.getElementById('root')!).render(<App />)
