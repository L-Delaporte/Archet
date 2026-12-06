# L'Archet — compagnon de pratique du violon

L'Archet est une application web installable (PWA) qui joue le rôle de professeur virtuel de violon. Elle analyse le jeu en temps réel dans le navigateur (justesse au hertz près, vibrato, dynamiques, articulation), propose des parcours techniques, convertit localement des partitions PDF ou photo, et rédige des comptes rendus de cours à l'aide de Gemini.

Le projet a été créé avec Google AI Studio puis exporté dans ce dépôt.

## Stack

- **Front-end** : React 19, Vite, Tailwind CSS, `vite-plugin-pwa`
- **Serveur** : Express (`server.ts`), qui sert l'application, expose les routes `/api/evaluate-phrase` et `/api/analyze-lesson` (appels à Gemini) et gère la synchronisation « pupitre » par WebSocket entre téléphone et tablette
- **Données** : Firebase Authentication (connexion Google) et Firestore (règles dans `firestore.rules`, spécification dans `security_spec.md`)

## Installation

Prérequis : Node.js 22 ou plus récent.

```bash
npm install
cp .env.example .env.local   # puis renseigner les variables ci-dessous
npm run dev                  # http://localhost:3000
```

Autres commandes :

| Commande | Effet |
| --- | --- |
| `npm run build` | Construit le front-end dans `dist/` |
| `NODE_ENV=production npm start` | Lance le serveur Express qui sert `dist/` |
| `npm run lint` | Vérifie les types TypeScript |

## Variables d'environnement

À placer dans `.env.local` (ignoré par git) :

| Variable | Obligatoire | Rôle |
| --- | --- | --- |
| `GEMINI_API_KEY` | Oui, pour les fonctions IA | Clé de l'API Gemini, utilisée uniquement côté serveur. À créer sur [Google AI Studio](https://aistudio.google.com/apikey). Sans elle, l'app fonctionne mais l'évaluation de phrases et l'analyse de cours renvoient une erreur. |
| `APP_URL` | Non | Héritée d'AI Studio (URL publique de l'app). Le code ne la lit pas actuellement. |
| `PORT` | Non | Port du serveur (3000 par défaut). |
| `DISABLE_HMR` | Non | Mettre `true` pour désactiver le rechargement à chaud en développement. |

## Configuration Firebase

La configuration Firebase n'est pas lue depuis les variables d'environnement : elle est dans `firebase-applet-config.json`, importé par `src/firebase.ts`. Ce fichier pointe vers le projet Firebase créé par AI Studio, avec une base Firestore nommée (`firestoreDatabaseId`).

Pour utiliser votre propre projet Firebase :

1. Créez un projet sur la [console Firebase](https://console.firebase.google.com/) et ajoutez-y une application web.
2. Activez Authentication avec le fournisseur Google, et ajoutez votre domaine (et `localhost`) aux domaines autorisés.
3. Créez une base Firestore et déployez les règles : `firebase deploy --only firestore:rules`.
4. Remplacez les valeurs de `firebase-applet-config.json` par celles de votre application web (et l'identifiant de la base Firestore si elle n'est pas `(default)`).

Les clés de configuration web Firebase ne sont pas secrètes : la sécurité repose sur les règles Firestore et sur les domaines autorisés.
