# Pen Plotter Export — `PenPlotterExport.js`

Script pour Affinity 3.3 et versions suivantes. Exporte un SVG prêt pour un traceur (AxiDraw, vpype, Inkscape, Saxi, FontHatch, LayoutHelper…).

Autorisation requise : **Système de fichiers** (voir [l'installation](../README.md#installation)).

## Ce que fait le script
Il part de l'export SVG d'Affinity, puis corrige le fichier obtenu. **Les formes ne changent pas** : chaque contour, remplissage, texte, couleur et épaisseur reste le même. Seule leur écriture change (voir le point 3).

1. **La taille en mm.** Affinity écrit `width="100%" height="100%"`, sans taille réelle, et arrondit la page au pixel près. Le script écrit la taille exacte (`width="210mm" height="297mm"`) avec un `viewBox` calé sur le plan de travail ou sur la page. Inkscape, vpype, AxiDraw, Saxi, FontHatch et LayoutHelper lisent ainsi tous la même taille.
2. **Pas de rectangle au bord.** Affinity ajoute pour chaque plan de travail un `<rect style="fill:none;"/>` invisible, que le traceur dessinerait quand même. Le script le retire.
3. **Des épaisseurs lisibles partout.** Affinity écrit chaque épaisseur comme un petit `stroke-width` multiplié par les transformations des groupes parents. Beaucoup de logiciels de traceur lisent ce `stroke-width` sans les transformations : un trait de 1 mm s'affiche alors à 0,35 mm, et un trait de 0,35 mm à 1,35 mm. Le script applique donc les transformations aux coordonnées :
   - le `viewBox` est en mm (1 unité = 1 mm) ;
   - chaque forme (chemin, rectangle, cercle, ellipse, ligne, polygone) devient un `<path>` sans `transform` ;
   - son `stroke-width` est l'épaisseur réelle en mm : `stroke-width:1` pour 1 mm, `stroke-width:0.35` pour 0,35 mm ;
   - les découpes (clip-path), masques et dégradés sont recalculés en mm ;
   - les textes et les images gardent leur forme d'origine, avec une seule transformation.
4. **Un calque par stylo** (option cochée par défaut). Chaque élément est rangé dans le calque de son stylo, c'est-à-dire **couleur × épaisseur réelle sur le papier**. Ces calques sont des calques Inkscape, nommés par exemple :
   - `1 - #000000 0.3mm`
   - `2 - #ff0000 0.5mm`
   - `3 - remplissage #000000`

   Les styles hérités des groupes parents sont recopiés sur chaque élément : seul le rangement change. Sans cette option, tout le dessin va dans un seul groupe, dans l'ordre du document, avec les mêmes épaisseurs en mm.

### Détails du rangement en calques
- **Épaisseur.** Elle est mesurée sur le papier, transformations comprises, et arrondie au 0,01 mm.
- **Formes sans contour** (textes, aplats). Elles vont dans `remplissage <couleur>`, où FontHatch peut les hachurer.
- **Objets sans contour ni remplissage.** Ils restent dans le fichier, dans un calque masqué que vpype, Inkscape et AxiDraw ne tracent pas.
- **Images.** Elles vont dans un calque `images`.
- **Ordre des calques.** C'est celui du document Affinity, du fond vers le dessus. Le numéro en tête du nom sert au tracé calque par calque d'AxiDraw. vpype, LayoutHelper et Inkscape reprennent le nom tel quel.
- **Superpositions.** Quand des traits de stylos différents se chevauchent, l'ordre d'affichage à l'écran peut changer à ces endroits. Le tracé, lui, ne change pas.

## Utilisation
Lance le script. Une fenêtre te demande :
- **Chemin** : par défaut `<nom du document>_plotter.svg`, à côté du fichier .af. Si le document n'a pas encore été enregistré, le fichier va sur le Bureau.
- **Zone** : `Page / plan de travail`, `Sélection` ou, si le document a des plans de travail, `Plans de travail cochés`.
- **Plans de travail** (colonne de droite, seulement si le document en a) : une case par plan de travail, avec son nom complet et sa taille en mm, plus une case **Tous**. La fenêtre peut être agrandie. Cocher une case passe la zone sur `Plans de travail cochés`.
  - un seul plan coché : il est exporté dans le fichier indiqué par **Chemin** ;
  - plusieurs plans cochés : un fichier par plan, nommé `<chemin>_<nom du plan>.svg` (numéroté si deux plans portent le même nom).
- **Préréglage SVG** : la liste des préréglages SVG d'Affinity, avec « SVG (pour exportation) » en premier. Un préréglage que tu crées toi-même apparaît aussi dans cette liste, par exemple un préréglage avec les textes convertis en courbes.
- **Un calque par stylo (couleur × épaisseur)** : coché par défaut.

À la fin, un message donne :
- la taille en mm (pour un export de plusieurs plans de travail : la liste des fichiers avec leur taille et leur nombre de calques) ;
- le nombre de rectangles retirés ;
- la liste des calques, avec le nombre d'éléments dans chacun.

Avant l'export, [Pen Plotter Preview](../pen-plotter-preview/) montre dans quel calque chaque objet ira.

## Test
[`test/makeTestDoc.js`](test/makeTestDoc.js) crée un document A4 (300 dpi) avec des traits de 0,3, 0,5 et 1 mm et une forme remplie sans contour. Exporte-le : le SVG doit contenir trois calques de trait et un calque `remplissage`.
