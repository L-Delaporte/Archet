import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import {ErrorBoundary} from './components/ErrorBoundary.tsx';
import {flushLocalDb, initLocalDb} from './services/localDb.ts';
import {startTabPresence} from './services/tabPresence.ts';
import {registerSW} from 'virtual:pwa-register';
import './index.css';

import {whenIdleApplyUpdate} from './services/appUpdate.ts';

// Nouvelle version publiée : le service worker la télécharge, puis elle s'installe (avec un
// rechargement de la page) dès que rien n'est en cours, pour ne jamais couper un cours ou
// une phrase. Personne ne reste ainsi bloqué sur l'ancienne interface.
const updateSW = registerSW({
  immediate: true,
  onNeedRefresh() {
    // Les dernières écritures sont mises sur disque avant le rechargement.
    whenIdleApplyUpdate(() => void flushLocalDb().finally(() => updateSW(true)));
  },
  onRegisteredSW(_url, registration) {
    // Vérifie régulièrement s'il y a une nouvelle version quand l'app reste ouverte.
    if (registration) {
      setInterval(() => void registration.update().catch(() => {}), 60 * 60 * 1000);
    }
  },
});

// Les données de l'appareil (IndexedDB) sont chargées avant le premier rendu.
void initLocalDb()
  .catch((err) => console.error('Stockage local indisponible', err))
  .finally(() => {
    startTabPresence();
    createRoot(document.getElementById('root')!).render(
      <ErrorBoundary>
        <App />
      </ErrorBoundary>,
    );
  });
