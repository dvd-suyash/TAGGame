// Look of each arena: sky, light and a material per solid style. Textures are painted on
// small canvases at load time (no image downloads), mostly white so a colour tints them.
import * as THREE from 'three';

// ---------------------------------------------------------------------------
// Procedural textures

function makeCanvas(size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    return [c, c.getContext('2d')];
}

function rand(seed) {
    let a = seed >>> 0;
    return () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), a | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function speckle(ctx, s, r, amount, alpha) {
    for (let i = 0; i < amount; i++) {
        const v = r() < 0.5 ? 0 : 255;
        ctx.fillStyle = `rgba(${v},${v},${v},${alpha * r()})`;
        const w = 1 + r() * 3;
        ctx.fillRect(r() * s, r() * s, w, w);
    }
}

// Draws a rectangle that wraps around the tile edges so patterns repeat seamlessly.
function wrapRect(ctx, s, x, y, w, h) {
    for (const ox of [-s, 0, s]) {
        for (const oy of [-s, 0, s]) {
            if (x + ox + w < 0 || x + ox > s || y + oy + h < 0 || y + oy > s) continue;
            ctx.fillRect(x + ox, y + oy, w, h);
        }
    }
}

const PAINTERS = {
    plain(ctx, s, r) {
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, s, s);
        speckle(ctx, s, r, 500, 0.05);
    },
    tiles(ctx, s, r) {
        const n = 2;
        const step = s / n;
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                const v = 236 + Math.floor(r() * 19);
                ctx.fillStyle = `rgb(${v},${v},${v})`;
                ctx.fillRect(i * step, j * step, step, step);
            }
        }
        speckle(ctx, s, r, 700, 0.06);
        ctx.fillStyle = 'rgba(40,30,30,0.28)';
        for (let i = 0; i <= n; i++) {
            wrapRect(ctx, s, i * step - 2, 0, 4, s);
            wrapRect(ctx, s, 0, i * step - 2, s, 4);
        }
    },
    checker(ctx, s, r) {
        const n = 2;
        const step = s / n;
        for (let i = 0; i < n; i++) {
            for (let j = 0; j < n; j++) {
                const dark = (i + j) % 2 === 1;
                ctx.fillStyle = dark ? '#8c8a92' : '#fbf8f2';
                ctx.fillRect(i * step, j * step, step, step);
            }
        }
        // marble veins
        ctx.strokeStyle = 'rgba(120,110,120,0.18)';
        ctx.lineWidth = 1.2;
        for (let k = 0; k < 7; k++) {
            ctx.beginPath();
            let x = r() * s;
            let y = r() * s;
            ctx.moveTo(x, y);
            for (let q = 0; q < 6; q++) {
                x += (r() - 0.3) * 40;
                y += (r() - 0.5) * 40;
                ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        ctx.fillStyle = 'rgba(0,0,0,0.2)';
        for (let i = 0; i <= n; i++) {
            wrapRect(ctx, s, i * step - 1, 0, 2, s);
            wrapRect(ctx, s, 0, i * step - 1, s, 2);
        }
    },
    marble(ctx, s, r) {
        ctx.fillStyle = '#fbf9f5';
        ctx.fillRect(0, 0, s, s);
        for (let k = 0; k < 9; k++) {
            ctx.strokeStyle = `rgba(140,130,140,${0.08 + r() * 0.14})`;
            ctx.lineWidth = 0.8 + r() * 1.6;
            ctx.beginPath();
            let x = r() * s;
            let y = r() * s;
            ctx.moveTo(x, y);
            for (let q = 0; q < 8; q++) {
                x += (r() - 0.35) * 46;
                y += (r() - 0.5) * 46;
                ctx.lineTo(x, y);
            }
            ctx.stroke();
        }
        speckle(ctx, s, r, 300, 0.04);
    },
    planks(ctx, s, r) {
        const rows = 4;
        const h = s / rows;
        for (let j = 0; j < rows; j++) {
            const v = 222 + Math.floor(r() * 33);
            ctx.fillStyle = `rgb(${v},${v - 4},${v - 10})`;
            ctx.fillRect(0, j * h, s, h);
            ctx.fillStyle = 'rgba(90,60,30,0.10)';
            for (let g = 0; g < 9; g++) ctx.fillRect(0, j * h + r() * h, s, 1);
            ctx.fillStyle = 'rgba(40,25,10,0.35)';
            ctx.fillRect(0, j * h, s, 2);
            const cut = r() * s;
            wrapRect(ctx, s, cut, j * h, 2, h);
        }
        speckle(ctx, s, r, 200, 0.05);
    },
    brick(ctx, s, r) {
        ctx.fillStyle = '#d9d2c8';
        ctx.fillRect(0, 0, s, s);
        const rows = 8;
        const h = s / rows;
        const w = s / 4;
        for (let j = 0; j < rows; j++) {
            const off = j % 2 ? w / 2 : 0;
            for (let i = -1; i < 5; i++) {
                const v = 225 + Math.floor(r() * 30);
                ctx.fillStyle = `rgb(${v},${v},${v})`;
                wrapRect(ctx, s, i * w + off + 2, j * h + 2, w - 4, h - 4);
            }
        }
        speckle(ctx, s, r, 400, 0.07);
    },
    stone(ctx, s, r) {
        ctx.fillStyle = '#cfc9bf';
        ctx.fillRect(0, 0, s, s);
        const rows = 4;
        const h = s / rows;
        for (let j = 0; j < rows; j++) {
            let x = -r() * 40;
            while (x < s) {
                const w = 34 + r() * 50;
                const v = 225 + Math.floor(r() * 30);
                ctx.fillStyle = `rgb(${v},${v},${v - 3})`;
                wrapRect(ctx, s, x + 2, j * h + 2, w - 4, h - 4);
                x += w;
            }
        }
        speckle(ctx, s, r, 900, 0.07);
    },
    paving(ctx, s, r) {
        ctx.fillStyle = '#c9c0b4';
        ctx.fillRect(0, 0, s, s);
        const rows = 4;
        const h = s / rows;
        for (let j = 0; j < rows; j++) {
            const off = j % 2 ? s / 4 : 0;
            for (let i = -1; i < 3; i++) {
                const v = 228 + Math.floor(r() * 27);
                ctx.fillStyle = `rgb(${v},${v},${v})`;
                wrapRect(ctx, s, i * (s / 2) + off + 2, j * h + 2, s / 2 - 4, h - 4);
            }
        }
        speckle(ctx, s, r, 600, 0.06);
    },
    metal(ctx, s, r) {
        ctx.fillStyle = '#f2f2f2';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = 'rgba(0,0,0,0.05)';
        for (let i = 0; i < s; i += 3) ctx.fillRect(0, i, s, 1);
        ctx.fillStyle = 'rgba(0,0,0,0.22)';
        wrapRect(ctx, s, 0, 0, s, 2);
        wrapRect(ctx, s, 0, 0, 2, s);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        for (const [x, y] of [[8, 8], [s - 8, 8], [8, s - 8], [s - 8, s - 8]]) {
            ctx.beginPath();
            ctx.arc(x, y, 2.5, 0, Math.PI * 2);
            ctx.fill();
        }
        speckle(ctx, s, r, 300, 0.05);
    },
    grate(ctx, s, r) {
        ctx.fillStyle = '#e9ebee';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = 'rgba(30,35,40,0.35)';
        const n = 8;
        for (let i = 0; i < n; i++) {
            wrapRect(ctx, s, i * (s / n), 0, 2, s);
            wrapRect(ctx, s, 0, i * (s / n), s, 2);
        }
        speckle(ctx, s, r, 200, 0.05);
    },
    leaf(ctx, s, r) {
        ctx.fillStyle = '#c9c9c9';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 520; i++) {
            const v = 180 + Math.floor(r() * 75);
            ctx.fillStyle = `rgb(${v},${v},${v})`;
            const x = r() * s;
            const y = r() * s;
            const rr = 3 + r() * 6;
            ctx.beginPath();
            ctx.ellipse(x, y, rr, rr * 0.6, r() * Math.PI, 0, Math.PI * 2);
            ctx.fill();
        }
    },
    snow(ctx, s, r) {
        ctx.fillStyle = '#fbfdff';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 120; i++) {
            ctx.fillStyle = `rgba(150,180,210,${0.05 + r() * 0.08})`;
            ctx.beginPath();
            ctx.ellipse(r() * s, r() * s, 6 + r() * 16, 3 + r() * 8, r() * Math.PI, 0, Math.PI * 2);
            ctx.fill();
        }
        speckle(ctx, s, r, 300, 0.05);
    },
    concrete(ctx, s, r) {
        ctx.fillStyle = '#eeeeea';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 40; i++) {
            ctx.fillStyle = `rgba(60,60,50,${0.02 + r() * 0.05})`;
            ctx.beginPath();
            ctx.ellipse(r() * s, r() * s, 8 + r() * 30, 6 + r() * 20, r() * Math.PI, 0, Math.PI * 2);
            ctx.fill();
        }
        speckle(ctx, s, r, 1200, 0.07);
        ctx.fillStyle = 'rgba(0,0,0,0.14)';
        wrapRect(ctx, s, 0, 0, s, 2);
        wrapRect(ctx, s, 0, 0, 2, s);
    },
    stripes(ctx, s) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, s, s);
        ctx.fillStyle = '#1d1d22';
        const w = s / 4;
        for (let i = -4; i < 8; i++) {
            ctx.beginPath();
            ctx.moveTo(i * w, 0);
            ctx.lineTo(i * w + w / 2, 0);
            ctx.lineTo(i * w + w / 2 + s, s);
            ctx.lineTo(i * w + s, s);
            ctx.closePath();
            ctx.fill();
        }
    },
    bags(ctx, s, r) {
        ctx.fillStyle = '#b9ad98';
        ctx.fillRect(0, 0, s, s);
        const rows = 4;
        const h = s / rows;
        for (let j = 0; j < rows; j++) {
            const off = j % 2 ? s / 6 : 0;
            for (let i = -1; i < 4; i++) {
                const v = 225 + Math.floor(r() * 30);
                ctx.fillStyle = `rgb(${v},${v},${v - 6})`;
                const x = i * (s / 3) + off;
                ctx.beginPath();
                ctx.ellipse(x + s / 6, j * h + h / 2, s / 6 - 2, h / 2 - 2, 0, 0, Math.PI * 2);
                ctx.fill();
            }
        }
        speckle(ctx, s, r, 400, 0.08);
    },
    dirt(ctx, s, r) {
        ctx.fillStyle = '#e4ddd2';
        ctx.fillRect(0, 0, s, s);
        for (let i = 0; i < 160; i++) {
            const v = 170 + Math.floor(r() * 80);
            ctx.fillStyle = `rgba(${v},${v - 10},${v - 25},0.5)`;
            ctx.beginPath();
            ctx.ellipse(r() * s, r() * s, 2 + r() * 7, 2 + r() * 5, r() * Math.PI, 0, Math.PI * 2);
            ctx.fill();
        }
        speckle(ctx, s, r, 900, 0.08);
    },
    water(ctx, s, r) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, s, s);
        ctx.strokeStyle = 'rgba(255,255,255,0.0)';
        for (let i = 0; i < 70; i++) {
            ctx.strokeStyle = `rgba(20,70,90,${0.05 + r() * 0.12})`;
            ctx.lineWidth = 1 + r() * 2;
            ctx.beginPath();
            const x = r() * s;
            const y = r() * s;
            ctx.ellipse(x, y, 6 + r() * 18, 2 + r() * 5, r() * 0.4, 0, Math.PI * 2);
            ctx.stroke();
        }
    },
    // soft round blob for character shadows and glows
    blob(ctx, s) {
        const g = ctx.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
        g.addColorStop(0, 'rgba(255,255,255,1)');
        g.addColorStop(0.45, 'rgba(255,255,255,0.65)');
        g.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, s, s);
    }
};

const textureCache = new Map();
let maxAniso = 1;

export function setMaxAnisotropy(n) {
    maxAniso = Math.max(1, Math.min(n, 8));
}

export function texture(kind) {
    if (textureCache.has(kind)) return textureCache.get(kind);
    const size = kind === 'blob' ? 64 : 256;
    const [canvas, ctx] = makeCanvas(size);
    (PAINTERS[kind] || PAINTERS.plain)(ctx, size, rand(kind.length * 977 + kind.charCodeAt(0)));
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    if (kind !== 'blob') {
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        tex.anisotropy = maxAniso;
    }
    textureCache.set(kind, tex);
    return tex;
}

// ---------------------------------------------------------------------------
// Themes. `styles` maps a solid style to { tex, top, side, scale (metres per texture repeat) }.

const TOON = { top: null, side: null };

export const THEMES = {
    sunset: {
        sky: ['#2f3f7d', '#c9718c', '#ffb98a', '#ffe0b0'],
        fog: ['#f2b38f', 45, 120],
        hemi: ['#ffe0c4', '#6a4a62', 1.9],
        sun: ['#ffc995', 2.7, [-30, 26, 16]],
        ground: '#5b4256',
        edge: { style: 'trim', height: 0.8, south: 0.35 },
        styles: {
            floor: { tex: 'tiles', top: '#d6b9a3', side: '#a7826f', scale: 3 },
            deck: { tex: 'planks', top: '#c48a5c', side: '#97633f', scale: 2.4 },
            ramp: { tex: 'grate', top: '#a9b2bc', side: '#7c8691', scale: 1.6 },
            trim: { tex: 'plain', top: '#f3ebdf', side: '#e2d6c6', scale: 2 },
            building: { tex: 'brick', top: '#e3c3a6', side: '#c4684c', scale: 2.2, topTex: 'tiles' },
            metal: { tex: 'metal', top: '#a6b1bd', side: '#8693a1', scale: 1.4 },
            brick: { tex: 'brick', top: '#c25e46', side: '#b4523d', scale: 1.6 },
            stairs: { tex: 'concrete', top: '#d5c7b3', side: '#ab9c88', scale: 2 },
            tank: { tex: 'planks', top: '#8e5d3e', side: '#8e5d3e', scale: 1.6 },
            glass: { tex: 'plain', top: '#a7e1f5', side: '#86c7de', scale: 2, opacity: 0.6 },
            crate: { tex: 'planks', top: '#c8995e', side: '#b0824c', scale: 1.2 }
        }
    },
    snow: {
        sky: ['#7fb0de', '#a9cbe9', '#dcebf6', '#f4f9fd'],
        fog: ['#e2edf6', 40, 110],
        hemi: ['#ffffff', '#93a8bf', 2.1],
        sun: ['#fff3e2', 2.3, [22, 30, 20]],
        ground: '#e9f1f8',
        edge: { style: 'hedge', height: 1.1, south: 0.45 },
        styles: {
            floor: { tex: 'snow', top: '#f3f8fd', side: '#d8e4ef', scale: 4 },
            hedge: { tex: 'leaf', top: '#f4f9ff', side: '#3d7a55', scale: 1.8, topTex: 'snow' },
            lowwall: { tex: 'stone', top: '#f4f9ff', side: '#9eabb8', scale: 1.6, topTex: 'snow' },
            ice: { tex: 'plain', top: '#d4f1ff', side: '#a8dcf5', scale: 2, opacity: 0.82 },
            wood: { tex: 'planks', top: '#a8754b', side: '#87593a', scale: 1.8 },
            log: { tex: 'planks', top: '#8b5e3c', side: '#7a5236', scale: 1.2 },
            snow: { tex: 'snow', top: '#ffffff', side: '#eef5fb', scale: 2 },
            tree: TOON,
            snowman: TOON
        }
    },
    courtyard: {
        sky: ['#3d8fd6', '#79b6e6', '#cfe3ee', '#f6e8cc'],
        fog: ['#f1e2c6', 48, 125],
        hemi: ['#fff4de', '#9c6c4c', 1.9],
        sun: ['#fff1d6', 2.9, [26, 34, 14]],
        ground: '#d9a477',
        edge: { style: 'sandstone', height: 1.0, south: 0.4 },
        styles: {
            floor: { tex: 'paving', top: '#e3b98f', side: '#c08a5e', scale: 2.4 },
            channelbed: { tex: 'stone', top: '#5c9fa3', side: '#4f8a8e', scale: 2 },
            plinth: { tex: 'stone', top: '#d0794c', side: '#b8613b', scale: 2 },
            marble: { tex: 'marble', top: '#f6f2ea', side: '#ece6db', scale: 2.2 },
            sandstone: { tex: 'stone', top: '#dc8656', side: '#c56d43', scale: 2 },
            planter: { tex: 'brick', top: '#5d8a46', side: '#b65a3b', scale: 1.2, topTex: 'leaf' },
            cypress: TOON
        }
    },
    cathedral: {
        sky: ['#1d1830', '#2e2645', '#4a3c5e', '#6a5670'],
        fog: ['#3d3350', 38, 105],
        hemi: ['#ffe6c2', '#2b2238', 1.6],
        sun: ['#fff0d2', 2.6, [-18, 30, 12]],
        ground: '#3a3046',
        edge: { style: 'stone', height: 1.1, south: 0.4 },
        styles: {
            floor: { tex: 'checker', top: '#e7e1d6', side: '#a39d93', scale: 2.4 },
            column: { tex: 'stone', top: '#ddd6ca', side: '#cfc7b9', scale: 2 },
            stone: { tex: 'stone', top: '#c9c1b3', side: '#aaa293', scale: 2.2 },
            gold: { tex: 'metal', top: '#f0c75a', side: '#d9a93c', scale: 1.4, emissive: 0.18 },
            wood: { tex: 'planks', top: '#8e5a37', side: '#6f4429', scale: 1.4 },
            marble: { tex: 'marble', top: '#f4efe6', side: '#e6dfd3', scale: 2 }
        }
    },
    bunker: {
        sky: ['#6f8594', '#93a6ae', '#bcc7c2', '#d7dccf'],
        fog: ['#c3c9bd', 42, 115],
        hemi: ['#eef0e4', '#59563f', 2.0],
        sun: ['#fff3dc', 2.5, [-24, 30, 18]],
        ground: '#8c8a6c',
        edge: { style: 'sandbag', height: 0.9, south: 0.4 },
        styles: {
            floor: { tex: 'concrete', top: '#b7b9a4', side: '#94967f', scale: 3 },
            trench: { tex: 'dirt', top: '#9b7f5f', side: '#7d6449', scale: 2.4 },
            ramp: { tex: 'grate', top: '#a8afb5', side: '#7f878e', scale: 1.6 },
            bunker: { tex: 'concrete', top: '#bfc1aa', side: '#a2a48c', scale: 2.4 },
            crate: { tex: 'planks', top: '#7f8b4f', side: '#6c7742', scale: 1.2 },
            sandbag: { tex: 'bags', top: '#cdb98d', side: '#c2ad7e', scale: 1.4 },
            metal: { tex: 'metal', top: '#9aa2a9', side: '#7f878e', scale: 1.4 },
            mover: { tex: 'stripes', top: '#9aa2a9', side: '#f0b938', scale: 1.4, topTex: 'grate' }
        }
    }
};

export function themeFor(map) {
    return THEMES[map.theme] || THEMES.sunset;
}

export function styleOf(theme, style) {
    return theme.styles[style] || { tex: 'plain', top: '#cccccc', side: '#aaaaaa', scale: 2 };
}

const materialCache = new Map();

// One Lambert material per theme/style/face (top or side), shared by every mesh using it.
export function surfaceMaterial(themeId, theme, style, part) {
    const key = `${themeId}:${style}:${part}`;
    if (materialCache.has(key)) return materialCache.get(key);
    const st = styleOf(theme, style);
    const texKind = part === 'top' && st.topTex ? st.topTex : st.tex;
    const mat = new THREE.MeshLambertMaterial({
        color: new THREE.Color(part === 'top' ? st.top : st.side),
        map: texture(texKind),
        vertexColors: true
    });
    if (st.opacity) {
        mat.transparent = true;
        mat.opacity = st.opacity;
        mat.depthWrite = false;
    }
    if (st.emissive) {
        mat.emissive = new THREE.Color(st.side);
        mat.emissiveIntensity = st.emissive;
    }
    materialCache.set(key, mat);
    return mat;
}

// Vertical sky gradient painted once per theme, used as the scene background.
export function skyTexture(theme) {
    const [canvas, ctx] = makeCanvas(8);
    canvas.height = 256;
    const g = ctx.createLinearGradient(0, 0, 0, 256);
    const stops = theme.sky;
    stops.forEach((c, i) => g.addColorStop(i / (stops.length - 1), c));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 8, 256);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
}

// Three-step ramp for toon-shaded characters and props.
let gradient = null;
export function toonGradient() {
    if (gradient) return gradient;
    const data = new Uint8Array([110, 110, 110, 255, 190, 190, 190, 255, 255, 255, 255, 255]);
    gradient = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
    gradient.minFilter = THREE.NearestFilter;
    gradient.magFilter = THREE.NearestFilter;
    gradient.generateMipmaps = false;
    gradient.needsUpdate = true;
    return gradient;
}
