# Pen Plotter Export — `PenPlotterExport.js`

Script for Affinity 3.3 and later. Exports an SVG ready for a pen plotter (AxiDraw, vpype, Inkscape, Saxi, FontHatch, LayoutHelper…).

Requires: **File System** access (see [installation](../README.md#installation)).

## What the script does
It starts from Affinity's own SVG export, then fixes the resulting file. **Shapes do not change**: every outline, fill, text, colour and stroke width stays the same. Only the way they are written changes (see point 3).

1. **Size in mm.** Affinity writes `width="100%" height="100%"`, with no real size, and rounds the page to the nearest pixel. The script writes the exact size (`width="210mm" height="297mm"`) with a `viewBox` matching the artboard or the page. Inkscape, vpype, AxiDraw, Saxi, FontHatch and LayoutHelper then all read the same size.
2. **No rectangle at the edge.** For each artboard, Affinity adds an invisible `<rect style="fill:none;"/>` that the plotter would draw anyway. The script removes it.
3. **Stroke widths every tool reads correctly.** Affinity writes each width as a small `stroke-width` multiplied by the transforms of the parent groups. Many plotter tools read that `stroke-width` without the transforms: a 1 mm stroke then shows up as 0.35 mm, and a 0.35 mm stroke as 1.35 mm. So the script applies the transforms to the coordinates:
   - the `viewBox` is in mm (1 unit = 1 mm);
   - every shape (path, rectangle, circle, ellipse, line, polygon) becomes a `<path>` with no `transform`;
   - its `stroke-width` is the real width in mm: `stroke-width:1` for 1 mm, `stroke-width:0.35` for 0.35 mm;
   - clip paths, masks and gradients are recomputed in mm;
   - text and images keep their original form, with a single transform.
4. **One layer per pen** (on by default). Each element goes into the layer of its pen, i.e. **colour × real width on paper**. These are Inkscape layers, named for example:
   - `1 - #000000 0.3mm`
   - `2 - #ff0000 0.5mm`
   - `3 - remplissage #000000` (*remplissage* = fill)

   Styles inherited from parent groups are copied onto each element: only the grouping changes. With this option off, the whole drawing goes into a single group, in document order, with the same widths in mm.

### How elements are sorted into layers
- **Width.** Measured on paper, transforms included, rounded to 0.01 mm.
- **Shapes without a stroke** (text, solid fills). They go into `remplissage <colour>`, where FontHatch can hatch them.
- **Objects with neither stroke nor fill.** They stay in the file, in a hidden layer that vpype, Inkscape and AxiDraw do not plot.
- **Images.** They go into an `images` layer.
- **Layer order.** The Affinity document order, from back to front. The leading number is used by AxiDraw's layer-by-layer plotting. vpype, LayoutHelper and Inkscape keep the name as is.
- **Overlaps.** Where strokes of different pens overlap, the on-screen stacking order may change at those spots. The plot itself does not change.

## Usage
Run the script. A dialog asks for:
- **Chemin** (path): `<document name>_plotter.svg` next to the .af file by default. If the document has not been saved yet, the file goes to the Desktop.
- **Zone** (area): `Page / plan de travail` (page / artboard), `Sélection` (selection) or, if the document has artboards, `Plans de travail cochés` (ticked artboards).
- **Plans de travail** (artboards; right-hand column, only if the document has any): one checkbox per artboard, with its full name and size in mm, plus a **Tous** (all) checkbox. The dialog can be resized. Ticking a box switches the area to `Plans de travail cochés`.
  - one artboard ticked: it is exported to the file given in **Chemin**;
  - several artboards ticked: one file per artboard, named `<path>_<artboard name>.svg` (numbered if two artboards share a name).
- **Préréglage SVG** (SVG preset): Affinity's SVG presets, with "SVG (pour exportation)" (SVG for export) first. Presets you create yourself also appear, for example one with text converted to curves.
- **Un calque par stylo (couleur × épaisseur)** (one layer per pen, colour × width): on by default.

When it finishes, a message gives:
- the size in mm (for a multi-artboard export: the list of files with their size and number of layers);
- the number of rectangles removed;
- the list of layers, with the number of elements in each.

Before exporting, [Pen Plotter Preview](../pen-plotter-preview/) shows which layer each object will go to.

## Test
[`test/makeTestDoc.js`](test/makeTestDoc.js) creates an A4 document (300 dpi) with 0.3, 0.5 and 1 mm strokes and a filled shape with no stroke. Export it: the SVG should contain three stroke layers and one `remplissage` layer.
