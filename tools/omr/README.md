# Lecteur de partitions : fabrication du modèle

`src/services/omr/portees.onnx` est entraîné sur des portées synthétiques (LilyPond 2.24 et Verovio),
abîmées au vol pour ressembler à des scans. Rien ici n'est embarqué dans l'application.

- `generateur/build.py <graine> <secondes> <dossier> <part LilyPond>` : portées étiquetées.
- `entrainement/train.py <données> <sortie.pt> <itérations> <lot> [reprise.pt] [pas]`, puis `export.py <entrée.pt> <sortie.onnx>`.
- `mesure/read.mts` lit de vraies pages avec le code de l'app ; `truth.py` et `compare.py` comparent
  la lecture à une édition numérique, note par note (Sitt op. 32, cahier 1, édition Mutopia).

## Mesures (22 décembre 2026)

« Mesure juste » : la somme des durées lues remplit exactement la mesure. C'est un indice, pas une
preuve : une hauteur fausse ne s'y voit pas, et un manuscrit illisible paraît presque juste.

| Pages | Résultat |
| --- | --- |
| Ancienne conversion, 8 scans | 17 mesures justes sur 346 |
| 21 pages de scans, regardées pendant la mise au point | 888 sur 893 (99,4 %) |
| Les mêmes en photos simulées (perspective, flou, ombre) | 893 sur 900 (99,2 %) |
| 40 autres pages imprimées des mêmes recueils | 1564 sur 1579 (99,1 %) |
| Sitt op. 32, comparé note par note à l'édition numérique (9515 notes) | 99,77 % des hauteurs, 99,76 % hauteur et durée |
| Les accords de ces mêmes études (10) | 9 lus note pour note, 1 manqué, aucun de trop sur 9611 notes |

Les 40 pages n'ont pas servi à l'entraînement, mais des règles de `assemble.ts` ont été réglées
après les avoir lues. Le seuil des accords (`CHORD_HEAD` dans `decode.ts`) a aussi été choisi en
regardant ces pages et celles de Sitt. Aucune vraie photo n'a encore été mesurée.

Points faibles connus : cadences sans mesure (les notes sont lues, pas leur durée), passages à deux
voix, manuscrits (l'app prévient), un seul chiffrage par morceau.

Les chemins supposent un dossier de travail hors du dépôt (`venv/`, `lily/`, `scans/`, `data/`, `ckpt/`).
