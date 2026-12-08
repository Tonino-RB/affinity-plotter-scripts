'use strict';
// Crée un document A4 de test (300 dpi) avec des traits de différentes épaisseurs.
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
opts.width = 210;   // en unités du document (mm)
opts.height = 297;
opts.createArtboard = false;
const doc = Document.create(opts);

function add(curve, weightMm, filled) {
    const poly = PolyCurve.create();
    poly.addCurve(curve);
    const none = FillDescriptor.createNone();
    const fill = filled ? FillDescriptor.createSolid(SVG11.red, BlendMode.Normal) : none;
    const line = weightMm ? FillDescriptor.createSolid(SVG11.black, BlendMode.Normal) : none;
    const def = PolyCurveNodeDefinition.create(poly, fill, line, LineStyleDescriptor.createDefault(weightMm ? mm(weightMm) : 0), none);
    doc.addNode(def);
}

// ligne 0.3 mm : (20,20) -> (120,20)
add(CurveBuilder.create().beginXY(mm(20), mm(20)).lineToXY(mm(120), mm(20)).createCurve(), 0.3);
// zigzag 0.3 mm
add(CurveBuilder.create().beginXY(mm(20), mm(40)).lineToXY(mm(40), mm(60)).lineToXY(mm(60), mm(40)).lineToXY(mm(80), mm(60)).createCurve(), 0.3);
// cercle 0.5 mm : centre (100,150), rayon 30
add(Curve.createEllipse(new Rectangle(mm(70), mm(120), mm(60), mm(60))), 0.5);
// carré 1 mm : (140,200) 40x40
add(Curve.createRectangle(new Rectangle(mm(140), mm(200), mm(40), mm(40))), 1.0);
// forme remplie sans contour (doit être ignorée)
add(Curve.createRectangle(new Rectangle(mm(20), mm(250), mm(30), mm(20))), 0, true);

alert('Document de test créé');
