import type { LinieHost } from '@bendyline/linie';
import { LinieApp } from '@bendyline/linie-react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@bendyline/linie-react/styles.css';
import './editor-workers.ts';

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
    <LinieApp host={window.linieHost} appInfo={appInfo} />
  </StrictMode>,
);
