import { configureMonacoWorkers } from '@bendyline/squisq-editor-react/monaco-workers';
import EditorWorker from 'monaco-editor/esm/vs/editor/editor.worker?worker';

// Squisq hosts Monaco, but only the app's bundler can build its workers. The
// basic one finds hidden characters without slowing the window down. The others
// analyze code, which Linie does itself, so they are left out on purpose.
configureMonacoWorkers({ editor: EditorWorker });
