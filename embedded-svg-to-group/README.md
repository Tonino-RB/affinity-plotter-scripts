# Embedded SVG → group — `EmbeddedSvgToGroup.js`

Script for Affinity 3.3 and later. Requires **File System** access, with the Desktop in the **File system access** list (see [installation](../README.md#installation)).

Affinity cannot convert an SVG placed with **File › Place…** into curves (the menu is greyed out). This script does it.

## Usage
Select one or more embedded SVGs (or a group containing some), then run the script. For each one, it:
1. extracts the original SVG from the document into a temporary file on the Desktop, reads it, then deletes it;
2. redraws every shape as Affinity curves, **at exactly the same position and size**, even if the SVG is rotated, scaled or inside a stretched group;
3. puts these curves in a group named after the file, just above the embedded SVG, inside the same parent. The SVG's `<g>` groups (and Inkscape layers) become sub-groups, with their names;
4. deletes the embedded SVG. To keep it, hidden, set `KEEP_ORIGINAL = true` at the top of the script.

## What is supported
`path` (all commands, arcs included), `rect` (rounded corners), `circle`, `ellipse`, `line`, `polyline`, `polygon`, `use`/`symbol`, nested `svg`, `transform`, `viewBox`/`preserveAspectRatio`, stroke and fill colours (attributes, `style`, simple `<style>` sheet), opacities, `fill-rule="evenodd"`, stroke width (in real mm on paper), caps and joins.

## Limitations
The final message lists them:
- text and images: skipped;
- gradients and patterns: replaced by a solid colour (the gradient's first colour);
- dashes: become a solid stroke;
- `clipPath`, masks and filters: skipped;
- compressed SVGZ: not supported.

## Undo
The script runs in several steps (creation, groups, names, deletion). Use **Edit › Undo** until the embedded SVG is back.

## Tests
Place these files with **File › Place…**, preferably in a document with artboards and a resolution other than 300 dpi, then run the script:
- [`test/embedTest.svg`](test/embedTest.svg): size in mm, rectangle, circle, ellipse, arcs, rotated group with inherited style;
- [`test/embedTest2.svg`](test/embedTest2.svg): `width="100%"`, offset `viewBox`, `<style>` sheet, `use`/`defs`, `fill-rule="evenodd"`, rounded corners, `rgb()` colours.
