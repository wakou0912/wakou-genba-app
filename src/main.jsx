import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.jsx'
import UpdateGate from './UpdateGate.jsx'

createRoot(document.getElementById('root')).render(<UpdateGate><App /></UpdateGate>)
