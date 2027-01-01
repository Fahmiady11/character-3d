import { useEffect } from 'react';
import { editorStore, useEditor } from '../store/editorStore';
import { AnimationBar } from './AnimationBar';
import { ExportDialog } from './ExportDialog';
import { RigPanel } from './RigPanel';
import { SlotList } from './SlotList';
import { SlotPanel } from './SlotPanel';
import { Toolbar } from './Toolbar';
import { Viewport } from './Viewport';

function isTextField(t: EventTarget | null): boolean {
  if (!(t instanceof HTMLElement)) return false;
  if (t.isContentEditable || t instanceof HTMLTextAreaElement) return true;
  return t instanceof HTMLInputElement && ['text', 'number', 'search'].includes(t.type);
}

function useShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || isTextField(e.target)) return;
      const k = e.key.toLowerCase();
      if (k === 'z') {
        e.preventDefault();
        if (e.shiftKey) editorStore.getState().redo();
        else editorStore.getState().undo();
      } else if (k === 'y') {
        e.preventDefault();
        editorStore.getState().redo();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
}

function ErrorToast() {
  const error = useEditor((s) => s.error);
  if (!error) return null;
  return (
    <div className="toast" role="alert">
      {error}
      <button type="button" className="icon-btn" onClick={() => editorStore.getState().setError(null)}>×</button>
    </div>
  );
}

export function App() {
  useShortcuts();
  return (
    <div className="app">
      <Toolbar />
      <SlotList />
      <main className="viewport">
        <Viewport />
        <RigPanel />
      </main>
      <SlotPanel />
      <AnimationBar />
      <ExportDialog />
      <ErrorToast />
    </div>
  );
}
