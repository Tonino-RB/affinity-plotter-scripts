# Pen Plotter Preview — `PenPlotterPreview.js`

Script pour Affinity 3.3 et versions suivantes. Il n'a pas besoin de l'accès au système de fichiers. Seul le bouton **Appliquer** modifie le document.

Il montre, avant l'export avec [Pen Plotter Export](../pen-plotter-export/), dans quel calque « stylo » chaque objet du plan de travail ira. Tu peux ainsi trouver d'où vient une épaisseur inattendue.

## Choix du plan de travail
Si la planche a plusieurs plans de travail, une première fenêtre demande lequel traiter : « Tous les plans de travail » ou l'un d'eux. Celui qui contient la sélection est proposé par défaut ; sans sélection, c'est « Tous ». La liste des calques, l'aperçu couleurs, la sélection et **Appliquer** ne concernent ensuite que ce choix. Avec un seul plan de travail, cette fenêtre n'apparaît pas.

## Liste des calques
La fenêtre liste les calques, avec pour chacun sa couleur d'aperçu, son nombre d'objets et la raison d'un classement inattendu :
- **`« Mettre à l'échelle de l'objet » coché : 0.35mm × 2.83`** : le panneau Trait affiche 0,35 mm, mais l'objet est agrandi et son trait grossit avec lui. Sur le papier, il fait 1 mm.
- **`⚠ déformé`** : l'objet est étiré plus dans un sens que dans l'autre, sans « Mettre à l'échelle de l'objet ». Le SVG ne sait pas garder ce trait à la bonne épaisseur : l'export lui donne une autre épaisseur. Le bouton **Appliquer** le corrige (voir plus bas).
- **`⚠ contour`** : le trait a une pression, un alignement intérieur/extérieur, des flèches ou un style pinceau. Affinity l'exporte comme une forme remplie, que le traceur dessine en double.
- **`remplissage`** : forme pleine ou texte sans contour.

## Boutons
- **Aperçu couleurs (5 s)** : chaque calque prend sa couleur d'aperçu pendant 5 secondes, puis le dessin reprend ses couleurs. Si tu modifies le document pendant ces 5 secondes, fais **Édition › Annuler** pour retrouver tes couleurs.
- **Tout sélectionner** : sélectionne tous les objets du stylo choisi dans la liste **Stylo**.
- **◀ Précédent / Suivant ▶** : sélectionne ses objets un par un. La fenêtre affiche le nom de l'objet et ses groupes parents ; l'objet est aussi sélectionné dans le panneau Calques.
- **Appliquer** (section « Appliquer au stylo choisi ») : donne à tous les objets du stylo choisi l'**épaisseur** (en mm sur le papier) et la **couleur** indiquées, et en fait des traits simples pour le traceur. Les deux champs sont préremplis avec les valeurs actuelles du stylo ; laisse un champ vide pour garder la valeur actuelle. La couleur s'écrit `#000000`, `#f00`, `noir`, `rouge`, `bleu`, `vert` ou `blanc`.
  - **Objets étirés** : l'étirement (celui de l'objet ou celui d'un groupe parent) est reporté dans la position des nœuds. Le dessin ne bouge pas, mais l'export écrit ensuite la bonne épaisseur. Seules les courbes peuvent être corrigées ainsi : une forme (rectangle, ellipse…) doit d'abord être convertie en courbes.
  - **« Mettre à l'échelle de l'objet »** est décoché : l'épaisseur reste celle indiquée, quelle que soit la taille de l'objet.
  - **Style Texture (pinceau), pression, alignement intérieur/extérieur** : remplacés par un trait plein centré, que l'export écrit comme une simple ligne. Les pointillés et les flèches sont gardés.
  - **Documents incorporés** (SVG, PDF ou .af placés) : Affinity ne sait pas les convertir en courbes (menu grisé). Ils apparaissent dans un stylo `⚠ document incorporé` ; **Appliquer** sur ce stylo les sélectionne sans rien modifier et rappelle la marche à suivre : pour un SVG, lance [EmbeddedSvgToGroup](../embedded-svg-to-group/) ; pour un PDF ou un .af, ouvre le fichier d'origine, copie tout et colle-le à la même position et taille. Relance ensuite le script : leurs traits apparaissent dans la liste.
  - Tout se fait en une seule étape : **Édition › Annuler** revient en arrière.
  - Relance le script pour voir les calques à jour.

## Tests
- [`test/makeArtboardTestDoc.js`](test/makeArtboardTestDoc.js) : deux plans de travail (« Gauche », « Droite »), la ligne rouge de « Droite » sélectionnée. L'aperçu doit proposer « Droite » par défaut.
- [`test/makeStretchTestDoc.js`](test/makeStretchTestDoc.js) : un groupe étiré 3× en largeur contient deux traits de 0,5 mm. Ils doivent apparaître dans le stylo `⚠ déformé` ; après **Appliquer**, l'étirement retombe à 1,00.
- [`test/checkStroke.js`](test/checkStroke.js) : affiche, pour chaque trait du document, l'épaisseur réelle sur le papier, le rapport d'étirement et l'état de « Mettre à l'échelle de l'objet ».
