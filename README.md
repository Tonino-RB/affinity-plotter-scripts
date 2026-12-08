# Scripts Affinity pour traceur

Scripts pour **Affinity 3.3 et versions suivantes**, pour préparer et exporter des dessins vers un traceur à stylo (AxiDraw, vpype, Inkscape, Saxi, FontHatch, LayoutHelper…).

## Les plugins

| Dossier | Script | Rôle | Système de fichiers |
|---|---|---|---|
| [`pen-plotter-export/`](pen-plotter-export/) | `PenPlotterExport.js` | Exporte un SVG en mm, sans rectangle de plan de travail, avec les vraies épaisseurs et un calque par stylo (couleur × épaisseur). | oui |
| [`pen-plotter-preview/`](pen-plotter-preview/) | `PenPlotterPreview.js` | Montre avant l'export dans quel stylo ira chaque objet, et corrige épaisseur, couleur et étirement d'un stylo entier. | non |
| [`embedded-svg-to-group/`](embedded-svg-to-group/) | `EmbeddedSvgToGroup.js` | Convertit un SVG incorporé (placé) en groupe de courbes modifiables, à la même place et à la même taille. | oui |

Chaque dossier contient le script, sa documentation (`README.md`) et ses fichiers de test (`test/`).

### Enchaînement conseillé
1. **EmbeddedSvgToGroup** : convertir les SVG placés en courbes.
2. **PenPlotterPreview** : vérifier les stylos et corriger les épaisseurs inattendues.
3. **PenPlotterExport** : exporter le SVG pour le traceur.

## Installation
Commune aux trois scripts.

1. Dans **Réglages → Exécution de scripts** :
   - coche **Activer l'exécution de scripts Affinity** ;
   - pour les scripts qui en ont besoin (voir le tableau), coche **Accéder au système de fichiers** et ajoute ton dossier d'exports (par exemple le Bureau) dans la liste **Accès au système de fichiers**.
2. Ouvre l'**Éditeur de script** (menu Fenêtre), clique dans la zone de code et colle le contenu du fichier `.js`. Le menu « Importer des scripts… » n'accepte pas les fichiers `.js`.
3. Si le script a besoin du système de fichiers, coche **Système de fichiers** dans le menu **⚙** à côté d'**Exécuter**. Chaque script garde ses propres autorisations, définies au moment où il a été créé.
4. Clique sur **Enregistrer sous…** pour garder le script dans ta bibliothèque.

## Structure du dépôt
```
.
├── README.md                    ← ce fichier
├── docs/
│   └── developpement.md         ← notes sur l'API de scripts d'Affinity et méthode de test
├── pen-plotter-export/
│   ├── PenPlotterExport.js
│   ├── README.md
│   └── test/
├── pen-plotter-preview/
│   ├── PenPlotterPreview.js
│   ├── README.md
│   └── test/
└── embedded-svg-to-group/
    ├── EmbeddedSvgToGroup.js
    ├── README.md
    └── test/
```

## Développement
Les scripts de `test/` se lancent dans l'Éditeur de script, comme les plugins : la plupart créent un document de test. Voir [docs/developpement.md](docs/developpement.md) pour les comportements vérifiés de l'API d'Affinity et la méthode de test.
