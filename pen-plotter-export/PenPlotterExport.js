'use strict';

/*
 * Pen Plotter Export — script pour Affinity (v3.3+)
 *
 * Exporte le document avec l'export SVG d'Affinity, sans changer les formes
 * (contours, remplissages, textes, couleurs, épaisseurs), puis corrige :
 *
 *   1. la taille : Affinity écrit width="100%" height="100%", sans unité
 *      physique. Le script écrit la vraie taille en mm (width="210mm" ...) avec
 *      un viewBox calé sur le plan de travail : chaque logiciel (Inkscape, vpype,
 *      AxiDraw, Saxi, FontHatch, LayoutHelper...) lit la même taille réelle.
 *   2. le rectangle du plan de travail : Affinity ajoute un <rect> invisible
 *      (style="fill:none;", sans contour) de la taille de chaque plan de travail.
 *      Un logiciel de traceur le dessine quand même : le script le retire.
 *   3. les épaisseurs : chaque forme est réécrite en mm, sans transformation,
 *      avec stroke-width = épaisseur réelle en mm (voir « géométrie à plat »).
 *   4. en option, un calque par stylo (couleur × épaisseur).
 */

const { Document, FileExportOptions, FileExportArea } = require('/document.js');
const { Dialog, DialogResult } = require('/dialog.js');
const { File } = require('/fs.js');
const { Application } = require('/application.js');

const MM_PER_INCH = 25.4;

// =================================================================== utilitaires

function fmt(v, decimals = 4) {
    let r = Number(v).toFixed(decimals);
    if (r.indexOf('.') >= 0) r = r.replace(/0+$/, '').replace(/\.$/, '');
    return r === '-0' ? '0' : r;
}

function isOk(result) {
    return (result?.value ?? result) == DialogResult.Ok.value;
}

function attr(attrs, name) {
    const m = new RegExp('(?:^|\\s)' + name.replace(':', '\\:') + '\\s*=\\s*("([^"]*)"|\'([^\']*)\')').exec(attrs);
    return m ? (m[2] ?? m[3]) : null;
}

function setAttr(attrs, name, value) {
    const re = new RegExp('(\\s)' + name + '\\s*=\\s*("[^"]*"|\'[^\']*\')');
    if (re.test(attrs)) return attrs.replace(re, `$1${name}="${value}"`);
    return ` ${name}="${value}"` + attrs;
}

// ---- matrices 2D [a, b, c, d, e, f] (comme SVG)

const IDENTITY = [1, 0, 0, 1, 0, 0];

function mul(m, n) {
    return [
        m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
        m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
        m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
    ];
}

function parseTransform(str) {
    let m = IDENTITY;
    if (!str) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let t;
    while ((t = re.exec(str))) {
        const v = t[2].split(/[\s,]+/).filter(s => s.length).map(Number);
        let n = IDENTITY;
        switch (t[1]) {
            case 'matrix': n = v.length == 6 ? v : IDENTITY; break;
            case 'translate': n = [1, 0, 0, 1, v[0] || 0, v[1] || 0]; break;
            case 'scale': n = [v[0], 0, 0, v.length > 1 ? v[1] : v[0], 0, 0]; break;
            case 'rotate': {
                const a = (v[0] || 0) * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
                n = [c, s, -s, c, 0, 0];
                if (v.length == 3) n = mul(mul([1, 0, 0, 1, v[1], v[2]], n), [1, 0, 0, 1, -v[1], -v[2]]);
                break;
            }
            case 'skewX': n = [1, 0, Math.tan((v[0] || 0) * Math.PI / 180), 1, 0, 0]; break;
            case 'skewY': n = [1, Math.tan((v[0] || 0) * Math.PI / 180), 0, 1, 0, 0]; break;
        }
        m = mul(m, n);
    }
    return m;
}

function boxThrough(m, x, y, w, h) {
    const pts = [[x, y], [x + w, y], [x, y + h], [x + w, y + h]]
        .map(([px, py]) => [m[0] * px + m[2] * py + m[4], m[1] * px + m[3] * py + m[5]]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys);
    return { x: x0, y: y0, width: Math.max(...xs) - x0, height: Math.max(...ys) - y0 };
}

// =================================================================== correction du SVG

// Le rectangle de plan de travail d'Affinity : <rect x y width height style="fill:none;"/>,
// sans contour ni autre attribut, premier enfant du groupe du plan de travail.
function isArtboardRect(attrs) {
    const style = (attr(attrs, 'style') || '').replace(/\s/g, '');
    if (style !== 'fill:none;' && style !== 'fill:none') return false;
    const names = (attrs.match(/[\w:-]+(?=\s*=)/g) || [])
        .filter(n => !['x', 'y', 'width', 'height', 'style'].includes(n));
    return names.length == 0;
}

/**
 * Corrige le texte SVG exporté par Affinity, sans toucher au dessin.
 *   info : { widthMm, heightMm, artboardsMm: [{ name, width, height }] }
 * Retourne { svg, widthMm, heightMm, removed }.
 */
function fixSvg(text, info) {
    const tagRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;

    const stack = [];              // { m, firstChildSeen, group }
    let root = null;
    const artboards = [];          // { name, box } dans l'espace du viewBox
    const cuts = [];               // [début, fin] des rectangles à retirer
    let t;

    while ((t = tagRe.exec(text))) {
        if (!t[2]) continue; // commentaire, doctype, instruction
        const [whole, closing, name, attrs, selfClosing] = t;
        if (closing) { stack.pop(); continue; }

        const parent = stack[stack.length - 1];
        const isFirstChild = parent ? !parent.firstChildSeen : false;
        if (parent) parent.firstChildSeen = true;

        if (name === 'svg' && !root) {
            root = { start: t.index, end: t.index + whole.length, attrs };
            if (!selfClosing) stack.push({ m: IDENTITY, firstChildSeen: false, group: null });
            continue;
        }

        const m = mul(parent ? parent.m : IDENTITY, parseTransform(attr(attrs, 'transform')));

        if (name === 'rect' && isFirstChild && parent && parent.group && isArtboardRect(attrs)) {
            const box = boxThrough(m, +attr(attrs, 'x') || 0, +attr(attrs, 'y') || 0,
                                   +attr(attrs, 'width') || 0, +attr(attrs, 'height') || 0);
            artboards.push({ name: parent.group, box });
            // retire aussi l'indentation et le retour à la ligne qui le précèdent
            let s = t.index;
            while (s > 0 && (text[s - 1] === ' ' || text[s - 1] === '\t')) s--;
            if (s > 0 && text[s - 1] === '\n') s--;
            cuts.push([s, t.index + whole.length]);
        }

        if (!selfClosing) {
            const group = name === 'g' ? (attr(attrs, 'serif:id') || attr(attrs, 'id')) : null;
            stack.push({ m, firstChildSeen: false, group });
        }
    }

    if (!root) throw new Error("Le fichier exporté n'est pas un SVG.");

    // viewBox d'origine
    let vb = (attr(root.attrs, 'viewBox') || '').split(/[\s,]+/).map(Number);
    if (vb.length != 4 || vb.some(isNaN))
        vb = [0, 0, parseFloat(attr(root.attrs, 'width')), parseFloat(attr(root.attrs, 'height'))];
    const whole = { x: vb[0], y: vb[1], width: vb[2], height: vb[3] };

    // Échelle unités SVG -> mm.
    //  - avec un plan de travail : sa largeur dans le SVG face à sa largeur réelle ;
    //  - sans : le viewBox couvre la page du document.
    let mmPerUnit, target = whole;
    const real = info.artboardsMm || [];
    if (artboards.length && real.length) {
        const ab = artboards[0];
        const match = real.find(a => a.name && a.name === ab.name) || real[0];
        mmPerUnit = match.width / ab.box.width;
        if (artboards.length == 1) target = ab.box; // la page du SVG = le plan de travail exactement
    }
    else if (info.widthPx > 0 && info.heightPx > 0) {
        // Sans plan de travail : le viewBox est la page en pixels du document,
        // arrondie au pixel entier par Affinity (2481 au lieu de 2480,3).
        // On reprend la taille exacte de la page.
        const k = Math.abs(whole.width - info.widthPx) <= 1.5 ? 1 : whole.width / info.widthPx;
        mmPerUnit = info.widthMm / (info.widthPx * k);
        target = { x: whole.x, y: whole.y, width: info.widthPx * k, height: info.heightPx * k };
    }
    else {
        mmPerUnit = info.widthMm / whole.width;
    }

    const widthMm = target.width * mmPerUnit, heightMm = target.height * mmPerUnit;

    let a = root.attrs;
    a = setAttr(a, 'width', fmt(widthMm) + 'mm');
    a = setAttr(a, 'height', fmt(heightMm) + 'mm');
    a = setAttr(a, 'viewBox', [target.x, target.y, target.width, target.height].map(v => fmt(v, 6)).join(' '));

    // reconstruction : balise racine corrigée, rectangles retirés, le reste à l'identique
    const rootTag = text.slice(root.start, root.end);
    const edits = [[root.start, root.end, rootTag.replace(root.attrs, a)], ...cuts.map(([s, e]) => [s, e, ''])]
        .sort((p, q) => p[0] - q[0]);
    let out = '', pos = 0;
    for (const [s, e, rep] of edits) { out += text.slice(pos, s) + rep; pos = e; }
    out += text.slice(pos);

    return { svg: out, widthMm, heightMm, mmPerUnit, target, removed: cuts.length };
}

// =================================================================== géométrie à plat, en mm

// Affinity écrit chaque épaisseur comme un petit stroke-width multiplié par les
// transformations des groupes parents. C'est juste d'après la norme SVG, mais
// beaucoup de logiciels de traceur lisent le stroke-width sans ces transformations
// (1 mm devient 0,35 mm, 0,35 mm devient 1,35 mm...). Le script applique donc les
// transformations aux coordonnées : chaque forme est réécrite en <path> dans un
// viewBox en mm, sans transform, et son stroke-width est l'épaisseur réelle en mm.
// Les formes restent identiques ; seule leur écriture change.

function apply(m, x, y) {
    return [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
}

function matStr(m) {
    return 'matrix(' + m.map(v => fmt(v, 6)).join(',') + ')';
}

// Arc SVG -> courbes de Bézier cubiques (≤ 90° chacune), en absolu.
function arcToCubics(x1, y1, rx, ry, phi, fa, fs, x2, y2) {
    if (x1 === x2 && y1 === y2) return [];
    rx = Math.abs(rx); ry = Math.abs(ry);
    if (!rx || !ry) return [[x1, y1, x2, y2, x2, y2]];
    const p = phi * Math.PI / 180, cp = Math.cos(p), sp = Math.sin(p);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
    const lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
    if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let k = den ? Math.sqrt(Math.max(0, num / den)) : 0;
    if (fa === fs) k = -k;
    const cxp = k * rx * y1p / ry, cyp = -k * ry * x1p / rx;
    const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    const ux = (x1p - cxp) / rx, uy = (y1p - cyp) / ry;
    const t1 = ang(1, 0, ux, uy);
    let dt = ang(ux, uy, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI;
    else if (fs && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2) - 1e-9));
    const h = dt / n, a = 4 / 3 * Math.tan(h / 4);
    const pt = t => [cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp,
                     cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp];
    const der = t => [-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp,
                      -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp];
    const out = [];
    for (let j = 0, t = t1; j < n; ++j, t += h) {
        const p1 = pt(t), p2 = pt(t + h), d1 = der(t), d2 = der(t + h);
        out.push([p1[0] + a * d1[0], p1[1] + a * d1[1], p2[0] - a * d2[0], p2[1] - a * d2[1], p2[0], p2[1]]);
    }
    out[n - 1][4] = x2; out[n - 1][5] = y2;
    return out;
}

// Attribut d -> segments absolus { c: 'M'|'L'|'C'|'Q'|'Z', p: [x, y, ...] }.
// H et V deviennent L, S et T des C et Q explicites, A des C.
function parsePath(d) {
    const s = String(d || ''), segs = [];
    let i = 0;
    const skip = () => { while (i < s.length && /[\s,]/.test(s[i])) i++; };
    const numRe = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
    const num = () => {
        skip();
        numRe.lastIndex = i;
        const m = numRe.exec(s);
        if (!m) return null;
        i = numRe.lastIndex;
        return parseFloat(m[0]);
    };
    const flag = () => { skip(); const c = s[i]; if (c === '0' || c === '1') { i++; return c === '1'; } return null; };
    const nums = n => { const v = []; for (let k = 0; k < n; ++k) { const x = num(); if (x == null) return null; v.push(x); } return v; };

    let prev = null, x = 0, y = 0, sx = 0, sy = 0, lc = null, lq = null;
    for (;;) {
        skip();
        if (i >= s.length) break;
        let c;
        if (/[A-Za-z]/.test(s[i])) c = s[i++];
        else if (prev && !/[Zz]/.test(prev)) c = prev === 'M' ? 'L' : prev === 'm' ? 'l' : prev;
        else break;
        prev = c;
        const C = c.toUpperCase(), ox = c !== C ? x : 0, oy = c !== C ? y : 0;
        let nlc = null, nlq = null;
        if (C === 'Z') {
            segs.push({ c: 'Z', p: [] }); x = sx; y = sy;
        }
        else if (C === 'M' || C === 'L') {
            const v = nums(2); if (!v) break;
            x = v[0] + ox; y = v[1] + oy;
            segs.push({ c: C, p: [x, y] });
            if (C === 'M') { sx = x; sy = y; }
        }
        else if (C === 'H') {
            const v = nums(1); if (!v) break;
            x = v[0] + ox; segs.push({ c: 'L', p: [x, y] });
        }
        else if (C === 'V') {
            const v = nums(1); if (!v) break;
            y = v[0] + oy; segs.push({ c: 'L', p: [x, y] });
        }
        else if (C === 'C' || C === 'S') {
            let x1, y1, v;
            if (C === 'C') {
                v = nums(6); if (!v) break;
                x1 = v[0] + ox; y1 = v[1] + oy; v = v.slice(2);
            }
            else {
                v = nums(4); if (!v) break;
                x1 = lc ? 2 * x - lc[0] : x; y1 = lc ? 2 * y - lc[1] : y;
            }
            const x2 = v[0] + ox, y2 = v[1] + oy;
            x = v[2] + ox; y = v[3] + oy;
            segs.push({ c: 'C', p: [x1, y1, x2, y2, x, y] });
            nlc = [x2, y2];
        }
        else if (C === 'Q' || C === 'T') {
            let x1, y1, v;
            if (C === 'Q') {
                v = nums(4); if (!v) break;
                x1 = v[0] + ox; y1 = v[1] + oy; v = v.slice(2);
            }
            else {
                v = nums(2); if (!v) break;
                x1 = lq ? 2 * x - lq[0] : x; y1 = lq ? 2 * y - lq[1] : y;
            }
            x = v[0] + ox; y = v[1] + oy;
            segs.push({ c: 'Q', p: [x1, y1, x, y] });
            nlq = [x1, y1];
        }
        else if (C === 'A') {
            const r = nums(3); if (!r) break;
            const fa = flag(), fs = flag(); if (fa == null || fs == null) break;
            const e = nums(2); if (!e) break;
            const ex = e[0] + ox, ey = e[1] + oy;
            for (const cu of arcToCubics(x, y, r[0], r[1], r[2], fa, fs, ex, ey)) segs.push({ c: 'C', p: cu });
            x = ex; y = ey;
        }
        else break;
        lc = nlc; lq = nlq;
    }
    return segs;
}

// Forme de base -> attribut d dans son propre repère (null si ce n'est pas une forme).
function shapeToD(local, attrs) {
    const n = k => parseFloat(attr(attrs, k)) || 0;
    switch (local) {
        case 'path': return attr(attrs, 'd') || '';
        case 'line': return `M${n('x1')} ${n('y1')}L${n('x2')} ${n('y2')}`;
        case 'polyline':
        case 'polygon': {
            const v = (attr(attrs, 'points') || '').trim().split(/[\s,]+/).filter(Boolean).map(Number);
            if (v.length < 2) return '';
            let d = `M${v[0]} ${v[1]}`;
            for (let k = 2; k + 1 < v.length; k += 2) d += `L${v[k]} ${v[k + 1]}`;
            return local === 'polygon' ? d + 'Z' : d;
        }
        case 'circle':
        case 'ellipse': {
            const cx = n('cx'), cy = n('cy');
            const rx = local === 'circle' ? n('r') : n('rx'), ry = local === 'circle' ? n('r') : n('ry');
            if (!(rx > 0 && ry > 0)) return '';
            return `M${cx + rx} ${cy}A${rx} ${ry} 0 1 1 ${cx - rx} ${cy}A${rx} ${ry} 0 1 1 ${cx + rx} ${cy}Z`;
        }
        case 'rect': {
            const x = n('x'), y = n('y'), w = n('width'), h = n('height');
            if (!(w > 0 && h > 0)) return '';
            const ax = attr(attrs, 'rx'), ay = attr(attrs, 'ry');
            let rx = ax != null ? parseFloat(ax) : ay != null ? parseFloat(ay) : 0;
            let ry = ay != null ? parseFloat(ay) : rx;
            rx = Math.min(Math.abs(rx) || 0, w / 2); ry = Math.min(Math.abs(ry) || 0, h / 2);
            if (!rx || !ry) return `M${x} ${y}H${x + w}V${y + h}H${x}Z`;
            return `M${x + rx} ${y}H${x + w - rx}A${rx} ${ry} 0 0 1 ${x + w} ${y + ry}V${y + h - ry}` +
                   `A${rx} ${ry} 0 0 1 ${x + w - rx} ${y + h}H${x + rx}A${rx} ${ry} 0 0 1 ${x} ${y + h - ry}` +
                   `V${y + ry}A${rx} ${ry} 0 0 1 ${x + rx} ${y}Z`;
        }
    }
    return null;
}

// d dans le repère local -> d dans le repère final (mm), par la matrice m
function flatD(d, m) {
    let out = '';
    for (const sg of parsePath(d)) {
        if (sg.c === 'Z') { out += 'Z'; continue; }
        const p = [];
        for (let k = 0; k < sg.p.length; k += 2) {
            const q = apply(m, sg.p[k], sg.p[k + 1]);
            p.push(fmt(q[0]), fmt(q[1]));
        }
        out += sg.c + p.join(' ');
    }
    return out;
}

// =================================================================== un calque par stylo

// Chaque élément dessiné est rangé dans le calque de son stylo (couleur × épaisseur
// réelle en mm), réécrit à plat en mm (voir plus haut). Les découpes (clip-path) et
// masques des groupes parents sont recréés autour de lui, eux aussi en mm.

const LEAVES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon',
                        'text', 'use', 'image', 'svg', 'foreignObject']);
const SHAPES = new Set(['path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon']);
const CONTAINERS = new Set(['g', 'a', 'switch']);

// propriétés héritées recopiées sur chaque élément (ses groupes parents ne sont plus écrits)
const INHERITED_PROPS = ['fill', 'fill-opacity', 'fill-rule', 'stroke', 'stroke-width', 'stroke-opacity',
                         'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-dasharray',
                         'stroke-dashoffset', 'clip-rule', 'color', 'visibility', 'font-family', 'font-size',
                         'font-weight', 'font-style', 'font-stretch', 'font-variant', 'letter-spacing',
                         'word-spacing', 'text-anchor', 'dominant-baseline', 'paint-order'];
// attributs de géométrie remplacés par d
const GEOMETRY_ATTRS = ['d', 'x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r',
                        'x1', 'y1', 'x2', 'y2', 'points', 'pathLength'];

const NAMED = { black: '#000000', white: '#ffffff', red: '#ff0000', green: '#008000', blue: '#0000ff',
                yellow: '#ffff00', cyan: '#00ffff', aqua: '#00ffff', magenta: '#ff00ff', fuchsia: '#ff00ff',
                gray: '#808080', grey: '#808080', orange: '#ffa500', purple: '#800080', navy: '#000080',
                lime: '#00ff00', maroon: '#800000', olive: '#808000', teal: '#008080', silver: '#c0c0c0' };

function normColour(c) {
    if (c == null) return null;
    c = String(c).trim().toLowerCase();
    if (c === '' || c === 'none' || c === 'transparent') return 'none';
    if (NAMED[c]) return NAMED[c];
    let m = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(c);
    if (m) return '#' + m[1] + m[1] + m[2] + m[2] + m[3] + m[3];
    if (/^#[0-9a-f]{6}$/.test(c)) return c;
    m = /^rgba?\(\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)\s*,\s*([\d.]+)(%?)/.exec(c);
    if (m) {
        const v = (n, pc) => Math.max(0, Math.min(255, Math.round(pc ? n * 2.55 : +n)));
        const h = n => n.toString(16).padStart(2, '0');
        return '#' + h(v(m[1], m[2])) + h(v(m[3], m[4])) + h(v(m[5], m[6]));
    }
    if (/^url\(/.test(c)) return 'dégradé';
    return c;
}

function styleMap(attrs) {
    const map = {};
    const st = attr(attrs, 'style');
    if (st) for (const decl of st.split(';')) {
        const i = decl.indexOf(':');
        if (i > 0) map[decl.slice(0, i).trim().toLowerCase()] = decl.slice(i + 1).trim();
    }
    return map;
}

function prop(node, name) {
    if (!node.style) node.style = styleMap(node.attrs);
    if (node.style[name] != null) return node.style[name];
    return attr(node.attrs, name);
}

// propriété héritée : de l'élément vers la racine
function inherited(chain, name) {
    for (let i = chain.length - 1; i >= 0; --i) {
        const v = prop(chain[i], name);
        if (v != null && v !== 'inherit') return v;
    }
    return null;
}

function lengthUnits(v) {
    const m = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)\s*([a-z%]*)/i.exec(v || '');
    if (!m) return 1;
    const n = parseFloat(m[1]);
    const u = { '': 1, px: 1, mm: 96 / 25.4, cm: 960 / 25.4, in: 96, pt: 96 / 72, pc: 16 }[m[2].toLowerCase()];
    return u == null ? n : n * u;
}

function removeAttrs(attrs, names) {
    for (const n of names)
        attrs = attrs.replace(new RegExp('\\s' + n.replace(':', '\\:') + '\\s*=\\s*("[^"]*"|\'[^\']*\')', 'g'), '');
    return attrs;
}

function urlId(v) {
    const m = /url\(\s*['"]?#([^'")\s]+)['"]?\s*\)/.exec(v || '');
    return m ? m[1] : null;
}

function parseTree(text) {
    const tagRe = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<![^>]*>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z][\w:.-]*)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>/g;
    const top = { children: [] };
    const stack = [top];
    const ids = new Map();
    let svg = null, t;
    while ((t = tagRe.exec(text))) {
        if (!t[2]) continue;
        const [whole, closing, name, attrs, selfClosing] = t;
        if (closing) {
            const n = stack.pop();
            n.end = t.index + whole.length;
            continue;
        }
        const parent = stack[stack.length - 1];
        const n = { name, attrs, open: whole, selfClosing: !!selfClosing,
                    start: t.index, end: t.index + whole.length, children: [], parent };
        parent.children.push(n);
        const id = attr(attrs, 'id');
        if (id && !ids.has(id)) ids.set(id, n);
        if (!svg && name === 'svg') svg = n;
        if (!selfClosing) stack.push(n);
    }
    if (svg) svg.ids = ids;
    return svg;
}

/**
 * Réécrit le SVG corrigé par fixSvg :
 *   - viewBox en mm, chaque forme en <path> sans transform, stroke-width en mm ;
 *   - byPen : un calque Inkscape par stylo ; sinon un seul groupe, dans l'ordre du document.
 *   target : la zone du viewBox (unités d'Affinity) ; mmPerUnit : mm par unité.
 */
function rebuild(text, target, mmPerUnit, byPen) {
    const svg = parseTree(text);
    if (!svg) return { svg: text, pens: [] };
    const ids = svg.ids;

    // repère d'Affinity -> mm, origine au coin du plan de travail
    const R = [mmPerUnit, 0, 0, mmPerUnit, -target.x * mmPerUnit, -target.y * mmPerUnit];
    const tr = n => parseTransform(attr(n.attrs, 'transform'));
    const local = n => n.name.replace(/^.*:/, '');

    const hoisted = [];          // définitions (dégradés, clip-path...) gardées telles quelles
    const leaves = [];           // { node, chain, m }

    const walk = (node, chain, m) => {
        for (const c of node.children) {
            const l = local(c);
            if (CONTAINERS.has(l)) walk(c, chain.concat([c]), mul(m, tr(c)));
            else if (LEAVES.has(l)) leaves.push({ node: c, chain: chain.concat([c]), m: mul(m, tr(c)) });
            else if (!['title', 'desc', 'metadata', 'namedview'].includes(l)) hoisted.push(c);
        }
    };
    walk(svg, [svg], R);

    // ---- définitions recréées en mm (découpes, masques, dégradés)
    const extraDefs = [];
    const made = new Map();
    let serial = 0;
    const newId = id => `${id}-mm${++serial}`;

    // dégradé en unités utilisateur : sa copie reçoit la matrice de l'élément
    const gradientFor = (id, m) => {
        const g = ids.get(id);
        if (!g || !/Gradient$/.test(g.name)) return id;
        let units = attr(g.attrs, 'gradientUnits');
        if (units == null) {
            const ref = ids.get(urlId(`url(${attr(g.attrs, 'xlink:href') || attr(g.attrs, 'href') || ''})`));
            if (ref) units = attr(ref.attrs, 'gradientUnits');
        }
        if (units !== 'userSpaceOnUse') return id;
        const key = 'g|' + id + '|' + matStr(m);
        if (made.has(key)) return made.get(key);
        const nid = newId(id);
        made.set(key, nid);
        let a = removeAttrs(g.attrs, ['id', 'gradientTransform']);
        a = ` id="${nid}" gradientTransform="${matStr(mul(m, parseTransform(attr(g.attrs, 'gradientTransform'))))}"` + a;
        extraDefs.push(`<${g.name}${a}${g.selfClosing ? '/>' : '>' + text.slice(g.start + g.open.length, g.end)}`);
        return nid;
    };

    // une forme ou un texte, réécrit en mm. m : matrice complète vers les mm.
    // Retourne le balisage, ou '' si la forme est vide.
    const writeLeaf = (node, chain, m, penMm) => {
        const l = local(node);
        const st = {};
        // style résolu : parents (sans la racine, toujours écrite) puis l'élément
        for (const p of INHERITED_PROPS) {
            const v = inherited(chain.slice(1), p);
            if (v != null) st[p] = v;
        }
        if (!node.style) node.style = styleMap(node.attrs);
        for (const [k, v] of Object.entries(node.style)) if (!INHERITED_PROPS.includes(k)) st[k] = v;
        delete st['clip-path']; delete st['mask'];

        let attrs = removeAttrs(node.attrs, ['style', 'transform', 'clip-path', 'mask', 'vector-effect', ...INHERITED_PROPS]);

        if (SHAPES.has(l)) {
            const d = flatD(shapeToD(l, node.attrs), m);
            if (!d) return '';
            const stroke = normColour(st['stroke']);
            if (stroke && stroke !== 'none') {
                const nonScaling = (st['vector-effect'] || '') === 'non-scaling-stroke';
                const scale = nonScaling ? mmPerUnit : Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
                const w = lengthUnits(st['stroke-width'] ?? '1');
                st['stroke-width'] = fmt(penMm != null ? penMm : w * scale, 4);
                if (st['stroke-dasharray'] && st['stroke-dasharray'] !== 'none')
                    st['stroke-dasharray'] = st['stroke-dasharray'].split(/[\s,]+/).filter(Boolean)
                        .map(v => fmt(lengthUnits(v) * scale, 4)).join(',');
                if (st['stroke-dashoffset'])
                    st['stroke-dashoffset'] = fmt(lengthUnits(st['stroke-dashoffset']) * scale, 4);
            }
            else {
                delete st['stroke-width']; delete st['stroke-dasharray']; delete st['stroke-dashoffset'];
            }
            delete st['vector-effect'];
            for (const p of ['fill', 'stroke']) {
                const id = urlId(st[p]);
                if (id) st[p] = `url(#${gradientFor(id, m)})`;
            }
            attrs = removeAttrs(attrs, GEOMETRY_ATTRS);
            const style = Object.entries(st).map(([k, v]) => `${k}:${v}`).join(';');
            return `<path d="${d}"${attrs}${style ? ` style="${style}"` : ''}/>`;
        }

        // texte, image, use... : gardé tel quel, avec la matrice complète
        const style = Object.entries(st).filter(([k]) => k !== 'vector-effect').map(([k, v]) => `${k}:${v}`).join(';');
        const open = `<${node.name} transform="${matStr(m)}"${attrs}${style ? ` style="${style}"` : ''}${node.selfClosing ? '/' : ''}>`;
        return open + text.slice(node.start + node.open.length, node.end);
    };

    // contenu d'une découpe ou d'un masque, réécrit en mm
    const writeContent = (node, chain, m) => {
        let out = '';
        for (const c of node.children) {
            const l = local(c), cm = mul(m, tr(c));
            if (CONTAINERS.has(l)) out += writeContent(c, chain.concat([c]), cm);
            else if (LEAVES.has(l)) out += writeLeaf(c, chain.concat([c]), cm, null);
        }
        return out;
    };

    // découpe / masque appliqué(e) sur un nœud de matrice m -> id de sa copie en mm
    const clipFor = (kind, id, m) => {
        const c = ids.get(id);
        if (!c) return null;
        const bbox = kind === 'clip-path' ? attr(c.attrs, 'clipPathUnits') === 'objectBoundingBox'
                                          : attr(c.attrs, 'maskContentUnits') === 'objectBoundingBox';
        if (bbox) return id;   // relative à la boîte de l'objet : valable telle quelle
        const key = kind + '|' + id + '|' + matStr(m);
        if (made.has(key)) return made.get(key);
        const nid = newId(id);
        made.set(key, nid);
        const cm = mul(m, tr(c));
        let a = removeAttrs(c.attrs, ['id', 'transform']);
        if (kind === 'mask' && attr(c.attrs, 'maskUnits') === 'userSpaceOnUse')
            a = removeAttrs(a, ['x', 'y', 'width', 'height', 'maskUnits']);
        extraDefs.push(`<${c.name} id="${nid}"${a}>${writeContent(c, [svg, c], cm)}</${c.name}>`);
        return nid;
    };

    // découpes et masques de la chaîne d'un élément, du plus extérieur au plus intérieur
    const wrappersOf = leaf => {
        const w = [];
        let m = R;
        for (const n of leaf.chain.slice(1)) {
            m = mul(m, tr(n));
            for (const kind of ['clip-path', 'mask']) {
                const id = urlId(prop(n, kind));
                if (!id) continue;
                const nid = clipFor(kind, id, m);
                if (nid) w.push(`<g ${kind}="url(#${nid})">`);
            }
        }
        return w;
    };

    // stylo de chaque élément
    const pens = new Map();
    for (const leaf of leaves) {
        const l = local(leaf.node);
        let key, pen;
        if (!byPen) {
            key = 'tout'; pen = { kind: 'all', label: 'dessin' };
        }
        else if (l === 'image' || l === 'foreignObject') {
            key = 'z|images'; pen = { kind: 'images', label: 'images' };
        }
        else {
            const stroke = normColour(inherited(leaf.chain, 'stroke'));
            const sOpacity = parseFloat(inherited(leaf.chain, 'stroke-opacity') ?? '1');
            const width = lengthUnits(inherited(leaf.chain, 'stroke-width') ?? '1');
            if (stroke && stroke !== 'none' && sOpacity > 0 && width > 0) {
                const m = leaf.m;
                const nonScaling = (prop(leaf.node, 'vector-effect') || '') === 'non-scaling-stroke';
                const scale = nonScaling ? mmPerUnit : Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));
                const mm = +(width * scale).toFixed(2);
                key = `a|${stroke}|${mm.toFixed(2)}`;
                pen = { kind: 'stroke', colour: stroke, mm, label: `${stroke} ${mm}mm` };
            }
            else {
                const fill = normColour(inherited(leaf.chain, 'fill') ?? '#000000');
                if (fill && fill !== 'none') {
                    key = `b|${fill}`; pen = { kind: 'fill', colour: fill, label: `remplissage ${fill}` };
                }
                else {
                    key = 'y|invisible'; pen = { kind: 'none', label: 'invisible (masqué)' };
                }
            }
        }
        if (!pens.has(key)) pens.set(key, Object.assign(pen, { leaves: [] }));
        pens.get(key).leaves.push(leaf);
    }

    // Ordre des calques : celui d'Affinity (du fond vers le dessus), d'après le
    // premier élément de chaque stylo.
    const keys = [...pens.keys()];

    const body = [];
    keys.forEach((key, i) => {
        const pen = pens.get(key);
        pen.index = i + 1;
        pen.name = `${i + 1} - ${pen.label}`;
        if (byPen) {
            // les objets invisibles (ni contour ni remplissage) restent dans le fichier,
            // dans un calque masqué : ni vpype, ni Inkscape, ni AxiDraw ne le tracent
            const hide = pen.kind === 'none' ? ' style="display:none"' : '';
            body.push(`    <g inkscape:groupmode="layer" inkscape:label="${pen.name}" id="stylo-${i + 1}"${hide}>`);
        }
        else body.push('    <g id="dessin">');
        let open = [];   // découpes / masques ouverts
        for (const leaf of pen.leaves) {
            const w = wrappersOf(leaf);
            let k = 0;
            while (k < open.length && k < w.length && open[k] === w[k]) k++;
            while (open.length > k) { open.pop(); body.push('    '.repeat(open.length + 2) + '</g>'); }
            for (let j = k; j < w.length; ++j) { body.push('    '.repeat(j + 2) + w[j]); open.push(w[j]); }
            const s = writeLeaf(leaf.node, leaf.chain, leaf.m, pen.kind === 'stroke' ? pen.mm : null);
            if (s) body.push('    '.repeat(open.length + 2) + s);
        }
        while (open.length) { open.pop(); body.push('    '.repeat(open.length + 2) + '</g>'); }
        body.push('    </g>');
    });

    // racine : viewBox en mm (width / height en mm déjà écrits par fixSvg)
    let a = setAttr(svg.attrs, 'viewBox',
        `0 0 ${fmt(target.width * mmPerUnit, 6)} ${fmt(target.height * mmPerUnit, 6)}`);
    if (byPen && !/xmlns:inkscape\s*=/.test(a))
        a = ' xmlns:inkscape="http://www.inkscape.org/namespaces/inkscape"' + a;
    const rootOpen = svg.open.replace(svg.attrs, a);

    const out = [text.slice(0, svg.start) + rootOpen];
    for (const h of hoisted) out.push('    ' + text.slice(h.start, h.end));
    if (extraDefs.length) out.push('    <defs>\n' + extraDefs.map(d => '        ' + d).join('\n') + '\n    </defs>');
    out.push(...body);
    out.push('</svg>');
    return { svg: out.join('\n') + '\n', pens: keys.map(k => pens.get(k)) };
}

// =================================================================== Affinity

function docInfo(doc) {
    const pxToMm = MM_PER_INCH / doc.dpi;
    const info = { widthMm: doc.widthPixels * pxToMm, heightMm: doc.heightPixels * pxToMm,
                   widthPx: doc.widthPixels, heightPx: doc.heightPixels, artboardsMm: [] };

    const visit = (node, depth) => {
        if (!node || depth > 4) return;
        let ab = false;
        try { ab = !!node.isArtboardEnabled; } catch (e) {}
        if (ab) {
            try {
                const r = node.artboardSpreadBaseBox || node.getExactSpreadBaseBox();
                let name = '';
                try { name = node.description || ''; } catch (e) {}
                info.artboardsMm.push({ name, width: r.width * pxToMm, height: r.height * pxToMm });
            } catch (e) {}
            return;
        }
        let c = null;
        try { c = node.firstChild; } catch (e) {}
        while (c) { visit(c, depth + 1); c = c.nextSibling; }
    };
    try { visit(doc.currentSpread, 0); } catch (e) {}
    return info;
}

// Tous les plans de travail du document (toutes les planches), avec leur nom
// et leur taille réelle en mm.
function listArtboards(doc) {
    const pxToMm = MM_PER_INCH / doc.dpi;
    const list = [];
    let spreads = [];
    try { spreads = [...doc.spreads]; } catch (e) {}
    spreads.forEach((spread, si) => {
        let abs = [];
        try { abs = spread.artboards || []; } catch (e) {}
        for (const ab of abs) {
            let enabled = true;
            try { enabled = ab.isArtboardEnabled; } catch (e) {}
            if (!enabled) continue;
            let name = '';
            try { name = ab.description || ''; } catch (e) {}
            let r = null;
            try { r = ab.spreadBaseBox || ab.baseBox; } catch (e) {}
            const n = list.length + 1;
            list.push({
                ab, name: name || `Plan de travail ${n}`,
                spread: si + 1,
                widthMm: r ? r.width * pxToMm : 0,
                heightMm: r ? r.height * pxToMm : 0,
            });
        }
    });
    return list;
}

// nom utilisable dans un nom de fichier
function safeName(s) {
    return String(s).replace(/[\/\\:*?"<>|]+/g, '-').replace(/\s+/g, ' ').trim() || 'plan';
}

function defaultOutputPath(doc) {
    let p = '';
    try { p = doc.path || ''; } catch (e) { p = ''; }
    if (p) return p.replace(/\.[^./\\]+$/, '') + '_plotter.svg';
    let title = 'export';
    try { title = (doc.title || 'export').replace(/\.[^.]+$/, ''); } catch (e) {}
    // « <Sans titre> » : caractères refusés par certains logiciels et formulaires d'envoi
    title = title.replace(/[<>:"\/\\|?*\x00-\x1f]/g, '').trim().replace(/\s+/g, '_') || 'export';
    return `${Application.userDesktopPath}/${title}_plotter.svg`;
}

// Préréglages SVG d'Affinity (leurs noms dépendent de la langue de l'application).
// Celui « pour exportation » / « for export » en premier.
function svgPresets() {
    let names = [];
    try { names = FileExportOptions.allPresetNames.filter(n => /svg/i.test(n)); } catch (e) {}
    const i = names.findIndex(n => /export/i.test(n));
    if (i > 0) names.unshift(names.splice(i, 1)[0]);
    return names.length ? names : ['SVG (for export)'];
}

// Exporte une zone avec l'export SVG d'Affinity, puis corrige le fichier.
// Retourne { path, result, pens } ou lève une erreur au message lisible.
function exportOne(doc, path, preset, area, info, byPen) {
    // 1. export SVG d'Affinity : le dessin n'est pas touché
    let records;
    try {
        records = doc.export(path, FileExportOptions.createWithPresetName(preset), area);
    }
    catch (e) {
        throw new Error("L'export SVG d'Affinity a échoué :\n" + e +
              (/PERMISSION/i.test(String(e)) ? "\n\nAutorise ce dossier dans Réglages › Exécution de scripts, puis relance." : ''));
    }
    for (const r of (records && records.all) || []) {
        if (!r.isSuccess)
            throw new Error("L'export SVG d'Affinity a échoué :\n" + (r.errorMessage || 'erreur inconnue') +
                  "\n\nVérifie que ce dossier est autorisé dans Réglages › Exécution de scripts.");
    }

    // 2. correction : taille en mm, rectangle du plan de travail retiré,
    //    puis rangement en un calque par stylo
    try {
        const result = fixSvg(File.readAll(path).toString(), info);
        // géométrie à plat en mm (épaisseurs lisibles partout), calques par stylo si demandé
        const rebuilt = rebuild(result.svg, result.target, result.mmPerUnit, byPen);
        const svg = rebuilt.svg, pens = byPen ? rebuilt.pens : null;
        const f = File.create(path, 'w');
        f.writeString(svg);
        f.close();
        return { path, result, pens };
    }
    catch (e) {
        throw new Error("Le SVG est exporté mais n'a pas pu être corrigé :\n" + path + '\n\n' + e +
              "\n\nVérifie que ce dossier est autorisé (lecture et écriture) dans Réglages › Exécution de scripts.");
    }
}

const ZONE_PAGE = 0, ZONE_SELECTION = 1, ZONE_ARTBOARDS = 2;

function main() {
    const doc = Document.current;
    if (!doc) {
        alert("Ouvre un document avant de lancer l'export.");
        return;
    }

    const artboards = listArtboards(doc);
    const manySpreads = new Set(artboards.map(a => a.spread)).size > 1;

    const dlg = Dialog.create('Export Pen Plotter (SVG mm)');
    try { dlg.initialWidth = artboards.length ? 640 : 420; dlg.isResizable = true; } catch (e) {}
    const grp = dlg.addColumn().addGroup('Export');
    const pathBox = grp.addTextBox('Chemin', defaultOutputPath(doc));
    const zones = ['Page / plan de travail', 'Sélection'];
    if (artboards.length) zones.push('Plans de travail cochés');
    const areaBox = grp.addComboBox('Zone', zones, 0);
    const presets = svgPresets();
    const presetBox = grp.addComboBox('Préréglage SVG', presets, 0);
    const penBox = grp.addCheckBox('Un calque par stylo (couleur × épaisseur)', true);

    // Choix fin des plans de travail : une case par plan de travail.
    // Cocher une case passe la zone sur « Plans de travail cochés ».
    const abBoxes = [];
    if (artboards.length) {
        const abGrp = dlg.addColumn().addGroup('Plans de travail');
        const allBox = abGrp.addCheckBox('Tous', false);
        try { allBox.isFullWidth = true; } catch (e) {}
        for (const a of artboards) {
            const label = `${a.name}  (${fmt(a.widthMm, 1)} × ${fmt(a.heightMm, 1)} mm` +
                          (manySpreads ? `, planche ${a.spread})` : ')');
            const box = abGrp.addCheckBox(label, false);
            // le libellé occupe toute la ligne : le nom n'est plus coupé
            try { box.isFullWidth = true; } catch (e) {}
            box.onValueChangedHandler = () => {
                try { if (box.value) areaBox.selectedIndex = ZONE_ARTBOARDS; } catch (e) {}
            };
            abBoxes.push(box);
        }
        allBox.onValueChangedHandler = () => {
            const v = !!allBox.value;
            for (const b of abBoxes) { try { b.value = v; } catch (e) {} }
            if (v) { try { areaBox.selectedIndex = ZONE_ARTBOARDS; } catch (e) {} }
        };
    }

    if (!isOk(dlg.runModal()))
        return;

    let path = String(pathBox.text || '').trim();
    if (!path) { alert('Indique un chemin de fichier.'); return; }
    if (!/\.svg$/i.test(path)) path += '.svg';
    const preset = presets[presetBox.selectedIndex] || presets[0];
    const zone = areaBox.selectedIndex;
    const byPen = !!penBox.value;

    // Liste des exports à faire : { path, area, info }
    const jobs = [];
    if (zone == ZONE_ARTBOARDS) {
        const chosen = artboards.filter((a, i) => !!abBoxes[i].value);
        if (!chosen.length) { alert('Coche au moins un plan de travail.'); return; }
        // un seul plan : le chemin tel quel ; plusieurs : un fichier par plan,
        // suffixé de son nom (numéroté si deux plans portent le même nom)
        const base = path.replace(/\.svg$/i, '');
        const used = new Map();
        for (const a of chosen) {
            let p = path;
            if (chosen.length > 1) {
                let n = safeName(a.name);
                const k = (used.get(n) || 0) + 1;
                used.set(n, k);
                if (k > 1) n += ` ${k}`;
                p = `${base}_${n}.svg`;
            }
            const info = docInfo(doc);
            info.artboardsMm = [{ name: a.name, width: a.widthMm, height: a.heightMm }];
            info.widthPx = info.heightPx = 0;
            jobs.push({ path: p, area: () => FileExportArea.createForArtboard(a.ab), info });
        }
    }
    else if (zone == ZONE_SELECTION) {
        const info = docInfo(doc);
        info.artboardsMm = []; info.widthPx = info.heightPx = 0;
        jobs.push({ path, area: () => FileExportArea.createForSelection(doc.selection), info });
    }
    else {
        jobs.push({ path, area: () => FileExportArea.createForCurrentPage(), info: docInfo(doc) });
    }

    const done = [];
    for (const job of jobs) {
        try {
            done.push(exportOne(doc, job.path, preset, job.area(), job.info, byPen));
        }
        catch (e) {
            alert((done.length ? `${done.length} fichier(s) exporté(s) avant l'erreur.\n\n` : '') + (e.message || e));
            return;
        }
    }

    if (done.length == 1) {
        const { path: p, result, pens } = done[0];
        alert(`Export terminé ✔\n\n${p}\n\n` +
              `Taille : ${fmt(result.widthMm, 2)} × ${fmt(result.heightMm, 2)} mm\n` +
              `Rectangle(s) de plan de travail retiré(s) : ${result.removed}` +
              (pens ? '\n\nCalques :\n' + pens.map(q => `${q.name} (${q.leaves.length})`).join('\n') : ''));
    }
    else {
        alert(`Export terminé ✔ — ${done.length} fichiers\n\n` +
              done.map(({ path: p, result, pens }) =>
                  `${p.replace(/^.*[\/\\]/, '')} : ${fmt(result.widthMm, 2)} × ${fmt(result.heightMm, 2)} mm` +
                  (pens ? `, ${pens.length} calque(s)` : '')).join('\n'));
    }
}

if (typeof __PENPLOTTER_TEST__ !== 'undefined')
    Object.assign(__PENPLOTTER_TEST__, { fixSvg, rebuild, parsePath, arcToCubics, shapeToD, flatD });
else
    main();
