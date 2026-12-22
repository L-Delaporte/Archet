# Lecteur de partitions : fabrication du modèle

`src/services/omr/portees.onnx` est entraîné sur des portées synthétiques (LilyPond 2.24 et Verovio),
abîmées au vol pour ressembler à des scans. Rien ici n'est embarqué dans l'application.

- `generateur/build.py <graine> <secondes> <dossier> <part LilyPond>` : portées étiquetées.
- `entrainement/train.py <données> <sortie.pt> <itérations> <lot> [reprise.pt] [pas]`, puis `export.py <entrée.pt> <sortie.onnx>`.
- `mesure/read.mts` lit de vraies pages avec le code de l'app ; `truth.py` et `compare.py` comparent
  la lecture à une édition numérique, note par note (Sitt op. 32, cahier 1, édition Mutopia).

Les chemins supposent un dossier de travail hors du dépôt (`venv/`, `lily/`, `scans/`, `data/`, `ckpt/`).
