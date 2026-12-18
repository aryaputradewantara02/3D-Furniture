import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import Library from './App.tsx'
import App from './app/App.tsx'

// Default: dashboard InCAD (router hash di app/). Contoh komponen library tetap di #library.
const Root = location.hash === '#library' ? Library : App

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
)
