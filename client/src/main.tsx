import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App.js';
import { isDv2Path } from './lib/deepLink.js';
import './themes/themes.css';
import './styles/app.css';
import './styles/mobile.css';
import './styles/timing.css';

const Dv2App = lazy(() => import('./dv2/Dv2App.js'));

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

const useDv2 = isDv2Path(window.location.pathname);

createRoot(rootEl).render(
  <StrictMode>
    {useDv2 ? (
      <Suspense fallback={null}>
        <Dv2App />
      </Suspense>
    ) : (
      <App />
    )}
  </StrictMode>,
);
