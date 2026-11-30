import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

// Ask the browser not to evict local quotes under storage pressure (granted silently for installed PWAs).
void navigator.storage?.persist?.().catch(() => undefined);
