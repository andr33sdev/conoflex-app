import './authFetch.js'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import Actualizacion from './Actualizacion.jsx'

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <App />
    <Actualizacion />
  </StrictMode>,
)
