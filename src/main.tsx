import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import { glbPartsReady } from './parts/glb';
import './ui/styles.css';

const root = createRoot(document.getElementById('root')!);
root.render(
  <div style={{ height: '100vh', display: 'grid', placeItems: 'center', font: '500 14px system-ui, sans-serif', color: '#8a7a6a' }}>
    Loading parts…
  </div>,
);

// Wait for the Blender GLB parts so the first build shows the clay character (the
// procedural fallbacks are used if loading fails or takes longer than 10 s).
const timeout = new Promise<number>((resolve) => setTimeout(() => resolve(0), 10_000));
void Promise.race([glbPartsReady, timeout]).then(() => {
  root.render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
});
