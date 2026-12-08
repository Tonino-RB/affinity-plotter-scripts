'use strict';
// Crée un document de test où la déformation vient d'un GROUPE parent :
//   un groupe étiré 3× en largeur contient une ligne et un carré de 0.5 mm.
// Dans Affinity ils affichent 0.5 mm, mais l'export les sort plus épais en largeur.
// Lance ensuite PenPlotterPreview.js : ils doivent apparaître dans le stylo « déformé ».
// Puis lance test/checkStroke.js pour lire la vraie épaisseur sur le papier.
const { BlendMode } = require('affinity:common');
const { SVG11 } = require('/colours.js');
const { Document, NewDocumentOptions } = require('/document.js');
const { FillDescriptor } = require('/fills.js');
const { Curve, CurveBuilder, PolyCurve, Rectangle, Transform } = require('/geometry.js');
const { LineStyleDescriptor } = require('/linestyle.js');
const { PolyCurveNodeDefinition } = require('/nodes.js');
const { DocumentCommand } = require('/commands.js');
const { Selection } = require('/selections.js');
const { UnitType } = require('/units.js');

const DPI = 300;
const mm = v => v * DPI / 25.4;

const opts = NewDocumentOptions.createDefault();
opts.units = UnitType.Millimetre;
opts.dpi = DPI;
opts.width = 210;
opts.height = 297;
opts.createArtboard = false;
const doc = Document.create(opts);

function add(curve, weightMm, colour) {
    const poly = PolyCurve.create();
    poly.addCurve(curve);
    const none = FillDescriptor.createNone();
    const line = FillDescriptor.createSolid(colour, BlendMode.Normal);
    doc.addNode(PolyCurveNodeDefinition.create(poly, none, line, LineStyleDescriptor.createDefault(mm(weightMm)), none));
}
add(CurveBuilder.create().beginXY(mm(10), mm(20)).lineToXY(mm(50), mm(20)).createCurve(), 0.5, SVG11.black);
add(Curve.createRectangle(new Rectangle(mm(10), mm(40), mm(20), mm(20))), 0.5, SVG11.black);

// groupe les deux objets puis étire le groupe 3× en largeur
const leaves = [];
(function visit(n) { if (!n) return; let c = n.firstChild; if (c) { while (c) { visit(c); c = c.nextSibling; } return; } if (n.isPolyCurveNode) leaves.push(n); })(doc.currentSpread);
doc.executeCommand(DocumentCommand.createGroupNodes(Selection.create(doc, leaves)));
const group = leaves[0].parent;
doc.executeCommand(DocumentCommand.createTransform(Selection.create(doc, group),
    Transform.createTranslate(mm(10), 0).multiply(Transform.createScale(3, 1)).multiply(Transform.createTranslate(-mm(10), 0))));
doc.selection = Selection.createEmpty(doc);
console.log(`groupe étiré : ${leaves.length} objets, parent = ${Object.prototype.toString.call(group).slice(8, -1)}`);
