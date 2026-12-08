# SVG incorporé → groupe — `EmbeddedSvgToGroup.js`

Script pour Affinity 3.3 et versions suivantes. Autorisation requise : **Système de fichiers**, avec le Bureau dans la liste **Accès au système de fichiers** (voir [l'installation](../README.md#installation)).

Affinity ne sait pas convertir en courbes un SVG placé avec **Fichier › Insérer…** (menu grisé). Ce script le fait.

## Utilisation
Sélectionne un ou plusieurs SVG incorporés (ou un groupe qui en contient), puis lance le script. Pour chacun :
1. il extrait le SVG d'origine du document dans un fichier temporaire sur le Bureau, le lit, puis l'efface ;
2. il redessine chaque forme en courbes Affinity, **exactement à la même place et à la même taille**, même si le SVG est tourné, agrandi ou dans un groupe étiré ;
3. il range ces courbes dans un groupe nommé comme le fichier, juste au-dessus du SVG incorporé, à l'intérieur du même parent. Les groupes `<g>` du SVG (et les calques Inkscape) deviennent des sous-groupes, avec leur nom ;
4. il supprime le SVG incorporé. Pour le garder, masqué, mets `KEEP_ORIGINAL = true` en haut du script.

## Ce qui est repris
`path` (toutes les commandes, arcs compris), `rect` (coins arrondis), `circle`, `ellipse`, `line`, `polyline`, `polygon`, `use`/`symbol`, `svg` imbriqués, `transform`, `viewBox`/`preserveAspectRatio`, couleurs de contour et de remplissage (attributs, `style`, feuille `<style>` simple), opacités, `fill-rule="evenodd"`, épaisseur du trait (en mm réels sur le papier), bouts et jointures.

## Limites
Le message final les signale :
- textes et images : ignorés ;
- dégradés et motifs : remplacés par une couleur unie (la première couleur du dégradé) ;
- pointillés : deviennent un trait plein ;
- `clipPath`, masques et filtres : ignorés ;
- SVGZ compressé : non pris en charge.

## Annuler
Le script fait plusieurs étapes (création, groupes, noms, suppression). Fais **Édition › Annuler** jusqu'à retrouver le SVG incorporé.

## Tests
Place ces fichiers avec **Fichier › Insérer…**, de préférence dans un document à plans de travail et à une résolution autre que 300 dpi, puis lance le script :
- [`test/embedTest.svg`](test/embedTest.svg) : taille en mm, rectangle, cercle, ellipse, arcs, groupe tourné avec style hérité ;
- [`test/embedTest2.svg`](test/embedTest2.svg) : `width="100%"`, `viewBox` décalé, feuille `<style>`, `use`/`defs`, `fill-rule="evenodd"`, coins arrondis, couleurs `rgb()`.
