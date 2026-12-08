# Pen Plotter Preview — `PenPlotterPreview.js`

Script for Affinity 3.3 and later. It does not need file system access. Only the **Appliquer** (apply) button changes the document.

Before exporting with [Pen Plotter Export](../pen-plotter-export/), it shows which "pen" layer each object on the artboard will go to, so you can find where an unexpected stroke width comes from.

## Choosing the artboard
If the spread has several artboards, a first dialog asks which one to work on: "Tous les plans de travail" (all artboards) or one of them. The artboard containing the selection is suggested by default; with no selection, it is "all". The layer list, colour preview, selection and **Appliquer** then apply only to that choice. With a single artboard, this dialog does not appear.

## Layer list
The dialog lists the layers, each with its preview colour, its number of objects and the reason for any unexpected classification:
- **`« Mettre à l'échelle de l'objet » coché : 0.35mm × 2.83`** ("Scale with object" ticked): the Stroke panel shows 0.35 mm, but the object is scaled up and its stroke grows with it. On paper it is 1 mm.
- **`⚠ déformé`** (distorted): the object is stretched more in one direction than the other, without "Scale with object". SVG cannot keep this stroke at the right width: the export gives it a different width. The **Appliquer** button fixes it (see below).
- **`⚠ contour`** (outline): the stroke has pressure, inside/outside alignment, arrowheads or a brush style. Affinity exports it as a filled shape, which the plotter draws twice.
- **`remplissage`** (fill): a solid shape or text with no stroke.

## Buttons
- **Aperçu couleurs (5 s)** (colour preview): each layer takes its preview colour for 5 seconds, then the drawing gets its colours back. If you edit the document during those 5 seconds, use **Edit › Undo** to restore your colours.
- **Tout sélectionner** (select all): selects every object of the pen chosen in the **Stylo** (pen) list.
- **◀ Précédent / Suivant ▶** (previous / next): selects its objects one at a time. The dialog shows the object's name and its parent groups; the object is also selected in the Layers panel.
- **Appliquer** (apply; "Appliquer au stylo choisi" section): gives every object of the chosen pen the **width** (in mm on paper) and **colour** entered, and turns them into simple plotter strokes. Both fields are pre-filled with the pen's current values; leave a field empty to keep the current value. Colours are written `#000000`, `#f00`, `noir`, `rouge`, `bleu`, `vert` or `blanc` (black, red, blue, green, white).
  - **Stretched objects**: the stretch (of the object or of a parent group) is baked into the node positions. The drawing does not move, but the export then writes the right width. Only curves can be fixed this way: a shape (rectangle, ellipse…) must first be converted to curves.
  - **"Scale with object"** is turned off: the width stays as entered, whatever the object's size.
  - **Texture (brush) style, pressure, inside/outside alignment**: replaced by a solid centred stroke, which the export writes as a simple line. Dashes and arrowheads are kept.
  - **Embedded documents** (placed SVG, PDF or .af): Affinity cannot convert them to curves (menu greyed out). They appear under a `⚠ document incorporé` (embedded document) pen; **Appliquer** on that pen selects them without changing anything and reminds you what to do: for an SVG, run [EmbeddedSvgToGroup](../embedded-svg-to-group/); for a PDF or .af, open the original file, copy everything and paste it at the same position and size. Then run the script again: their strokes appear in the list.
  - Everything happens in a single step: **Edit › Undo** reverts it.
  - Run the script again to see the updated layers.

## Tests
- [`test/makeArtboardTestDoc.js`](test/makeArtboardTestDoc.js): two artboards ("Gauche" and "Droite", left and right), with the red line on "Droite" selected. The preview should suggest "Droite" by default.
- [`test/makeStretchTestDoc.js`](test/makeStretchTestDoc.js): a group stretched 3× horizontally holds two 0.5 mm strokes. They should appear under the `⚠ déformé` pen; after **Appliquer**, the stretch drops to 1.00.
- [`test/checkStroke.js`](test/checkStroke.js): prints, for every stroke in the document, its real width on paper, its stretch ratio and whether "Scale with object" is on.
