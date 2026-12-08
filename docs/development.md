# Development

Notes on the Affinity 3 scripting API, verified by running probes in Affinity (French UI).

## API source
The modules (`/document.js`, `/commands.js`, `/nodes.js`…) live in `/Applications/Affinity.app/Contents/Resources/JSLib`, along with an `examples/` folder.

## Units and transforms
- `node.lineWeight` is in document pixels: mm = weight × 25.4 / `doc.dpi`.
- `lineStyleDescriptor.isScale` is the "Scale with object" option. When it is on, the width on paper is weight × √|det(domainTransform × transform)|.
- `Transform.data` is row-major: `[a, c, tx, b, d, ty]` (SVG order is `[a, b, c, d, e, f]`).
- Artboards are `ShapeNode`s with children: recurse into any node that has a `firstChild`.

## Commands
- `DocumentCommand.createTransform(sel, xf)` applies `xf` in spread space (new global = xf × old global). To reset a node's local transform, use dom × local⁻¹ × dom⁻¹.
- `createSetCurves(node.curvesInterface, pc)` takes curves in the node's local space. Both commands in one `CompoundCommandBuilder` make a single undo step.
- Stretch coming from a parent group: global = dom × local, then `setCurves(pc · global)` + `createTransform(global⁻¹)`. Verified: stretch 3.00 → 1.00, shape unchanged.
- Turning off "Scale with object": rebuild with `LineStyleDescriptor.create(lineStyle, {frontArrow, backArrow, pressure, isBehind, isScale: false, strokeAlignment})`, then `createSetLineStyleDescriptor`. Caps and joins are kept.
- Renaming: `node.userDescription = …` (one history step). There is no `description` setter.
- Node handles can go stale after grouping or inserting: find the node again by `node.nodeId` before deleting it.
- Setting `doc.selection` adds a history step ("Set active selection"): count it when undoing. `doc.undo()` exists.

## Inserting nodes
- `AddChildNodesCommandBuilder.setInsertionTarget(node)` on its own inserts **inside** the node (even an embedded document).
- `InsertionMode.Top` ignores the target and inserts into the **active** artboard.
- Working recipe: target = `node.parent` + `InsertionMode.Inside_AtFront`, then `DocumentCommand.createMoveNodes(sel, node, NodeMoveType.After, NodeChildType.Main)` (enums from `affinity:dom`) to sit just above `node`.
- Curves of a new `PolyCurveNodeDefinition` are read in **spread** coordinates whatever the parent (Affinity adds a compensating transform).

## Embedded documents (placed SVG/PDF)
- `createConvertToCurves` does nothing and "Convert to Curves" is greyed out.
- `Document.load(e.imageFilePath)` → `PERMISSION_DENIED`.
- `e.imageResourceInterface.saveOriginalFile(path)` then `File.readAll` works: this is what `EmbeddedSvgToGroup.js` uses. Mapping: SVG viewport → `e.baseBox` → `e.baseToSpreadTransform`.

## Native enums
`InsertionMode`, `WindingOrder.OddEven/NonZero`, `NodeMoveType`, `LineCap`… are function-like objects: their names are in `E.keys`. `Object.keys` and `JSON.stringify` show nothing.

## Dialogs and timers
- `setTimeout(ms, cb)` from `/timers.js` works (note the argument order).
- Buttons in a `runModal` dialog can change `doc.selection` live.

## Testing
- Always test in a document **with artboards** and at a resolution **other than 300 dpi**: a plain 300-dpi page hides coordinate-space bugs.
- The Script Editor is a floating panel, visible only while Affinity is frontmost.
- Click twice in the code before ⌘A / ⌘V, otherwise the paste lands in the document as a text frame (undo with Edit › Undo Paste).
- Copy a script from the terminal with `LC_ALL=en_US.UTF-8 pbcopy < script.js`, otherwise accented characters get garbled.
- The output pane is small: keep probe output short.
