# Données de L'Archet : stockage local, sauvegarde et Google Drive

L'application n'a plus de compte ni de serveur pour les données.

- **Sur l'appareil (par défaut)** : tout est enregistré dans IndexedDB, sans compte et hors ligne.
  Au premier lancement de cette version, les données de l'ancienne version (localStorage) sont
  copiées automatiquement. L'ancienne copie n'est pas effacée.
- **Fichier de sauvegarde** : Réglages → « Exporter sauvegarde (.json) » / « Importer (.json) ».
  Les fichiers exportés par l'ancienne version sont acceptés.
- **Google Drive (facultatif)** : un fichier `larchet-sync.json` dans le dossier caché
  `appDataFolder` du Drive de l'utilisateur. Portée OAuth `drive.appdata` uniquement : l'app ne
  voit aucun autre fichier. À chaque synchro, la copie Drive et l'appareil sont fusionnés
  élément par élément (la modification ou la suppression la plus récente l'emporte).

Limites actuelles : les images d'aperçu des partitions converties et les enregistrements audio
des cours restent sur l'appareil (non synchronisés). Google limite chaque connexion à environ une
heure : ensuite, la synchro attend que l'utilisateur touche « Reconnecter et synchroniser ».

## Créer l'ID client OAuth Google (une seule fois)

1. Ouvrir <https://console.cloud.google.com/>, créer un projet (ex. « L'Archet »).
2. **API et services → Bibliothèque** : activer **Google Drive API**.
3. **API et services → Écran de consentement OAuth** (« Google Auth Platform ») :
   type **Externe**, nom de l'app, e-mail d'assistance, puis dans **Accès aux données**
   ajouter la portée `https://www.googleapis.com/auth/drive.appdata`.
   Tant que l'app est en mode **Test**, ajouter les comptes Google autorisés dans
   **Audience → Utilisateurs test**.
4. **Clients → Créer un client** : type **Application Web**.
   Dans **Origines JavaScript autorisées**, ajouter chaque adresse où l'app tourne, par exemple :
   - `https://<votre-compte>.github.io` (GitHub Pages)
   - `http://localhost:3000` et `http://localhost:5173` (développement)
   Aucune URI de redirection n'est nécessaire.
5. Copier l'**ID client** (`…apps.googleusercontent.com`). Il est public : ce n'est pas un secret.
6. Le fournir au build :
   - **GitHub Pages** : dans le dépôt, **Settings → Secrets and variables → Actions →
     onglet Variables → New repository variable**, nom `GOOGLE_CLIENT_ID`, valeur = l'ID client.
     Le workflow `pages.yml` la transmet au build (`VITE_GOOGLE_CLIENT_ID`). Relancer ensuite le
     déploiement (onglet **Actions → GitHub Pages → Run workflow**, ou un push sur `main`).
   - **En local** : `VITE_GOOGLE_CLIENT_ID=…` dans `.env.local`.

   Sans cette valeur, la carte Google Drive des Réglages indique « pas encore activée » et l'app
   fonctionne normalement en local. Pour L'Archet en ligne, l'origine à autoriser à l'étape 4
   est `https://l-delaporte.github.io` (sans `/Archet`).

`drive.appdata` n'est pas une portée « restreinte » : pour ouvrir l'app à d'autres personnes,
il suffit de publier l'écran de consentement (vérification de marque Google, sans audit de
sécurité).

## Sortir du mode Test (ouvrir la connexion Google à tous)

En mode **Test**, seuls les comptes ajoutés dans « Utilisateurs test » peuvent se connecter, et
l'autorisation expire au bout de 7 jours. La portée `drive.appdata` est classée « non sensible »
par Google : la publication ne demande pas d'audit de sécurité, seulement la vérification de la
marque (nom et logo affichés dans la fenêtre Google).

1. **Page d'accueil et règles de confidentialité** : déjà publiées avec l'app.
   - Page d'accueil : `https://l-delaporte.github.io/Archet/` (lien « Règles de confidentialité »
     en bas de page).
   - Règles de confidentialité : `https://l-delaporte.github.io/Archet/confidentialite.html`.
2. **Prouver que le domaine vous appartient** (Google Search Console,
   <https://search.google.com/search-console>) : ajouter la propriété « Préfixe de l'URL »
   `https://l-delaporte.github.io/` et choisir la méthode « Fichier HTML ». Ce fichier doit être à
   la racine du domaine, pas sous `/Archet/` : créer le dépôt public `L-Delaporte.github.io`
   (site personnel GitHub Pages), y déposer le fichier `google….html` fourni par Google, activer
   Pages sur ce dépôt, puis cliquer « Valider ». Le compte Google utilisé doit être propriétaire
   ou éditeur du projet Google Cloud « larchet ».
3. **Google Auth Platform → Branding** : nom « L'Archet », e-mail d'assistance, logo facultatif
   (`public/pwa-512x512.png` redimensionné en 120 × 120), page d'accueil et règles de
   confidentialité ci-dessus, domaine autorisé `l-delaporte.github.io`, e-mail du développeur.
4. **Audience → Publier l'application** (passage en « Production »).
5. **Centre de vérification** : lancer la vérification de la marque. Elle est souvent automatique
   (quelques minutes) ; sinon Google répond sous 2 à 3 jours ouvrés.
