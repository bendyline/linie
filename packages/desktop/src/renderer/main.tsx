import type { LinieHost } from '@bendyline/linie';
import { LinieShell } from '@bendyline/linie-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

declare global {
  interface Window {
    linieHost: LinieHost;
  }
}

const container = document.getElementById('root');
if (!container) throw new Error('index.html has no #root element');

const appInfo = await window.linieHost.getAppInfo();
createRoot(container).render(
  <StrictMode>
    <LinieShell appInfo={appInfo} />
  </StrictMode>,
);
