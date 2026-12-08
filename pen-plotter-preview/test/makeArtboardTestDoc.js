'use strict';
// Crée un document de test avec deux plans de travail :
//   « Gauche » : une ligne noire 0.3 mm
//   « Droite » : une ligne rouge 0.5 mm et un carré noir 1 mm
// La ligne rouge est sélectionnée : l'aperçu doit proposer « Droite » par défaut.
const { BlendMode } = require('affinity:common');
const { SVG11 } = require('/colours.js');
const { Document, NewDocumentOptions } = require('/document.js');
const { FillDescriptor } = require('/fills.js');
const { Curve, CurveBuilder, PolyCurve, Rectangle } = require('/geometry.js');
const { LineStyleDescriptor } = require('/linestyle.js');
const { PolyCurveNodeDefinition, ShapeNodeDefinition } = require('/nodes.js');
const { ShapeRectangle } = require('/shapes.js');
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

function addArtboard(name, x) {
    const def = ShapeNodeDefinition.createDefault();
    def.shape = ShapeRectangle.create();
    def.setBoundingRectangle(new Rectangle(mm(x), 0, mm(100), mm(100)));
    def.userDescription = name;
    doc.executeCommand(DocumentCommand.createAddArtboard(def));
}
addArtboard('Gauche', 0);
addArtboard('Droite', 120);

const boards = [];
let c = doc.currentSpread.firstChild;
while (c) { if (c.isArtboardEnabled) boards.push(c); c = c.nextSibling; }

function add(board, curve, weightMm, colour) {
    const poly = PolyCurve.create();
    poly.addCurve(curve);
    const none = FillDescriptor.createNone();
    const line = FillDescriptor.createSolid(colour, BlendMode.Normal);
    const def = PolyCurveNodeDefinition.create(poly, none, line, LineStyleDescriptor.createDefault(mm(weightMm)), none);
    doc.addNode(def, board);
}
const left = boards.find(b => b.description === 'Gauche') || boards[0];
const right = boards.find(b => b.description === 'Droite') || boards[1];
add(left, CurveBuilder.create().beginXY(mm(10), mm(10)).lineToXY(mm(90), mm(10)).createCurve(), 0.3, SVG11.black);
add(right, CurveBuilder.create().beginXY(mm(130), mm(10)).lineToXY(mm(210), mm(10)).createCurve(), 0.5, SVG11.red);
add(right, Curve.createRectangle(new Rectangle(mm(140), mm(40), mm(40), mm(40))), 1.0, SVG11.black);

// sélectionne la ligne rouge
const redLine = right.firstChild;
if (redLine) doc.selection = Selection.create(doc, redLine);
console.log('plans de travail : ' + boards.map(b => b.description).join(', '));
