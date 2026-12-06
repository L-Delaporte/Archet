import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {initLocalDb} from './services/localDb.ts';
import './index.css';

// Les données de l'appareil (IndexedDB) sont chargées avant le premier rendu.
void initLocalDb()
  .catch((err) => console.error('Stockage local indisponible', err))
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>,
    );
  });
