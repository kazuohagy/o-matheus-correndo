import { createRoot } from 'react-dom/client';
import App from './App';
import { IS_TOUCH } from './TouchControls';
import './styles.css';

if (IS_TOUCH) document.documentElement.classList.add('touch-device');

createRoot(document.getElementById('root')!).render(<App />);
