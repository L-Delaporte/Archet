import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {initLocalDb} from './services/localDb.ts';
import {registerSW} from 'virtual:pwa-register';
import './index.css';

// Nouvelle version publiée : le service worker la prend aussitôt et la page se recharge,
// pour que personne ne reste bloqué sur l'ancienne interface.
registerSW({immediate: true});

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
