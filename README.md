# Affinity scripts for pen plotters

Scripts for **Affinity 3.3 and later** to prepare drawings and export them for a pen plotter (AxiDraw, vpype, Inkscape, Saxi, FontHatch, LayoutHelper…).

> The scripts' dialogs and messages are in French. This documentation quotes those labels as they appear, with a translation in parentheses.

## Plugins

| Folder | Script | What it does | File system access |
|---|---|---|---|
| [`pen-plotter-export/`](pen-plotter-export/) | `PenPlotterExport.js` | Exports an SVG sized in mm, without the artboard rectangle, with the real stroke widths and one layer per pen (colour × width). | yes |
| [`pen-plotter-preview/`](pen-plotter-preview/) | `PenPlotterPreview.js` | Shows, before export, which pen each object goes to, and fixes the width, colour and stretching of a whole pen at once. | no |
| [`embedded-svg-to-group/`](embedded-svg-to-group/) | `EmbeddedSvgToGroup.js` | Converts an embedded (placed) SVG into a group of editable curves, at the same position and size. | yes |

Each folder holds the script, its documentation (`README.md`) and its test files (`test/`).

### Suggested workflow
1. **EmbeddedSvgToGroup**: convert placed SVGs into curves.
2. **PenPlotterPreview**: check the pens and fix unexpected stroke widths.
3. **PenPlotterExport**: export the SVG for the plotter.

## Installation
The same for all three scripts.

1. In **Settings → Script Execution**:
   - tick **Enable Affinity script execution**;
   - for the scripts that need it (see the table), tick **Access the file system** and add your export folder (the Desktop, for example) to the **File system access** list.
2. Open the **Script Editor** (Window menu), click in the code area and paste the contents of the `.js` file. The "Import Scripts…" menu does not accept `.js` files.
3. If the script needs the file system, tick **File System** in the **⚙** menu next to **Run**. Each script keeps its own permissions, set when it was created.
4. Click **Save As…** to keep the script in your library.

## Repository layout
```
.
├── README.md                    ← this file
├── docs/
│   └── development.md           ← notes on Affinity's scripting API and how to test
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

## Development
The scripts in `test/` run in the Script Editor like the plugins; most of them create a test document. See [docs/development.md](docs/development.md) for verified behaviours of Affinity's API and the testing method.
