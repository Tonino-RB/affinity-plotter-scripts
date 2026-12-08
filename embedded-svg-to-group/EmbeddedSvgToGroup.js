'use strict';
// EmbeddedSvgToGroup.js — Affinity 3.3+
// Remplace chaque SVG incorporé sélectionné (document placé) par un groupe de courbes
// modifiables, exactement à la même place et à la même taille.
// Besoin : « Accéder au système de fichiers » (le SVG d'origine est extrait sur le Bureau,
// lu, puis effacé).

const { BlendMode } = require('affinity:common');
const { NodeMoveType, NodeChildType } = require('affinity:dom');
const { Application } = require('/application.js');
const { Colour, SVG11 } = require('/colours.js');
const { DocumentCommand } = require('/commands.js');
const { AddChildNodesCommandBuilder, InsertionMode } = require('/commands.js');
const { Document } = require('/document.js');
const { FillDescriptor } = require('/fills.js');
const { File, FileSystemApi } = require('/fs.js');
const { CurveBuilder, PolyCurve } = require('/geometry.js');
const { LineStyle, LineStyleDescriptor, LineCap, LineJoin } = require('/linestyle.js');
const { PolyCurveNodeDefinition } = require('/nodes.js');
const { Selection } = require('/selections.js');
const { WindingOrder } = require('/curvesinterface.js');

// Garder le document incorporé d'origine (masqué) au lieu de le supprimer.
const KEEP_ORIGINAL = false;

// ───────────────────────── matrices SVG [a, b, c, d, e, f] ─────────────────────────
// x' = a·x + c·y + e ; y' = b·x + d·y + f
const I = [1, 0, 0, 1, 0, 0];
const mul = (m, n) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
const apply = (m, x, y) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];
const det = m => m[0] * m[3] - m[1] * m[2];
// Transform Affinity : data = [a, c, tx, b, d, ty]
const fromAff = t => { const d = t.data; return [d[0], d[3], d[1], d[4], d[2], d[5]]; };

function parseTransform(s) {
    let m = I;
    if (!s) return m;
    const re = /(matrix|translate|scale|rotate|skewX|skewY)\s*\(([^)]*)\)/g;
    let r;
    while ((r = re.exec(s))) {
        const a = nums(r[2]);
        let t = I;
        switch (r[1]) {
            case 'matrix': if (a.length === 6) t = a; break;
            case 'translate': t = [1, 0, 0, 1, a[0] || 0, a[1] || 0]; break;
            case 'scale': t = [a[0], 0, 0, a.length > 1 ? a[1] : a[0], 0, 0]; break;
            case 'rotate': {
                const k = (a[0] || 0) * Math.PI / 180, c = Math.cos(k), sn = Math.sin(k);
                t = [c, sn, -sn, c, 0, 0];
                if (a.length >= 3) t = mul(mul([1, 0, 0, 1, a[1], a[2]], t), [1, 0, 0, 1, -a[1], -a[2]]);
                break;
            }
            case 'skewX': t = [1, 0, Math.tan(a[0] * Math.PI / 180), 1, 0, 0]; break;
            case 'skewY': t = [1, Math.tan(a[0] * Math.PI / 180), 0, 1, 0, 0]; break;
        }
        m = mul(m, t);
    }
    return m;
}

function nums(s) {
    const out = [];
    const re = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g;
    let r;
    while ((r = re.exec(s || ''))) out.push(parseFloat(r[0]));
    return out;
}

// ───────────────────────── XML minimal ─────────────────────────
function decodeEntities(s) {
    return s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
        if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
        return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
    });
}

function parseXML(src) {
    const root = { name: '#root', attrs: {}, children: [], text: '' };
    const stack = [root];
    let i = 0;
    while (i < src.length) {
        const lt = src.indexOf('<', i);
        if (lt < 0) break;
        if (lt > i) stack[stack.length - 1].text += src.slice(i, lt);
        if (src.startsWith('<!--', lt)) { i = src.indexOf('-->', lt); i = i < 0 ? src.length : i + 3; continue; }
        if (src.startsWith('<![CDATA[', lt)) {
            const e = src.indexOf(']]>', lt);
            stack[stack.length - 1].text += src.slice(lt + 9, e < 0 ? src.length : e);
            i = e < 0 ? src.length : e + 3; continue;
        }
        if (src[lt + 1] === '?' || src[lt + 1] === '!') {
            // <?xml ?> ou <!DOCTYPE … [ … ]>
            let depth = 0, j = lt;
            for (; j < src.length; j++) {
                if (src[j] === '[') depth++;
                else if (src[j] === ']') depth--;
                else if (src[j] === '>' && depth <= 0) break;
            }
            i = j + 1; continue;
        }
        // balise : trouver le '>' hors guillemets
        let j = lt + 1, q = null;
        for (; j < src.length; j++) {
            const c = src[j];
            if (q) { if (c === q) q = null; }
            else if (c === '"' || c === "'") q = c;
            else if (c === '>') break;
        }
        const body = src.slice(lt + 1, j);
        i = j + 1;
        if (body[0] === '/') {
            if (stack.length > 1) stack.pop();
            continue;
        }
        const selfClose = body.endsWith('/');
        const inner = selfClose ? body.slice(0, -1) : body;
        const nm = /^\s*([^\s/>]+)/.exec(inner);
        if (!nm) continue;
        const el = { name: nm[1].replace(/^svg:/, ''), attrs: {}, children: [], text: '' };
        const ar = /([^\s=]+)\s*=\s*("([^"]*)"|'([^']*)')/g;
        let a;
        const rest = inner.slice(nm[0].length);
        while ((a = ar.exec(rest))) el.attrs[a[1]] = decodeEntities(a[3] !== undefined ? a[3] : a[4]);
        stack[stack.length - 1].children.push(el);
        el.parent = stack[stack.length - 1];
        if (!selfClose) stack.push(el);
    }
    return root;
}

// ───────────────────────── CSS (<style>) : .classe, #id, balise ─────────────────────────
function parseDecls(s) {
    const o = {};
    for (const part of (s || '').split(';')) {
        const k = part.indexOf(':');
        if (k < 0) continue;
        const key = part.slice(0, k).trim().toLowerCase();
        const val = part.slice(k + 1).replace(/!important/i, '').trim();
        if (key) o[key] = val;
    }
    return o;
}

function parseCSS(text) {
    const rules = [];
    text = text.replace(/\/\*[\s\S]*?\*\//g, '');
    const re = /([^{}]+)\{([^}]*)\}/g;
    let r, order = 0;
    while ((r = re.exec(text))) {
        if (r[1].trim().startsWith('@')) continue;
        const decls = parseDecls(r[2]);
        for (const sel of r[1].split(',')) {
            const s = sel.trim();
            if (!/^[a-zA-Z]*([.#][\w-]+)*$/.test(s) && s !== '*') continue;   // sélecteurs simples seulement
            const tag = (/^[a-zA-Z]+/.exec(s) || [''])[0];
            const ids = (s.match(/#[\w-]+/g) || []).map(x => x.slice(1));
            const cls = (s.match(/\.[\w-]+/g) || []).map(x => x.slice(1));
            const spec = ids.length * 100 + cls.length * 10 + (tag ? 1 : 0);
            rules.push({ tag, ids, cls, spec, order: order++, decls });
        }
    }
    rules.sort((a, b) => a.spec - b.spec || a.order - b.order);
    return rules;
}

function cssFor(el, rules) {
    const o = {};
    const classes = (el.attrs['class'] || '').split(/\s+/).filter(Boolean);
    for (const r of rules) {
        if (r.tag && r.tag !== el.name) continue;
        if (r.ids.some(id => id !== el.attrs.id)) continue;
        if (r.cls.some(c => !classes.includes(c))) continue;
        Object.assign(o, r.decls);
    }
    return o;
}

// ───────────────────────── styles ─────────────────────────
const INHERITED = ['fill', 'stroke', 'stroke-width', 'fill-opacity', 'stroke-opacity', 'fill-rule',
    'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'visibility', 'color', 'stroke-dasharray'];
const PROPS = INHERITED.concat(['opacity', 'display']);

function computeStyle(el, parentStyle, rules) {
    const st = {};
    for (const k of INHERITED) if (parentStyle[k] !== undefined) st[k] = parentStyle[k];
    st.opacity = 1;
    const own = {};
    for (const k of PROPS) if (el.attrs[k] !== undefined) own[k] = el.attrs[k];
    Object.assign(own, cssFor(el, rules), parseDecls(el.attrs.style));
    for (const k of Object.keys(own)) if (own[k] === 'inherit') delete own[k];
    Object.assign(st, own);
    st.opacity = (parentStyle.opacity ?? 1) * clamp01(parseFloat(own.opacity ?? '1'));
    return st;
}
const clamp01 = v => isNaN(v) ? 1 : Math.max(0, Math.min(1, v));

function parseColour(v, st, warn) {
    if (!v) return null;
    v = v.trim();
    if (v === 'none' || v === 'transparent') return null;
    if (v === 'currentColor') return parseColour(st.color || 'black', st, warn);
    if (v.startsWith('url(')) {
        // dégradé / motif : on prend la couleur de repli, sinon la 1re couleur du dégradé
        const fb = v.replace(/^url\([^)]*\)\s*/, '');
        warn.paint = (warn.paint || 0) + 1;
        if (fb) return parseColour(fb, st, warn);
        const id = /#([^)'"\s]+)/.exec(v);
        const g = id && warn.byId[id[1]];
        const stop = g && findStop(g, warn);
        return stop || { r: 0, g: 0, b: 0, a: 1 };
    }
    let m;
    if ((m = /^#([0-9a-f]{3,8})$/i.exec(v))) {
        let h = m[1];
        if (h.length === 3 || h.length === 4) h = h.split('').map(c => c + c).join('');
        return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16),
            a: h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1 };
    }
    if ((m = /^rgba?\(([^)]*)\)$/i.exec(v))) {
        const p = m[1].split(/[\s,/]+/).filter(Boolean);
        const ch = s => s.endsWith('%') ? parseFloat(s) * 2.55 : parseFloat(s);
        return { r: ch(p[0]), g: ch(p[1]), b: ch(p[2]),
            a: p[3] === undefined ? 1 : (p[3].endsWith('%') ? parseFloat(p[3]) / 100 : parseFloat(p[3])) };
    }
    const named = SVG11[v.toLowerCase()];
    if (named) {
        try { const c = named.getRGBA8(); return { r: c.r, g: c.g, b: c.b, a: (c.alpha ?? 255) / 255 }; } catch (e) { }
    }
    return { r: 0, g: 0, b: 0, a: 1 };
}

function findStop(g, warn, depth = 0) {
    const stop = g.children.find(c => c.name === 'stop');
    if (stop) {
        const s = Object.assign({}, stop.attrs, parseDecls(stop.attrs.style));
        const c = parseColour(s['stop-color'] || 'black', {}, warn);
        if (c) c.a *= clamp01(parseFloat(s['stop-opacity'] ?? '1'));
        return c;
    }
    const href = (g.attrs['xlink:href'] || g.attrs.href || '').replace(/^#/, '');
    if (href && depth < 5 && warn.byId[href]) return findStop(warn.byId[href], warn, depth + 1);
    return null;
}

function makeColour(c, opacity) {
    return Colour.createRGBA8({
        r: Math.round(Math.max(0, Math.min(255, c.r))),
        g: Math.round(Math.max(0, Math.min(255, c.g))),
        b: Math.round(Math.max(0, Math.min(255, c.b))),
        alpha: Math.round(255 * clamp01(c.a * opacity)),
    });
}

// ───────────────────────── géométrie SVG → sous-chemins ─────────────────────────
// Un sous-chemin = { start:[x,y], segs:[ ['L',x,y] | ['C',x1,y1,x2,y2,x,y] ], closed }
function parsePath(d) {
    // lecteur caractère par caractère : gère « 1.5.5 », « 1e-3 » et les drapeaux d'arc collés « 011 »
    d = d || '';
    let i = 0;
    const skip = () => { while (i < d.length && /[\s,]/.test(d[i])) i++; };
    const isNum = () => { skip(); return i < d.length && /[-+.\d]/.test(d[i]); };
    const num = () => {
        skip();
        const m = /^[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/.exec(d.slice(i, i + 64));
        if (!m) { i = d.length; return NaN; }
        i += m[0].length;
        return parseFloat(m[0]);
    };
    const flag = () => { skip(); const c = d[i++]; return c === '1' ? 1 : 0; };

    const subs = [];
    let cur = null, x = 0, y = 0, sx = 0, sy = 0, cmd = null, lcx = null, lcy = null, lqx = null, lqy = null;
    const ensure = () => { if (!cur) { cur = { start: [x, y], segs: [], closed: false }; subs.push(cur); } };
    while (true) {
        skip();
        if (i >= d.length) break;
        if (/[MmLlHhVvCcSsQqTtAaZz]/.test(d[i])) cmd = d[i++];
        else if (!cmd || !isNum() || cmd === 'Z' || cmd === 'z') { i++; continue; }
        const rel = cmd === cmd.toLowerCase();
        const C = cmd.toUpperCase();
        let keepC = false, keepQ = false;
        const before = i;
        switch (C) {
            case 'M': {
                const nx = num() + (rel ? x : 0), ny = num() + (rel ? y : 0);
                if (isNaN(nx) || isNaN(ny)) { i = d.length; break; }
                x = sx = nx; y = sy = ny;
                cur = { start: [x, y], segs: [], closed: false }; subs.push(cur);
                cmd = rel ? 'l' : 'L';
                break;
            }
            case 'L': ensure(); x = num() + (rel ? x : 0); y = num() + (rel ? y : 0); cur.segs.push(['L', x, y]); break;
            case 'H': ensure(); x = num() + (rel ? x : 0); cur.segs.push(['L', x, y]); break;
            case 'V': ensure(); y = num() + (rel ? y : 0); cur.segs.push(['L', x, y]); break;
            case 'C': case 'S': {
                ensure();
                const ox = rel ? x : 0, oy = rel ? y : 0;
                let x1, y1;
                if (C === 'C') { x1 = num() + ox; y1 = num() + oy; }
                else { x1 = lcx !== null ? 2 * x - lcx : x; y1 = lcy !== null ? 2 * y - lcy : y; }
                const x2 = num() + ox, y2 = num() + oy;
                x = num() + ox; y = num() + oy;
                cur.segs.push(['C', x1, y1, x2, y2, x, y]); lcx = x2; lcy = y2; keepC = true;
                break;
            }
            case 'Q': case 'T': {
                ensure();
                const ox = rel ? x : 0, oy = rel ? y : 0;
                let qx, qy;
                if (C === 'Q') { qx = num() + ox; qy = num() + oy; }
                else { qx = lqx !== null ? 2 * x - lqx : x; qy = lqy !== null ? 2 * y - lqy : y; }
                const ex = num() + ox, ey = num() + oy;
                cur.segs.push(['C', x + 2 / 3 * (qx - x), y + 2 / 3 * (qy - y), ex + 2 / 3 * (qx - ex), ey + 2 / 3 * (qy - ey), ex, ey]);
                x = ex; y = ey; lqx = qx; lqy = qy; keepQ = true;
                break;
            }
            case 'A': {
                ensure();
                const rx = num(), ry = num(), rot = num(), large = flag(), sweep = flag();
                const ex = num() + (rel ? x : 0), ey = num() + (rel ? y : 0);
                for (const s of arcToBeziers(x, y, rx, ry, rot, large, sweep, ex, ey)) cur.segs.push(s);
                x = ex; y = ey;
                break;
            }
            case 'Z':
                if (cur) cur.closed = true;
                x = sx; y = sy; cur = null;
                break;
        }
        if (!keepC) lcx = lcy = null;
        if (!keepQ) lqx = lqy = null;
        if (C !== 'Z' && i === before) i++;   // sécurité anti-boucle
        if ([x, y].some(isNaN)) break;
    }
    // retirer un éventuel segment NaN final (données tronquées)
    for (const s of subs) s.segs = s.segs.filter(g => !g.slice(1).some(isNaN));
    return subs;
}

function arcToBeziers(x1, y1, rx, ry, phiDeg, fa, fs, x2, y2) {
    if (rx === 0 || ry === 0 || (x1 === x2 && y1 === y2)) return x1 === x2 && y1 === y2 ? [] : [['L', x2, y2]];
    rx = Math.abs(rx); ry = Math.abs(ry);
    const phi = phiDeg * Math.PI / 180, cp = Math.cos(phi), sp = Math.sin(phi);
    const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    const x1p = cp * dx + sp * dy, y1p = -sp * dx + cp * dy;
    const lam = x1p * x1p / (rx * rx) + y1p * y1p / (ry * ry);
    if (lam > 1) { const s = Math.sqrt(lam); rx *= s; ry *= s; }
    const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
    const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
    let co = Math.sqrt(Math.max(0, num / den));
    if (!!fa === !!fs) co = -co;
    const cxp = co * rx * y1p / ry, cyp = -co * ry * x1p / rx;
    const cx = cp * cxp - sp * cyp + (x1 + x2) / 2, cy = sp * cxp + cp * cyp + (y1 + y2) / 2;
    const ang = (ux, uy, vx, vy) => {
        const a = Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
        return a;
    };
    const t1 = ang(1, 0, (x1p - cxp) / rx, (y1p - cyp) / ry);
    let dt = ang((x1p - cxp) / rx, (y1p - cyp) / ry, (-x1p - cxp) / rx, (-y1p - cyp) / ry);
    if (!fs && dt > 0) dt -= 2 * Math.PI;
    else if (fs && dt < 0) dt += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(Math.abs(dt) / (Math.PI / 2)));
    const step = dt / n, k = 4 / 3 * Math.tan(step / 4);
    const pt = t => [cx + rx * Math.cos(t) * cp - ry * Math.sin(t) * sp, cy + rx * Math.cos(t) * sp + ry * Math.sin(t) * cp];
    const der = t => [-rx * Math.sin(t) * cp - ry * Math.cos(t) * sp, -rx * Math.sin(t) * sp + ry * Math.cos(t) * cp];
    const out = [];
    for (let s = 0; s < n; s++) {
        const a = t1 + s * step, b = a + step;
        const p0 = pt(a), p1 = pt(b), d0 = der(a), d1 = der(b);
        const end = s === n - 1 ? [x2, y2] : p1;
        out.push(['C', p0[0] + k * d0[0], p0[1] + k * d0[1], p1[0] - k * d1[0], p1[1] - k * d1[1], end[0], end[1]]);
    }
    return out;
}

const KAPPA = 0.5522847498307936;
function ellipseSubs(cx, cy, rx, ry) {
    const kx = rx * KAPPA, ky = ry * KAPPA;
    return [{ start: [cx + rx, cy], closed: true, segs: [
        ['C', cx + rx, cy + ky, cx + kx, cy + ry, cx, cy + ry],
        ['C', cx - kx, cy + ry, cx - rx, cy + ky, cx - rx, cy],
        ['C', cx - rx, cy - ky, cx - kx, cy - ry, cx, cy - ry],
        ['C', cx + kx, cy - ry, cx + rx, cy - ky, cx + rx, cy]] }];
}

function rectSubs(x, y, w, h, rx, ry) {
    if (w <= 0 || h <= 0) return [];
    if (rx === undefined && ry === undefined) rx = ry = 0;
    else if (rx === undefined) rx = ry;
    else if (ry === undefined) ry = rx;
    rx = Math.min(Math.max(rx, 0), w / 2); ry = Math.min(Math.max(ry, 0), h / 2);
    if (!rx || !ry) return [{ start: [x, y], closed: true, segs: [['L', x + w, y], ['L', x + w, y + h], ['L', x, y + h], ['L', x, y]] }];
    const kx = rx * KAPPA, ky = ry * KAPPA;
    return [{ start: [x + rx, y], closed: true, segs: [
        ['L', x + w - rx, y], ['C', x + w - rx + kx, y, x + w, y + ry - ky, x + w, y + ry],
        ['L', x + w, y + h - ry], ['C', x + w, y + h - ry + ky, x + w - rx + kx, y + h, x + w - rx, y + h],
        ['L', x + rx, y + h], ['C', x + rx - kx, y + h, x, y + h - ry + ky, x, y + h - ry],
        ['L', x, y + ry], ['C', x, y + ry - ky, x + rx - kx, y, x + rx, y]] }];
}

function pointsSubs(s, closed) {
    const p = nums(s);
    if (p.length < 4) return [];
    const segs = [];
    for (let i = 2; i + 1 < p.length; i += 2) segs.push(['L', p[i], p[i + 1]]);
    return [{ start: [p[0], p[1]], segs, closed }];
}

// longueur avec unité → unités utilisateur (px CSS) ; ref sert pour les %
function len(v, ref = 0) {
    if (v === undefined || v === null || v === '') return undefined;
    const m = /^\s*([-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?)\s*([a-z%]*)\s*$/i.exec(v);
    if (!m) return undefined;
    const n = parseFloat(m[1]);
    const u = { '': 1, px: 1, pt: 4 / 3, pc: 16, mm: 96 / 25.4, cm: 96 / 2.54, in: 96, '%': ref / 100, em: 16, ex: 8 }[m[2].toLowerCase()];
    return u === undefined ? n : n * u;
}

function geometryOf(el, vp) {
    const A = el.attrs;
    const diag = Math.sqrt((vp.w * vp.w + vp.h * vp.h) / 2);
    switch (el.name) {
        case 'path': return parsePath(A.d);
        case 'rect': return rectSubs(len(A.x, vp.w) || 0, len(A.y, vp.h) || 0, len(A.width, vp.w) || 0, len(A.height, vp.h) || 0,
            A.rx !== undefined && A.rx !== 'auto' ? len(A.rx, vp.w) : undefined, A.ry !== undefined && A.ry !== 'auto' ? len(A.ry, vp.h) : undefined);
        case 'circle': { const r = len(A.r, diag) || 0; return r > 0 ? ellipseSubs(len(A.cx, vp.w) || 0, len(A.cy, vp.h) || 0, r, r) : []; }
        case 'ellipse': { const rx = len(A.rx, vp.w) || 0, ry = len(A.ry, vp.h) || 0; return rx > 0 && ry > 0 ? ellipseSubs(len(A.cx, vp.w) || 0, len(A.cy, vp.h) || 0, rx, ry) : []; }
        case 'line': return [{ start: [len(A.x1, vp.w) || 0, len(A.y1, vp.h) || 0], segs: [['L', len(A.x2, vp.w) || 0, len(A.y2, vp.h) || 0]], closed: false }];
        case 'polyline': return pointsSubs(A.points, false);
        case 'polygon': return pointsSubs(A.points, true);
    }
    return null;
}

// viewBox + preserveAspectRatio → matrice
function viewBoxMatrix(vb, w, h, par) {
    if (!vb || vb[2] <= 0 || vb[3] <= 0) return I;
    const p = (par || 'xMidYMid meet').trim().split(/\s+/);
    const align = p[0], slice = p[1] === 'slice';
    let sx = w / vb[2], sy = h / vb[3];
    if (align !== 'none') { const s = slice ? Math.max(sx, sy) : Math.min(sx, sy); sx = sy = s; }
    let tx = -vb[0] * sx, ty = -vb[1] * sy;
    if (align !== 'none') {
        if (/xMid/.test(align)) tx += (w - vb[2] * sx) / 2;
        else if (/xMax/.test(align)) tx += w - vb[2] * sx;
        if (/YMid/.test(align)) ty += (h - vb[3] * sy) / 2;
        else if (/YMax/.test(align)) ty += h - vb[3] * sy;
    }
    return [sx, 0, 0, sy, tx, ty];
}

// ───────────────────────── parcours ─────────────────────────
// Produit un arbre { kind:'group', name, items:[…] } / { kind:'shape', name, subs, m, style }
const SKIP = new Set(['defs', 'clipPath', 'mask', 'symbol', 'linearGradient', 'radialGradient', 'pattern', 'marker',
    'title', 'desc', 'metadata', 'style', 'script', 'filter', 'font', 'font-face', 'namedview', 'sodipodi:namedview']);

function walk(el, m, style, ctx, depth = 0) {
    const items = [];
    for (const c of el.children) {
        const it = visit(c, m, style, ctx, depth);
        if (it) items.push(it);
    }
    return items;
}

function visit(el, m, parentStyle, ctx, depth) {
    if (depth > 50) return null;
    const name = el.name;
    if (SKIP.has(name) || name.includes(':') && name !== 'svg:svg') {
        if (name === 'text' || name === 'image') ctx.skipped[name] = (ctx.skipped[name] || 0) + 1;
        return null;
    }
    const st = computeStyle(el, parentStyle, ctx.rules);
    if (st.display === 'none') return null;
    let mm = mul(m, parseTransform(el.attrs.transform));
    const label = el.attrs['inkscape:label'] || el.attrs.id || '';

    if (name === 'g' || name === 'a' || name === 'switch') {
        const items = walk(el, mm, st, ctx, depth + 1);
        if (!items.length) return null;
        if (items.length === 1 && !label) return items[0];
        return { kind: 'group', name: label, items };
    }
    if (name === 'svg') {   // svg imbriqué
        const w = len(el.attrs.width, ctx.vp.w) ?? ctx.vp.w, h = len(el.attrs.height, ctx.vp.h) ?? ctx.vp.h;
        mm = mul(mm, [1, 0, 0, 1, len(el.attrs.x, ctx.vp.w) || 0, len(el.attrs.y, ctx.vp.h) || 0]);
        mm = mul(mm, viewBoxMatrix(el.attrs.viewBox && nums(el.attrs.viewBox), w, h, el.attrs.preserveAspectRatio));
        const items = walk(el, mm, st, ctx, depth + 1);
        return items.length ? { kind: 'group', name: label, items } : null;
    }
    if (name === 'use') {
        const id = (el.attrs['xlink:href'] || el.attrs.href || '').replace(/^#/, '');
        const ref = ctx.byId[id];
        if (!ref || ctx.useDepth > 10) return null;
        mm = mul(mm, [1, 0, 0, 1, len(el.attrs.x, ctx.vp.w) || 0, len(el.attrs.y, ctx.vp.h) || 0]);
        ctx.useDepth++;
        let it;
        if (ref.name === 'symbol') {
            const w = len(el.attrs.width, ctx.vp.w) ?? len(ref.attrs.width, ctx.vp.w) ?? ctx.vp.w;
            const h = len(el.attrs.height, ctx.vp.h) ?? len(ref.attrs.height, ctx.vp.h) ?? ctx.vp.h;
            const sm = mul(mm, viewBoxMatrix(ref.attrs.viewBox && nums(ref.attrs.viewBox), w, h, ref.attrs.preserveAspectRatio));
            const items = walk(ref, sm, st, ctx, depth + 1);
            it = items.length ? { kind: 'group', name: label || id, items } : null;
        } else {
            it = visit(ref, mm, st, ctx, depth + 1);
        }
        ctx.useDepth--;
        return it;
    }
    if (st.visibility === 'hidden' || st.visibility === 'collapse') return null;
    const subs = geometryOf(el, ctx.vp);
    if (!subs) {
        if (name === 'text' || name === 'image' || name === 'foreignObject') ctx.skipped[name] = (ctx.skipped[name] || 0) + 1;
        return null;
    }
    if (!subs.length) return null;
    return { kind: 'shape', name: label || name, subs, m: mm, style: st, isLine: name === 'line' || name === 'polyline' };
}

// ───────────────────────── construction Affinity ─────────────────────────
// les énumérations natives exposent leurs noms dans E.keys (Object.keys ne les voit pas)
function enumKey(E, re) {
    if (!E) return undefined;
    const names = Array.isArray(E.keys) ? E.keys : Object.getOwnPropertyNames(E);
    for (const k of names) if (re.test(k) && E[k] !== undefined && typeof E[k] !== 'function') return E[k];
    return undefined;
}

function buildDefinition(shape, toSpread, scaleToPx, ctx) {
    const M = mul(toSpread, shape.m);
    const poly = PolyCurve.create();
    let n = 0;
    for (const s of shape.subs) {
        if (!s.segs.length) continue;
        const b = CurveBuilder.create();
        let p = apply(M, s.start[0], s.start[1]);
        b.beginXY(p[0], p[1]);
        for (const g of s.segs) {
            if (g[0] === 'L') { p = apply(M, g[1], g[2]); b.lineToXY(p[0], p[1]); }
            else {
                const a = apply(M, g[1], g[2]), c = apply(M, g[3], g[4]), e = apply(M, g[5], g[6]);
                b.addBezierXY(a[0], a[1], c[0], c[1], e[0], e[1]);
            }
        }
        if (s.closed) b.close();
        poly.addCurve(b.createCurve());
        n++;
    }
    if (!n) return null;

    const st = shape.style;
    const fillC = shape.isLine ? null : parseColour(st.fill === undefined ? 'black' : st.fill, st, ctx);
    const strokeC = parseColour(st.stroke, st, ctx);
    const none = FillDescriptor.createNone();
    const fill = fillC ? FillDescriptor.createSolid(makeColour(fillC, st.opacity * clamp01(parseFloat(st['fill-opacity'] ?? '1'))), BlendMode.Normal) : none;
    const line = strokeC ? FillDescriptor.createSolid(makeColour(strokeC, st.opacity * clamp01(parseFloat(st['stroke-opacity'] ?? '1'))), BlendMode.Normal) : none;

    // épaisseur : unités SVG → px du document (moyenne géométrique des échelles)
    const sw = len(st['stroke-width'] ?? '1', ctx.vp.diag) ?? 1;
    const weight = strokeC ? sw * Math.sqrt(Math.abs(det(shape.m))) * scaleToPx : 0;
    const cap = { butt: /butt|flat/i, round: /round/i, square: /square|projecting/i }[st['stroke-linecap'] || 'butt'] || /butt|flat/i;
    const join = { miter: /mit/i, round: /round/i, bevel: /bevel/i, 'miter-clip': /mit/i, arcs: /round/i }[st['stroke-linejoin'] || 'miter'] || /mit/i;
    let lsd;
    try {
        const ls = LineStyle.create({ cap: enumKey(LineCap, cap), join: enumKey(LineJoin, join), weight,
            miterLimit: parseFloat(st['stroke-miterlimit'] ?? '4') || 4 });
        lsd = LineStyleDescriptor.create(ls, { isScale: false });
    } catch (e) {
        lsd = LineStyleDescriptor.createDefault(weight);
    }
    if (st['stroke-dasharray'] && st['stroke-dasharray'] !== 'none' && strokeC) ctx.dashes = (ctx.dashes || 0) + 1;

    const def = PolyCurveNodeDefinition.create(poly, fill, line, lsd, none);
    if (shape.name) def.userDescription = shape.name;
    return def;
}

function flatten(item, out) {
    if (item.kind === 'shape') out.push(item);
    else for (const c of item.items) flatten(c, out);
    return out;
}

function svgToNodes(doc, embed, svgText, ctxBase) {
    const xml = parseXML(svgText);
    const svg = xml.children.find(c => c.name === 'svg');
    if (!svg) throw new Error('pas de balise <svg>');

    const byId = {};
    const index = e => { if (e.attrs && e.attrs.id) byId[e.attrs.id] = e; for (const c of e.children) index(c); };
    index(svg);
    let cssText = '';
    const collectCSS = e => { if (e.name === 'style') cssText += e.text + '\n'; for (const c of e.children) collectCSS(c); };
    collectCSS(svg);

    const vb = svg.attrs.viewBox ? nums(svg.attrs.viewBox) : null;
    const hasVB = vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0;
    const pct = v => !v || /%\s*$/.test(v);
    const W = !pct(svg.attrs.width) ? len(svg.attrs.width) : (hasVB ? vb[2] : undefined);
    const H = !pct(svg.attrs.height) ? len(svg.attrs.height) : (hasVB ? vb[3] : undefined);

    const bb = embed.baseBox;
    let vw = W, vh = H;
    if (vw === undefined && vh === undefined) { vw = bb.width; vh = bb.height; }
    else if (vw === undefined) vw = hasVB ? vh * vb[2] / vb[3] : vh * bb.width / bb.height;
    else if (vh === undefined) vh = hasVB ? vw * vb[3] / vb[2] : vw * bb.height / bb.width;

    const ctx = Object.assign(ctxBase, { rules: parseCSS(cssText), byId, skipped: ctxBase.skipped || {}, useDepth: 0,
        vp: { w: hasVB ? vb[2] : vw, h: hasVB ? vb[3] : vh } });
    ctx.vp.diag = Math.sqrt((ctx.vp.w * ctx.vp.w + ctx.vp.h * ctx.vp.h) / 2);

    // SVG utilisateur → viewport → baseBox du document placé → planche (spread).
    // Les nouvelles courbes sont lues par Affinity en coordonnées de la planche, quel que soit
    // leur parent (plan de travail mis à l'échelle, groupe…) : on passe donc par baseToSpread.
    const userToViewport = hasVB ? viewBoxMatrix(vb, vw, vh, svg.attrs.preserveAspectRatio) : I;
    const viewportToBase = [bb.width / vw, 0, 0, bb.height / vh, bb.x, bb.y];
    const toSpread = mul(fromAff(embed.baseToSpreadTransform), mul(viewportToBase, userToViewport));
    // échelle unités utilisateur → px document (sans les transformations internes du SVG)
    const scaleToPx = Math.sqrt(Math.abs(det(toSpread)));

    const rootStyle = computeStyle(svg, {}, ctx.rules);
    const items = walk(svg, I, rootStyle, ctx);
    const tree = { kind: 'group', name: '', items };
    const shapes = flatten(tree, []);
    if (!shapes.length) return { count: 0 };

    // 1) créer toutes les courbes dans le même parent que le document incorporé
    //    (cibler le document lui-même les mettrait À L'INTÉRIEUR ; « Top » les envoie dans le plan de travail actif)
    const builder = AddChildNodesCommandBuilder.create();
    const parent = embed.parent;
    if (parent) {
        builder.setInsertionTarget(parent);
        builder.setInsertionMode(InsertionMode.Inside_AtFront);
    }
    const made = [];
    for (const s of shapes) {
        const def = buildDefinition(s, toSpread, scaleToPx, ctx);
        if (def) { builder.addNode(def); made.push(s); }
    }
    if (!made.length) return { count: 0 };
    doc.executeCommand(builder.createCommand(true));
    const nodes = Array.from(doc.selection.nodes);
    const nodeOf = new Map();
    if (nodes.length === made.length) made.forEach((s, i) => nodeOf.set(s, nodes[i]));

    // 2) remplissage pair-impair
    const evenOdd = WindingOrder.OddEven;
    const eo = made.filter(s => (s.style['fill-rule'] || '').trim() === 'evenodd' && nodeOf.has(s)).map(s => nodeOf.get(s));
    if (eo.length && evenOdd !== undefined) {
        try { doc.executeCommand(DocumentCommand.createSetWindingMode(Selection.create(doc, eo), evenOdd)); } catch (e) { }
    }

    // 3) recréer les groupes <g> du SVG (du plus profond au plus haut), puis le groupe général
    const groupOf = (item) => {
        if (item.kind === 'shape') return nodeOf.get(item) || null;
        const kids = item.items.map(groupOf).filter(Boolean);
        if (!kids.length) return null;
        if (kids.length === 1 && item !== tree && !item.name) return kids[0];
        doc.executeCommand(DocumentCommand.createGroupNodes(Selection.create(doc, kids)));
        const g = doc.selection.nodes.first ?? Array.from(doc.selection.nodes)[0];
        if (g && item.name) { try { g.userDescription = item.name; } catch (e) { } }
        return g;
    };
    let group;
    if (nodeOf.size) group = groupOf(tree);
    else {   // repli : un seul groupe avec la sélection créée
        doc.executeCommand(DocumentCommand.createGroupNodes(Selection.create(doc, nodes)));
        group = Array.from(doc.selection.nodes)[0];
    }
    return { count: made.length, group };
}

// ───────────────────────── principal ─────────────────────────
function findEmbedById(doc, id) {
    let found = null;
    const rec = n => {
        if (found) return;
        if (n.isEmbeddedDocumentNode && String(n.nodeId) === String(id)) { found = n; return; }
        if (n.firstChild) for (const c of n.children) rec(c);
    };
    for (const sp of doc.spreads) rec(sp);
    return found;
}

function main() {
    const doc = Document.current;
    if (!doc) { alert('Aucun document ouvert.'); return; }

    const embeds = [];
    const seek = n => {
        if (n.isEmbeddedDocumentNode) embeds.push(n);
        else if (n.firstChild) for (const c of n.children) seek(c);
    };
    for (const n of doc.selection.nodes) seek(n);
    if (!embeds.length) {
        alert('Sélectionne un ou plusieurs SVG incorporés (fichiers placés avec Fichier › Insérer…), puis relance le script.');
        return;
    }

    const report = [];
    const created = [];
    for (const e of embeds) {
        const fname = (e.imageFilePath || 'incorpore.svg').split('/').pop();
        const type = String(e.imageFileTypeName || '');
        if (!/svg/i.test(type) && !/\.svgz?$/i.test(fname)) { report.push(`${fname} : pas un SVG (${type}), ignoré.`); continue; }
        const tmp = `${Application.userDesktopPath}/__svg_to_group_${Date.now()}.svg`;
        let text;
        try {
            e.imageResourceInterface.saveOriginalFile(tmp);
            text = File.readAll(tmp).toString('utf8');
        } catch (err) {
            report.push(`${fname} : lecture impossible (${err}). Active « Accéder au système de fichiers » et ajoute le Bureau dans les réglages des scripts.`);
            continue;
        } finally {
            try { FileSystemApi.removeAsync(tmp, () => { }); } catch (err) { }
        }
        if (/\.svgz$/i.test(fname) || text.charCodeAt(0) === 0x1f) { report.push(`${fname} : SVGZ compressé non pris en charge.`); continue; }

        const embedId = e.nodeId;
        const ctx = { skipped: {} };
        let res;
        try { res = svgToNodes(doc, e, text, ctx); }
        catch (err) { report.push(`${fname} : erreur (${err && err.message || err}).`); continue; }
        if (!res.count) { report.push(`${fname} : aucune forme trouvée.`); continue; }

        if (res.group) { try { res.group.userDescription = fname.replace(/\.svgz?$/i, ''); } catch (err) { } }
        // les commandes précédentes peuvent invalider la référence « e » : on retrouve le nœud par son id
        const orig = findEmbedById(doc, embedId);
        if (!orig) { report.push(`${fname} : groupe créé, mais document incorporé introuvable (laissé en place).`); continue; }
        // ranger le groupe juste au-dessus du document incorporé, à sa place dans les calques
        try {
            const g = doc.selection.nodes.first;
            if (g && g.isGroupNode) {
                doc.executeCommand(DocumentCommand.createMoveNodes(Selection.create(doc, g), orig, NodeMoveType.After, NodeChildType.Main));
                created.push(doc.selection.nodes.first || g);
            }
        } catch (err) { }
        const orig2 = findEmbedById(doc, embedId) || orig;
        const sel = Selection.create(doc, orig2);
        if (KEEP_ORIGINAL) {
            try { doc.executeCommand(DocumentCommand.createSetVisibility(sel, false)); } catch (err) { }
        } else {
            doc.executeCommand(DocumentCommand.createDeleteSelection(sel));
        }

        let line = `${fname} : ${res.count} forme(s) dans un groupe.`;
        const sk = Object.entries(ctx.skipped).map(([k, v]) => `${v} ${k}`);
        if (sk.length) line += `\n   ignoré : ${sk.join(', ')}`;
        if (ctx.paint) line += `\n   ${ctx.paint} dégradé(s)/motif(s) remplacé(s) par une couleur unie`;
        if (ctx.dashes) line += `\n   ${ctx.dashes} pointillé(s) devenu(s) trait plein`;
        report.push(line);
    }
    if (created.length) { try { doc.selection = Selection.create(doc, created); } catch (err) { } }
    alert(report.join('\n'));
}

main();
