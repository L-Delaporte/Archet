# L'Archet — compagnon de pratique du violon

L'Archet est une application web installable (PWA) qui joue le rôle de professeur virtuel de violon. Elle analyse le jeu en temps réel dans le navigateur (justesse au hertz près, vibrato, dynamiques, articulation), propose des parcours techniques, convertit localement des partitions PDF ou photo, et rédige des comptes rendus de cours à l'aide de Gemini.

Version en ligne : <https://l-delaporte.github.io/Archet/>

Le projet a été créé avec Google AI Studio puis exporté dans ce dépôt.

## Fonctionnement

Tout se passe dans le navigateur : il n'y a ni compte, ni serveur de données.

- **Données** : enregistrées sur l'appareil (IndexedDB), utilisables hors ligne. Sauvegarde possible dans un fichier `.json` (Réglages) et synchronisation facultative avec Google Drive, voir [docs/synchro-google-drive.md](docs/synchro-google-drive.md).
- **IA (Gemini)** : chaque utilisateur colle sa propre clé API dans Réglages → Intelligence artificielle. La clé reste sur l'appareil et les appels partent directement du navigateur. Sans clé (ou hors ligne), les phrases jouées sont évaluées localement ; seuls les comptes rendus de cours rédigés par l'IA demandent une clé.
- **Partitions** : un PDF, un scan ou une photo de partition imprimée devient un morceau à travailler, sans rien envoyer. pdf.js ouvre la page (y compris les scans JBIG2 d'IMSLP), un petit modèle entraîné pour les portées de violon la lit (`src/services/omr/`, `onnxruntime-web`), puis l'éditeur montre l'original à côté de la lecture et signale les mesures à vérifier. Le lecteur, environ 20 Mo, se télécharge à la première conversion et reste sur l'appareil. Fabrication du modèle : [tools/omr](tools/omr/README.md). Il lit la portée du violon d'une partition avec piano ; il ne lit pas les manuscrits et ne garde qu'un chiffrage par morceau. Les doubles cordes et les accords sont affichés et joués, mais le micro du Studio ne les note pas : il n'entend qu'une note à la fois.
- **Mode pupitre** : le téléphone pilote une tablette en WebRTC direct sur le Wi-Fi local, jumelés par deux QR codes, sans serveur.

## Stack

- **Front-end** : React 19, Vite, Tailwind CSS, `vite-plugin-pwa`
- **Serveur de développement** : Express (`server.ts`), qui sert l'application (Vite en développement, `dist/` en production) et une route `/api/health`
- **Hébergement** : GitHub Pages (site statique)

## Installation

Prérequis : Node.js 22 ou plus récent. Les dépendances s'installent avec [bun](https://bun.sh) (`bun.lock`) ; `npm install` échoue sur un conflit de version d'esbuild.

```bash
npx --yes bun install
cp .env.example .env.local   # facultatif, voir ci-dessous
npm run dev                  # http://localhost:3000
```

Autres commandes :

| Commande | Effet |
| --- | --- |
| `npm test` | Lance les tests (Vitest) |
| `npm run lint` | Vérifie les types TypeScript |
| `npm run build` | Construit le front-end dans `dist/` (`BASE_PATH=/Archet/` pour le chemin de GitHub Pages) |
| `NODE_ENV=production npm start` | Lance le serveur Express qui sert `dist/` |

## Variables d'environnement

À placer dans `.env.local` (ignoré par git). Aucune n'est obligatoire.

| Variable | Rôle |
| --- | --- |
| `VITE_GOOGLE_CLIENT_ID` | ID client OAuth Google (public) pour la synchro Google Drive. Vide : la synchro est désactivée. Création : [docs/synchro-google-drive.md](docs/synchro-google-drive.md). |
| `PORT` | Port du serveur (3000 par défaut). |
| `DISABLE_HMR` | Mettre `true` pour désactiver le rechargement à chaud en développement. |

La clé Gemini n'est plus lue côté serveur : elle se saisit dans l'app.

## Publication

`main` est la version stable : chaque push la publie sur GitHub Pages (`.github/workflows/pages.yml`), après vérification des types et des tests. Si l'un échoue, le site garde sa version précédente. La version suivante se prépare en local, sur la branche `suivante`. Pour la synchro Drive en ligne, l'ID client se règle dans la variable de dépôt `GOOGLE_CLIENT_ID` (Settings → Secrets and variables → Actions → Variables).
