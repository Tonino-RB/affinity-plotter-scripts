'use strict';
// Affiche, pour chaque trait du document courant, l'épaisseur réelle sur le papier
// (en tenant compte des groupes parents) et le rapport d'étirement.
const { Document } = require('/document.js');
const doc = Document.current;
const out = [];
function ratio(t) {
    const d = t.data, a = d[0], c = d[1], b = d[3], e = d[4];
    const p = (a * a + b * b + c * c + e * e) / 2, q = Math.abs(a * e - c * b), r = Math.sqrt(Math.max(0, p * p - q * q));
    return { max: Math.sqrt(p + r), min: Math.sqrt(Math.max(0, p - r)) };
}
(function visit(n) {
    if (!n) return;
    let c = n.firstChild;
    if (c) { while (c) { visit(c); c = c.nextSibling; } return; }
    if (!n.isPolyCurveNode || !n.hasPenFill) return;
    const g = n.transformInterface.domainTransform.multiply(n.transform);
    const s = ratio(g), d = n.lineStyleDescriptor;
    const k = 25.4 / doc.dpi;
    const w = d.isScale ? [n.lineWeight * s.min, n.lineWeight * s.max] : [n.lineWeight, n.lineWeight];
    out.push(`${n.description || 'objet'} : ${w.map(v => (v * k).toFixed(3)).join('–')} mm sur le papier, ` +
             `étirement ${(s.max / Math.max(1e-9, s.min)).toFixed(2)}, échelle objet ${d.isScale ? 'oui' : 'non'}`);
})(doc.currentSpread);
console.log(out.join('\n') || 'aucun trait');
