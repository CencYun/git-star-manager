import { createRoot } from 'react-dom/client';
import type { ReactNode } from 'react';
import { UIProvider } from './provider';
import './styles/app.css';

export function mount(surface: ReactNode) {
  const root = document.getElementById('root');
  if (!root) throw new Error('Missing application root');
  createRoot(root).render(<UIProvider>{surface}</UIProvider>);
}
