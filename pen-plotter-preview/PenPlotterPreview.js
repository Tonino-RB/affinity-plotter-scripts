'use strict';

/*
 * Pen Plotter Preview — script pour Affinity (v3.3+)
 *
 * Montre, avant l'export, dans quels calques « stylo » (couleur × épaisseur réelle
 * sur le papier) chaque objet du plan de travail ira :
 *
 *   - « Aperçu couleurs (5 s) » : chaque stylo prend une couleur vive pendant
 *     5 secondes, puis le dessin retrouve ses couleurs d'origine ;
 *   - « Tout sélectionner » : sélectionne tous les objets du stylo choisi ;
 *   - « ◀ Précédent » / « Suivant ▶ » : sélectionne ses objets un par un, avec
 *     leur nom et leur chemin dans le panneau Calques ;
 *   - « Appliquer » : donne à tous les objets du stylo choisi une épaisseur et
 *     une couleur, et en fait des traits simples : étirement reporté dans les
 *     nœuds (sans changer le dessin), « Mettre à l'échelle de l'objet » décoché,
 *     style Texture/pression/alignement remplacés par un trait plein centré.
 *     Une seule étape d'annulation (Édition › Annuler).
 *
 * S'il y a plusieurs plans de travail, une première fenêtre demande lequel
 * traiter (celui de la sélection est proposé, sinon « Tous ») : tout le reste ne
 * concerne alors que ce plan de travail.
 *
 * Seul « Appliquer » modifie le document.
 */

const { Document } = require('/document.js');
const { Dialog, DialogResult } = require('/dialog.js');
const { Selection } = require('/selections.js');
const { Colour } = require('/colours.js');
const { CompoundCommandBuilder, DocumentCommand } = require('/commands.js');
const { setTimeout } = require('/timers.js');
const { LineStyleDescriptor, LineType, StrokeAlignment } = require('/linestyle.js');

const PREVIEW_MS = 5000;

// couleurs d'aperçu, bien distinctes
const PALETTE = [
    { name: 'rouge', rgb: [230, 25, 75] },   { name: 'bleu', rgb: [0, 130, 200] },
    { name: 'vert', rgb: [60, 180, 75] },    { name: 'orange', rgb: [245, 130, 48] },
    { name: 'violet', rgb: [145, 30, 180] }, { name: 'cyan', rgb: [70, 200, 220] },
    { name: 'rose', rgb: [240, 50, 230] },   { name: 'jaune', rgb: [230, 200, 0] },
    { name: 'marron', rgb: [170, 110, 40] }, { name: 'marine', rgb: [0, 0, 128] },
    { name: 'olive', rgb: [128, 128, 0] },   { name: 'gris', rgb: [100, 100, 100] },
];

// =================================================================== utilitaires

function isOk(result) {
    return (result?.value ?? result) == DialogResult.Ok.value;
}

function tryGet(f, fallback = null) {
    try { const v = f(); return v === undefined ? fallback : v; } catch (e) { return fallback; }
}

function hex(fill) {
    const c = tryGet(() => fill.colour.rgba8);
    if (!c) return 'dégradé';
    const h = n => Math.round(n).toString(16).padStart(2, '0');
    return '#' + h(c.r) + h(c.g) + h(c.b);
}

// transformations Affinity : data = [a, c, tx, b, d, ty]
function lin(t) {
    const d = tryGet(() => t.data);
    if (!d) return [1, 0, 0, 1];
    return [d[0], d[3], d[1], d[4]]; // a, b, c, d
}

function mul2(m, n) {
    return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
            m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3]];
}

// échelles maxi et mini d'une matrice 2×2
function scales(m) {
    const p = (m[0] * m[0] + m[1] * m[1] + m[2] * m[2] + m[3] * m[3]) / 2;
    const q = Math.abs(m[0] * m[3] - m[1] * m[2]);
    const r = Math.sqrt(Math.max(0, p * p - q * q));
    return { max: Math.sqrt(p + r), min: Math.sqrt(Math.max(0, p - r)), mean: Math.sqrt(q) };
}

function nodeName(node) {
    let s = tryGet(() => node.description, '') || '';
    if (!s) s = String(node).replace(/^\[object (\w+?)(Node)?\]$/, '$1');
    return s;
}

function pathOf(node) {
    const names = [];
    let n = node;
    while (n && !tryGet(() => n.isSpreadNode, false)) {
        names.unshift(nodeName(n));
        n = tryGet(() => n.parent);
    }
    return names.join(' › ');
}

// =================================================================== classement

// Stylo d'un objet, comme l'export SVG le rangera.
function classify(node, dpi) {
    const pxToMm = 25.4 / dpi;
    const isText = tryGet(() => node.isTextNode, false);
    const d = tryGet(() => node.lineStyleDescriptor);
    const hasLine = d && tryGet(() => node.hasPenFill, false) && tryGet(() => node.lineWeight, 0) > 0 &&
                    String(tryGet(() => node.lineType, '')) !== 'None';

    if (hasLine) {
        const colour = hex(node.penFill);
        const weight = node.lineWeight;
        const isScale = tryGet(() => d.isScale, false);
        const m = mul2(lin(tryGet(() => node.transformInterface.domainTransform)), lin(tryGet(() => node.transform)));
        const s = scales(m);
        const mm = +((isScale ? weight * s.mean : weight) * pxToMm).toFixed(2);

        // ce que le SVG ne sait pas dessiner : Affinity exporte le trait comme une forme remplie
        const why = [];
        if (tryGet(() => d.pressure)) why.push('pression');
        const align = String(tryGet(() => d.strokeAlignment, 'Centre'));
        if (align !== 'Centre' && align !== 'Center') why.push('alignement ' + align);
        if (tryGet(() => d.frontArrowHead) || tryGet(() => d.backArrowHead)) why.push('flèches');
        const type = String(tryGet(() => node.lineType, 'Solid'));
        if (!/^(Solid|Dash)/i.test(type)) why.push('style ' + type);
        if (why.length)
            return { key: `c|${colour}`, label: `⚠ contour ${colour}`, kind: 'stroke', colour, mm,
                     note: 'tracé en double (forme remplie) : ' + why.join(', '), sort: 3 };

        // objet étiré de façon inégale sans « Mettre à l'échelle de l'objet » :
        // l'épaisseur ne peut pas rester juste dans le SVG
        if (!isScale && s.min > 0 && s.max / s.min > 1.02)
            return { key: `d|${colour}|${mm}`, label: `⚠ déformé ${colour} ${mm}mm`, kind: 'stroke', colour, mm,
                     note: `étiré ${(s.max / s.min).toFixed(2)}× : épaisseur faussée à l'export`, sort: 2 };

        return { key: `a|${colour}|${mm.toFixed(2)}`, label: `${colour} ${mm}mm`, kind: 'stroke', colour, mm,
                 note: (isScale ? `« Mettre à l'échelle de l'objet » coché : ${(weight * pxToMm).toFixed(2)}mm × ${s.mean.toFixed(2)}` : ''),
                 sort: 0 };
    }
    if (tryGet(() => node.hasBrushFill, false)) {
        const colour = hex(node.brushFillDescriptor.fill);
        return { key: `b|${colour}`, label: `remplissage ${colour}${isText ? ' (texte)' : ''}`, kind: 'fill', colour,
                 note: isText ? 'texte' : 'forme pleine sans contour', sort: 1 };
    }
    return { key: 'z|invisible', label: 'invisible', kind: 'none', note: 'ni contour ni remplissage', sort: 4 };
}

function collect(doc, root) {
    const dpi = doc.dpi;
    const groups = new Map();
    const add = (p, node) => {
        if (!groups.has(p.key)) groups.set(p.key, Object.assign(p, { nodes: [], notes: new Set() }));
        const g = groups.get(p.key);
        g.nodes.push(node);
        if (p.note) g.notes.add(p.note);
    };
    const visit = node => {
        if (!node || !tryGet(() => node.isVisible, true)) return;
        // SVG / PDF / .af placé : son contenu n'est pas lisible par le script
        if (tryGet(() => node.isEmbeddedDocumentNode, false)) {
            add({ key: 'e|doc', label: '⚠ document incorporé', kind: 'embedded', sort: 2.5,
                  note: "contenu illisible par le script : « Appliquer » les sélectionne et explique comment les rendre modifiables" }, node);
            return;
        }
        let c = tryGet(() => node.firstChild);
        if (c) {
            while (c) { visit(c); c = tryGet(() => c.nextSibling); }
            return;
        }
        if (!(tryGet(() => node.isVectorNode, false) || tryGet(() => node.isTextNode, false))) return;
        if (tryGet(() => node.isArtboardEnabled, false)) return;   // plan de travail vide
        add(classify(node, dpi), node);
    };
    visit(root || doc.currentSpread);
    const list = [...groups.values()].sort((a, b) => a.sort - b.sort || a.key.localeCompare(b.key, 'fr', { numeric: true }));
    list.forEach((g, i) => { g.index = i; g.name = `${i + 1} - ${g.label}`; });
    return list;
}

// =================================================================== aperçu couleurs

function colourPreview(doc, groups) {
    const builder = CompoundCommandBuilder.create();
    groups.forEach((g, i) => {
        const [r, gg, b] = PALETTE[i % PALETTE.length].rgb;
        const colour = Colour.createRGBA8({ r, g: gg, b, alpha: 255 });
        if (g.kind === 'embedded' || g.kind === 'none') return;
        const sel = Selection.create(doc, g.nodes);
        if (g.key.startsWith('b|'))
            builder.addCommand(DocumentCommand.createSetBrushFill(sel, colour));
        else
            builder.addCommand(DocumentCommand.createSetPenFill(sel, colour));
    });
    const before = tryGet(() => doc.history.position);
    doc.executeCommand(builder.createCommand());
    setTimeout(PREVIEW_MS, () => {
        // on annule seulement notre propre recoloriage
        if (tryGet(() => doc.history.position) === before + 1 || before == null) doc.undo();
        else alert("Le document a changé pendant l'aperçu : fais Édition › Annuler pour retrouver tes couleurs.");
    });
}

// =================================================================== appliquer épaisseur et couleur

function parseColour(text) {
    let t = String(text || '').trim().toLowerCase();
    const named = { noir: '#000000', black: '#000000', rouge: '#ff0000', red: '#ff0000', bleu: '#0000ff',
                    blue: '#0000ff', vert: '#008000', green: '#008000', blanc: '#ffffff', white: '#ffffff' };
    if (named[t]) t = named[t];
    let m = /^#?([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(t);
    if (m) t = '#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3];
    m = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/.exec(t);
    if (!m) return null;
    return { r: parseInt(m[1], 16), g: parseInt(m[2], 16), b: parseInt(m[3], 16) };
}

// Reporte tout l'étirement d'une courbe (le sien et celui de ses groupes parents)
// dans ses nœuds : le dessin ne bouge pas, et la courbe n'a plus aucune
// déformation entre elle et la page. Son trait garde alors son épaisseur à l'export.
function addUnstretch(builder, doc, node) {
    const local = node.transform;
    const dom = node.transformInterface.domainTransform;
    const global = dom.multiply(local);
    // nœuds exprimés dans l'espace de la page…
    builder.addCommand(DocumentCommand.createSetCurves(node.curvesInterface, node.polyCurve.clone().transform(global)));
    // …et transformation ramenée à l'identité vis-à-vis de la page
    builder.addCommand(DocumentCommand.createTransform(Selection.create(doc, node), global.inverted));
}

function isStretched(node) {
    const m = mul2(lin(tryGet(() => node.transformInterface.domainTransform)), lin(tryGet(() => node.transform)));
    const s = scales(m);
    return s.min > 0 && s.max / s.min > 1.02;
}

/**
 * Donne une épaisseur (mm, sur le papier) et une couleur à tous les objets d'un stylo,
 * et en fait des traits simples pour le traceur :
 *   - objets étirés : étirement reporté dans les nœuds (courbes seulement) ;
 *   - « Mettre à l'échelle de l'objet » décoché ;
 *   - style Texture (pinceau) → trait plein, pression retirée, trait centré.
 * mm ou rgb peuvent être null : l'épaisseur sur le papier ou la couleur ne changent pas.
 * Retourne un compte rendu.
 */
function applyToPen(doc, g, mm, rgb) {
    if (g.kind === 'embedded') {
        // Affinity ne sait pas développer un document incorporé (« Convertir en courbes » grisé) :
        // EmbeddedSvgToGroup.js le fait pour les SVG.
        doc.selection = Selection.create(doc, g.nodes);
        return `${g.nodes.length} document(s) incorporé(s) sélectionné(s). Rien n'a été modifié :\n` +
               "Affinity ne peut pas les convertir en objets.\n\n" +
               "Pour un SVG : ferme cette fenêtre et lance le script « EmbeddedSvgToGroup » sur la sélection. " +
               "Il le remplace par un groupe de courbes, à la même place et à la même taille.\n" +
               "Pour un PDF ou un .af : ouvre le fichier d'origine (Fichier › Ouvrir), copie tout, colle-le ici " +
               "à la même position et taille, puis supprime le document incorporé.\n\n" +
               "Relance ensuite ce script.";
    }
    const builder = CompoundCommandBuilder.create();
    const pxToMm = 25.4 / doc.dpi;
    let fixed = 0, notFixable = 0, plain = 0, arrows = 0;

    if (g.kind === 'stroke') {
        for (const node of g.nodes) {
            const d = node.lineStyleDescriptor;

            // épaisseur réelle actuelle, pour la garder si aucune n'est donnée
            const s = scales(mul2(lin(tryGet(() => node.transformInterface.domainTransform)), lin(tryGet(() => node.transform))));
            const currentPx = d.isScale ? node.lineWeight * s.mean : node.lineWeight;

            if (isStretched(node)) {
                if (tryGet(() => node.isPolyCurveNode, false)) { addUnstretch(builder, doc, node); fixed++; }
                else notFixable++;
            }

            const ls = d.lineStyle;
            ls.weight = mm != null ? mm / pxToMm : currentPx;
            const type = String(tryGet(() => ls.type, 'Solid'));
            const wasPlain = /^(Solid|Dash)/i.test(type) && !tryGet(() => d.pressure) &&
                             /^Cent/i.test(String(tryGet(() => d.strokeAlignment, 'Centre')));
            if (!/^(Solid|Dash)/i.test(type)) ls.type = LineType.Solid;
            if (!wasPlain) plain++;
            if (tryGet(() => d.frontArrowHead) || tryGet(() => d.backArrowHead)) arrows++;
            const nd = LineStyleDescriptor.create(ls, {
                frontArrow: d.frontArrowHead, backArrow: d.backArrowHead, pressure: null,
                isBehind: d.isBehind, isScale: false, strokeAlignment: StrokeAlignment.Centre });
            builder.addCommand(DocumentCommand.createSetLineStyleDescriptor(Selection.create(doc, node), nd));
        }
    }
    if (rgb) {
        const colour = Colour.createRGBA8({ r: rgb.r, g: rgb.g, b: rgb.b, alpha: 255 });
        const sel = Selection.create(doc, g.nodes);
        builder.addCommand(g.kind === 'fill' ? DocumentCommand.createSetBrushFill(sel, colour)
                                             : DocumentCommand.createSetPenFill(sel, colour));
    }
    doc.executeCommand(builder.createCommand());

    const lines = [`${g.nodes.length} objet(s) modifié(s).`];
    if (fixed) lines.push(`${fixed} objet(s) étiré(s) corrigé(s).`);
    if (plain) lines.push(`${plain} trait(s) passé(s) en trait plein (pinceau, pression ou alignement retirés).`);
    if (notFixable) lines.push(`${notFixable} forme(s) restent étirées : convertis-les en courbes (Calque › Convertir en courbes), puis relance.`);
    if (arrows) lines.push(`${arrows} trait(s) gardent leurs flèches : retire-les dans le panneau Trait si le traceur ne doit pas les dessiner.`);
    if (g.kind === 'fill' && mm != null) lines.push('Épaisseur ignorée : ce sont des formes pleines sans contour.');
    return lines.join('\n');
}

// =================================================================== plans de travail

function isArtboard(node) {
    return tryGet(() => node.isArtboardEnabled, false);
}

// plans de travail de la planche, dans l'ordre du panneau Calques
function findArtboards(spread) {
    const list = [];
    const visit = node => {
        let c = tryGet(() => node.firstChild);
        while (c) {
            if (isArtboard(c)) list.push(c);
            else visit(c);
            c = tryGet(() => c.nextSibling);
        }
    };
    visit(spread);
    return list;
}

// plan de travail qui contient l'objet (ou qui est l'objet)
function artboardOf(node) {
    let n = node;
    while (n && !tryGet(() => n.isSpreadNode, false)) {
        if (isArtboard(n)) return n;
        n = tryGet(() => n.parent);
    }
    return null;
}

/**
 * Choix du plan de travail : la fenêtre propose « Tous » et chaque plan de travail,
 * avec celui de la sélection présélectionné (sinon « Tous »).
 * Retourne { root, name } ; root null = tous. undefined si l'utilisateur annule.
 */
function chooseArtboard(doc) {
    const spread = doc.currentSpread;
    const boards = findArtboards(spread);
    if (boards.length <= 1) return { root: null, name: boards.length ? nodeName(boards[0]) : 'la planche' };

    const names = boards.map((b, i) => tryGet(() => b.description, '') || `Plan de travail ${i + 1}`);
    let preset = 0;
    const selected = tryGet(() => doc.selection.nodes.toArray(), []) || [];
    for (const n of selected) {
        const ab = artboardOf(n);
        const i = ab ? boards.findIndex(b => b.isSameNode ? b.isSameNode(ab) : b.handle === ab.handle) : -1;
        if (i >= 0) { preset = i + 1; break; }
    }

    const dlg = Dialog.create('Aperçu Pen Plotter');
    const grp = dlg.addColumn().addGroup('Portée');
    const box = grp.addComboBox('Plan de travail', ['Tous les plans de travail', ...names], preset);
    grp.addStaticText('', "L'aperçu, la sélection et « Appliquer » ne concernent que ce choix.");
    if (!isOk(dlg.runModal())) return undefined;
    const i = box.selectedIndex;
    return i > 0 ? { root: boards[i - 1], name: names[i - 1] } : { root: null, name: 'tous les plans de travail' };
}

// =================================================================== fenêtre

function main() {
    const doc = Document.current;
    if (!doc) { alert("Ouvre un document avant de lancer l'aperçu."); return; }

    const scope = chooseArtboard(doc);
    if (scope === undefined) return;

    const groups = collect(doc, scope.root);
    if (!groups.length) { alert(`Aucun objet à tracer dans ${scope.name}.`); return; }

    const dlg = Dialog.create(`Aperçu Pen Plotter — ${scope.name}`);
    const col = dlg.addColumn();

    const legend = col.addGroup("Calques à l'export");
    groups.forEach((g, i) => {
        legend.addStaticText(g.name, `${g.kind === 'embedded' || g.kind === 'none' ? 'pas d\'aperçu' : PALETTE[i % PALETTE.length].name} — ${g.nodes.length} objet(s)`);
        if (g.notes.size) legend.addStaticText('', [...g.notes].slice(0, 2).join(' ; '));
    });

    const nav = col.addGroup('Parcourir');
    const combo = nav.addComboBox('Stylo', groups.map(g => `${g.name} (${g.nodes.length})`), 0);
    const info = nav.addStaticText('Objet', '—');
    const where = nav.addStaticText('Dans', '');
    const rows = [nav.addColumnStack(), nav.addColumnStack()];
    const addButton = (r, label, handler) => {
        const btn = rows[r].addColumn().addGroup().addButton(label);
        btn.setIsFullWidth();
        btn.onClickHandler = handler;
    };

    let cursor = -1;
    const group = () => groups[combo.selectedIndex] || groups[0];
    const show = () => {
        const g = group();
        const node = g.nodes[cursor];
        doc.selection = Selection.create(doc, node);
        info.text = `${cursor + 1} / ${g.nodes.length} : ${nodeName(node)}`;
        // les deux groupes parents les plus proches, le plus proche en premier
        const parents = pathOf(tryGet(() => node.parent)).split(' › ').filter(Boolean).reverse();
        where.text = parents.slice(0, 2).join(' ‹ ') + (parents.length > 2 ? ' ‹ …' : '') || '—';
    };

    addButton(0, 'Aperçu couleurs (5 s)', () => colourPreview(doc, groups));
    addButton(0, 'Tout sélectionner', () => {
        const g = group();
        doc.selection = Selection.create(doc, g.nodes);
        cursor = -1;
        info.text = `${g.nodes.length} objet(s) sélectionné(s)`;
        where.text = '';
    });
    addButton(1, '◀ Précédent', () => {
        const n = group().nodes.length;
        cursor = cursor <= 0 ? n - 1 : cursor - 1;
        show();
    });
    addButton(1, 'Suivant ▶', () => {
        const n = group().nodes.length;
        cursor = (cursor + 1) % n;
        show();
    });
    const fix = col.addGroup(`Appliquer au stylo choisi (${scope.name})`);
    const widthBox = fix.addTextBox('Épaisseur (mm)', '');
    const colourBox = fix.addTextBox('Couleur (#hex ou noir…)', '');
    const fillBoxes = () => {
        const g = group();
        widthBox.text = g.mm != null ? String(g.mm) : '';
        colourBox.text = g.colour && g.colour.startsWith('#') ? g.colour : '';
    };
    fillBoxes();
    const applyBtn = fix.addButton('Appliquer');
    applyBtn.setIsFullWidth();
    applyBtn.onClickHandler = () => {
        const g = group();
        const wText = String(widthBox.text || '').trim().replace(',', '.');
        const mm = wText === '' ? null : parseFloat(wText);
        if (mm != null && !(mm > 0)) { alert('Épaisseur invalide : ' + widthBox.text); return; }
        const cText = String(colourBox.text || '').trim();
        const rgb = cText === '' ? null : parseColour(cText);
        if (cText !== '' && !rgb) { alert('Couleur invalide : ' + cText + '\nExemples : #000000, #f00, noir, rouge, bleu.'); return; }
        try {
            const report = applyToPen(doc, g, mm, rgb);
            alert(report + '\n\nRelance le script pour voir les calques à jour.\nÉdition › Annuler revient en arrière.');
        }
        catch (e) { alert("Impossible d'appliquer : " + e); }
    };

    combo.onValueChangedHandler = () => { cursor = -1; info.text = '—'; where.text = ''; fillBoxes(); };

    dlg.runModal();
}

main();
