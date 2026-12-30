import React from 'react';
import ReactDOM from 'react-dom/client';
import { BidDesk } from '@core/bidDesk.mjs';
import { App } from './App';
import './styles.css';

declare global {
  interface Window {
    agentMeshPage: BidDesk;
  }
}

// The one page object. The agents' tools (public/site-actions.js) and the confirmation
// dialog (public/site.js) use it too, so everything shares one receipt list.
const desk = new BidDesk();
window.agentMeshPage = desk;

// Earlier versions of this page saved the visitor's key under this name and had a button to
// delete it. That button is gone, so delete the key here.
try {
  localStorage.removeItem('agentmesh.byok.profile.v1');
} catch {
  // Storage is blocked, so nothing is saved there.
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App desk={desk} />
  </React.StrictMode>,
);
