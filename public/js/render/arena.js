// Builds the visible arena from the same solids the physics uses, so what you see is what
// you collide with. Static pieces are merged per material (few draw calls); moving
// platforms and see-through-able pieces stay separate.
import * as THREE from 'three';
import { RoundedBoxGeometry, mergeGeometries } from 'three';
import { rampHeight } from '../../shared/world.js';
import { themeFor, styleOf, surfaceMaterial, texture, toonGradient } from './themes.js';

const PROPS = new Set(['tree', 'cypress', 'snowman']);
const smooth01 = t => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

// ---------------------------------------------------------------------------
// Geometry

function boxGeometry(min, max, round = 0.07) {
    const w = max[0] - min[0];
    const h = max[1] - min[1];
    const d = max[2] - min[2];
    const r = Math.min(round, w * 0.3, h * 0.3, d * 0.3);
    const g = r > 0.02 ? new RoundedBoxGeometry(w, h, d, 2, r) : new THREE.BoxGeometry(w, h, d);
    g.translate((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    return g.index ? g.toNonIndexed() : g;
}

function cylGeometry(s) {
    const seg = Math.max(10, Math.min(28, Math.round(s.r * 22)));
    const g = new THREE.CylinderGeometry(s.r, s.r, s.y1 - s.y0, seg, 1);
    g.translate(s.x, (s.y0 + s.y1) / 2, s.z);
    return g.toNonIndexed();
}

function pushTri(out, a, b, c, center) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (Math.hypot(nx, ny, nz) < 1e-7) return;
    const cx = (a[0] + b[0] + c[0]) / 3 - center[0];
    const cy = (a[1] + b[1] + c[1]) / 3 - center[1];
    const cz = (a[2] + b[2] + c[2]) / 3 - center[2];
    if (nx * cx + ny * cy + nz * cz < 0) out.push(...a, ...c, ...b);
    else out.push(...a, ...b, ...c);
}

function rampGeometry(s) {
    const [x0, b, z0] = s.min;
    const [x1, , z1] = s.max;
    const h = (x, z) => rampHeight(s, x, z);
    const P = {
        b00: [x0, b, z0], b10: [x1, b, z0], b11: [x1, b, z1], b01: [x0, b, z1],
        t00: [x0, h(x0, z0), z0], t10: [x1, h(x1, z0), z0], t11: [x1, h(x1, z1), z1], t01: [x0, h(x0, z1), z1]
    };
    const quads = [
        ['t00', 't01', 't11', 't10'], ['b00', 'b10', 'b11', 'b01'],
        ['b00', 't00', 't10', 'b10'], ['b01', 'b11', 't11', 't01'],
        ['b00', 'b01', 't01', 't00'], ['b10', 't10', 't11', 'b11']
    ];
    const center = [(x0 + x1) / 2, (b + (s.yLow + s.yHigh) / 2) / 2, (z0 + z1) / 2];
    const pos = [];
    for (const q of quads) {
        const [a, bb, c, d] = q.map(k => P[k]);
        pushTri(pos, a, bb, c, center);
        pushTri(pos, a, c, d, center);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
}

function solidGeometry(s) {
    if (s.type === 'cyl') return cylGeometry(s);
    if (s.type === 'ramp') return rampGeometry(s);
    return boxGeometry(s.min, s.max);
}

// World-space texture coordinates (textures keep their real size on every block) and a
// vertex shade: a slight per-block tint plus darkening near the foot of walls.
function decorate(geo, scale, tint, bottom) {
    const pos = geo.attributes.position;
    const nor = geo.attributes.normal;
    const n = pos.count;
    const uv = new Float32Array(n * 2);
    const col = new Float32Array(n * 3);
    for (let i = 0; i < n; i += 3) {
        const nx = Math.abs(nor.getX(i) + nor.getX(i + 1) + nor.getX(i + 2));
        const ny = Math.abs(nor.getY(i) + nor.getY(i + 1) + nor.getY(i + 2));
        const nz = Math.abs(nor.getZ(i) + nor.getZ(i + 1) + nor.getZ(i + 2));
        for (let k = i; k < i + 3; k++) {
            const x = pos.getX(k);
            const y = pos.getY(k);
            const z = pos.getZ(k);
            let u, v;
            if (ny >= nx && ny >= nz) { u = x; v = z; }
            else if (nx >= nz) { u = z; v = y; }
            else { u = x; v = y; }
            uv[k * 2] = u / scale;
            uv[k * 2 + 1] = v / scale;
            let shade = tint;
            if (ny < 1.8) shade *= 0.66 + 0.34 * smooth01((y - bottom) / 1.2);
            col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = shade;
        }
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    return geo;
}

// Split a non-indexed geometry into upward faces (walkable tops) and the rest.
function splitTop(geo) {
    const names = ['position', 'normal', 'uv', 'color'];
    const top = names.map(() => []);
    const side = names.map(() => []);
    const nor = geo.attributes.normal;
    for (let i = 0; i < geo.attributes.position.count; i += 3) {
        const ny = (nor.getY(i) + nor.getY(i + 1) + nor.getY(i + 2)) / 3;
        const dst = ny > 0.6 ? top : side;
        names.forEach((name, a) => {
            const attr = geo.attributes[name];
            for (let k = i; k < i + 3; k++) {
                for (let c = 0; c < attr.itemSize; c++) dst[a].push(attr.array[k * attr.itemSize + c]);
            }
        });
    }
    const build = arrays => {
        if (!arrays[0].length) return null;
        const g = new THREE.BufferGeometry();
        names.forEach((name, a) => g.setAttribute(name, new THREE.Float32BufferAttribute(arrays[a], geo.attributes[name].itemSize)));
        return g;
    };
    geo.dispose();
    return [build(top), build(side)];
}

function tintFor(index) {
    const x = Math.sin(index * 127.1) * 43758.5453;
    return 0.93 + (x - Math.floor(x)) * 0.1;
}

// ---------------------------------------------------------------------------
// Props: trees, cypresses and snowmen stand where their collision cylinders are.

const propMaterials = new Map();
function propMaterial(color, toon = false) {
    const key = `${color}:${toon}`;
    if (!propMaterials.has(key)) {
        propMaterials.set(key, toon
            ? new THREE.MeshToonMaterial({ color, gradientMap: toonGradient() })
            : new THREE.MeshLambertMaterial({ color }));
    }
    return propMaterials.get(key);
}

function placed(geo, x, y, z, sx = 1, sy = 1, sz = 1) {
    geo.scale(sx, sy, sz);
    geo.translate(x, y, z);
    return geo;
}

function propParts(s, out) {
    const add = (color, geo) => {
        if (!out.has(color)) out.set(color, []);
        out.get(color).push(geo.index ? geo.toNonIndexed() : geo);
    };
    const h = s.y1 - s.y0;
    if (s.style === 'tree') {
        add('#6b4a32', placed(new THREE.CylinderGeometry(s.r * 0.45, s.r * 0.55, h * 0.35, 8), s.x, s.y0 + h * 0.17, s.z));
        const tiers = [[0.25, 2.1, 0.42], [0.5, 1.7, 0.36], [0.72, 1.25, 0.3]];
        for (const [at, wide, tall] of tiers) {
            add('#2f6d4f', placed(new THREE.ConeGeometry(s.r * wide, h * tall, 9), s.x, s.y0 + h * at + h * tall / 2, s.z));
            add('#f4f9ff', placed(new THREE.ConeGeometry(s.r * wide * 0.55, h * tall * 0.4, 9), s.x, s.y0 + h * at + h * tall * 0.82, s.z));
        }
    } else if (s.style === 'cypress') {
        add('#6b4a32', placed(new THREE.CylinderGeometry(s.r * 0.35, s.r * 0.4, h * 0.2, 8), s.x, s.y0 + h * 0.1, s.z));
        const body = new THREE.SphereGeometry(1, 10, 12);
        add('#2c5a38', placed(body, s.x, s.y0 + h * 0.56, s.z, s.r * 1.35, h * 0.47, s.r * 1.35));
    } else if (s.style === 'snowman') {
        const r1 = s.r;
        const r2 = s.r * 0.75;
        const r3 = s.r * 0.55;
        const y1 = s.y0 + r1 * 0.9;
        const y2 = y1 + r1 * 0.8 + r2 * 0.65;
        const y3 = y2 + r2 * 0.75 + r3 * 0.7;
        add('#fbfdff', placed(new THREE.SphereGeometry(r1, 14, 10), s.x, y1, s.z));
        add('#fbfdff', placed(new THREE.SphereGeometry(r2, 14, 10), s.x, y2, s.z));
        add('#fbfdff', placed(new THREE.SphereGeometry(r3, 14, 10), s.x, y3, s.z));
        add('#ff8a2b', placed(new THREE.ConeGeometry(0.06, 0.3, 8).rotateX(Math.PI / 2), s.x, y3, s.z + r3 + 0.12));
        add('#1d1d24', placed(new THREE.SphereGeometry(0.045, 6, 5), s.x - 0.1, y3 + 0.08, s.z + r3 * 0.9));
        add('#1d1d24', placed(new THREE.SphereGeometry(0.045, 6, 5), s.x + 0.1, y3 + 0.08, s.z + r3 * 0.9));
        add('#c0392b', placed(new THREE.TorusGeometry(r3 * 0.95, 0.06, 6, 16).rotateX(Math.PI / 2), s.x, y3 - r3 * 0.75, s.z));
    }
}

// ---------------------------------------------------------------------------
// Decor (no collision)

function decorParts(d, theme, out, animated) {
    const add = (color, geo) => {
        if (!out.has(color)) out.set(color, []);
        out.get(color).push(geo.index ? geo.toNonIndexed() : geo);
    };
    if (d.kind === 'tankRoof') {
        add('#6e4630', placed(new THREE.ConeGeometry(d.r * 1.08, 1.4, 20), d.x, d.y + 0.7, d.z));
    } else if (d.kind === 'dish') {
        const dish = new THREE.SphereGeometry(0.9, 16, 8, 0, Math.PI * 2, 0, Math.PI * 0.35);
        dish.rotateX(-0.9);
        add('#dfe5ea', placed(dish, d.x, d.y, d.z));
    } else if (d.kind === 'dome') {
        animated.push({ kind: 'dome', x: d.x, y: d.y, z: d.z, r: d.r });
    } else if (d.kind === 'fountainWater') {
        animated.push({ kind: 'water', x: d.x, y: d.y, z: d.z, r: d.r });
    } else if (d.kind === 'candles') {
        for (let i = -3; i <= 3; i++) {
            add('#f5ead2', placed(new THREE.CylinderGeometry(0.07, 0.07, 0.4, 8), d.x + i * 0.45, d.y - 0.1, d.z));
            animated.push({ kind: 'flame', x: d.x + i * 0.45, y: d.y + 0.16, z: d.z, size: 0.16 });
        }
    } else if (d.kind === 'flame') {
        add('#2b2530', placed(new THREE.CylinderGeometry(0.08, 0.12, d.y, 8), d.x, d.y / 2, d.z));
        animated.push({ kind: 'flame', x: d.x, y: d.y + 0.15, z: d.z, size: 0.32 });
    } else if (d.kind === 'billboard') {
        animated.push({ kind: 'billboard', x: d.x, y: d.y, z: d.z });
    }
}

// ---------------------------------------------------------------------------
// Backdrops: scenery outside the playable area, so the arena does not float in a void.

function backdrop(map, theme, group) {
    const b = map.bounds;
    const parts = new Map();
    const add = (color, geo) => {
        if (!parts.has(color)) parts.set(color, []);
        parts.get(color).push(geo.index ? geo.toNonIndexed() : geo);
    };
    const r = (() => {
        let a = map.id.charCodeAt(3) * 9973;
        return () => {
            a = (a * 16807) % 2147483647;
            return a / 2147483647;
        };
    })();
    const cx = (b.minX + b.maxX) / 2;
    const cz = (b.minZ + b.maxZ) / 2;
    const ring = (count, r0, r1, fn) => {
        for (let i = 0; i < count; i++) {
            const a = (i / count) * Math.PI * 2 + r() * 0.3;
            const d = r0 + r() * (r1 - r0);
            fn(cx + Math.cos(a) * d * 1.15, cz + Math.sin(a) * d * 0.9, a);
        }
    };
    let groundY = -0.05;

    if (map.theme === 'sunset') {
        groundY = -10;
        ring(34, 36, 70, (x, z) => {
            const w = 6 + r() * 9;
            const h = 6 + r() * 16;
            const tone = ['#6d4b6b', '#7b5371', '#5d4360', '#8a5b6e'][Math.floor(r() * 4)];
            add(tone, boxGeometry([x - w / 2, groundY, z - w / 2], [x + w / 2, groundY + h, z + w / 2], 0));
        });
        // the rooftop's own walls going down to the street
        add('#a45f4c', boxGeometry([b.minX - 0.4, groundY, b.minZ - 0.4], [b.maxX + 0.4, -1, b.maxZ + 0.4], 0));
    } else if (map.theme === 'snow') {
        ring(46, 26, 48, (x, z) => {
            const h = 4 + r() * 5;
            add('#2d6a50', placed(new THREE.ConeGeometry(h * 0.32, h, 8), x, h / 2, z));
            add('#f4f9ff', placed(new THREE.ConeGeometry(h * 0.16, h * 0.3, 8), x, h * 0.86, z));
        });
        ring(9, 90, 120, (x, z) => {
            const h = 25 + r() * 30;
            add('#c9d9e8', placed(new THREE.ConeGeometry(h * 0.9, h, 7), x, h / 2 - 2, z));
            add('#ffffff', placed(new THREE.ConeGeometry(h * 0.33, h * 0.37, 7), x, h * 0.82 - 2, z));
        });
    } else if (map.theme === 'courtyard') {
        const wallH = 5;
        const t = 1.2;
        const o = 3;
        const sides = [
            [[b.minX - o - t, 0, b.minZ - o - t], [b.maxX + o + t, wallH, b.minZ - o]],
            [[b.minX - o - t, 0, b.minZ - o - t], [b.minX - o, wallH, b.maxZ + o + t]],
            [[b.maxX + o, 0, b.minZ - o - t], [b.maxX + o + t, wallH, b.maxZ + o + t]]
        ];
        for (const [mn, mx] of sides) add('#c56d43', boxGeometry(mn, mx, 0));
        // arches along the back wall
        for (let x = b.minX; x <= b.maxX; x += 4) {
            add('#7a3e26', boxGeometry([x - 1, 0.2, b.minZ - o - 0.02], [x + 1, 3.2, b.minZ - o + 0.05], 0));
            const arch = new THREE.CylinderGeometry(1, 1, 0.07, 14, 1, false, 0, Math.PI);
            arch.rotateZ(Math.PI / 2).rotateY(Math.PI / 2);
            add('#7a3e26', placed(arch, x, 3.2, b.minZ - o + 0.015));
        }
        for (const [x, z] of [[b.minX - o, b.minZ - o], [b.maxX + o, b.minZ - o]]) {
            add('#f3efe8', placed(new THREE.CylinderGeometry(1.1, 1.3, 11, 14), x, 5.5, z));
            const domePts = [];
            for (let i = 0; i <= 10; i++) {
                const tt = i / 10;
                domePts.push(new THREE.Vector2(Math.max(0.02, 1.4 * Math.sin(Math.PI * Math.min(1, tt * 1.1)) * (1 - tt * 0.3)), tt * 2.2));
            }
            add('#f7f3ea', placed(new THREE.LatheGeometry(domePts, 16), x, 11, z));
        }
        ring(20, 34, 50, (x, z) => {
            add('#2c5a38', placed(new THREE.SphereGeometry(1, 8, 8), x, 3.5, z, 1.2, 3.5, 1.2));
        });
    } else if (map.theme === 'cathedral') {
        const wallH = 18;
        const o = 3;
        const t = 1.5;
        add('#4a3f57', boxGeometry([b.minX - o - t, 0, b.minZ - o - t], [b.maxX + o + t, wallH, b.minZ - o], 0));
        add('#4a3f57', boxGeometry([b.minX - o - t, 0, b.minZ - o - t], [b.minX - o, wallH, b.maxZ + o + t], 0));
        add('#4a3f57', boxGeometry([b.maxX + o, 0, b.minZ - o - t], [b.maxX + o + t, wallH, b.maxZ + o + t], 0));
        for (let x = b.minX + 2; x <= b.maxX - 2; x += 6) {
            add('#5a4e68', boxGeometry([x - 0.8, 0, b.minZ - o - 0.6], [x + 0.8, wallH, b.minZ - o + 0.4], 0));
        }
    } else if (map.theme === 'bunker') {
        ring(14, 70, 95, (x, z) => {
            const h = 10 + r() * 12;
            add('#7d8160', placed(new THREE.SphereGeometry(1, 10, 6), x, -2, z, 18 + r() * 10, h, 14 + r() * 8));
        });
        const o = 2.5;
        const posts = [];
        for (let x = b.minX - o; x <= b.maxX + o; x += 3) posts.push([x, b.minZ - o], [x, b.maxZ + o]);
        for (let z = b.minZ - o; z <= b.maxZ + o; z += 3) posts.push([b.minX - o, z], [b.maxX + o, z]);
        for (const [x, z] of posts) add('#4d4a3c', placed(new THREE.CylinderGeometry(0.06, 0.06, 1.8, 5), x, 0.9, z));
        for (const y of [0.7, 1.3, 1.7]) {
            add('#3a382d', boxGeometry([b.minX - o, y, b.minZ - o - 0.02], [b.maxX + o, y + 0.03, b.minZ - o + 0.02], 0));
            add('#3a382d', boxGeometry([b.minX - o - 0.02, y, b.minZ - o], [b.minX - o + 0.02, y + 0.03, b.maxZ + o], 0));
            add('#3a382d', boxGeometry([b.maxX + o - 0.02, y, b.minZ - o], [b.maxX + o + 0.02, y + 0.03, b.maxZ + o], 0));
        }
        for (const [x, z] of [[b.minX - 7, b.minZ - 6], [b.maxX + 7, b.minZ - 6]]) {
            for (const [ox, oz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
                add('#5a5440', placed(new THREE.CylinderGeometry(0.12, 0.12, 7, 6), x + ox, 3.5, z + oz));
            }
            add('#6b6450', boxGeometry([x - 1.6, 7, z - 1.6], [x + 1.6, 7.3, z + 1.6], 0));
            add('#6b6450', boxGeometry([x - 1.5, 7.3, z - 1.5], [x + 1.5, 8.4, z - 1.3], 0));
            add('#4d4a3c', placed(new THREE.ConeGeometry(2.3, 1.2, 4).rotateY(Math.PI / 4), x, 9, z));
        }
    }

    for (const [color, list] of parts) {
        const mesh = new THREE.Mesh(mergeGeometries(list), propMaterial(color));
        mesh.receiveShadow = false;
        group.add(mesh);
        list.forEach(g => g.dispose());
    }

    const ground = new THREE.Mesh(
        new THREE.PlaneGeometry(600, 600).rotateX(-Math.PI / 2),
        new THREE.MeshLambertMaterial({ color: theme.ground })
    );
    ground.position.set(cx, groundY, cz);
    group.add(ground);
}

// Low walls around the edge so the invisible boundary reads as a wall. Lower at the front
// (south), between the camera and the players.
function edgeWalls(map, theme, buckets) {
    const b = map.bounds;
    const t = 0.5;
    const { style, height, south } = theme.edge;
    const walls = [
        [[b.minX - t, 0, b.minZ - t], [b.maxX + t, height, b.minZ]],
        [[b.minX - t, 0, b.maxZ], [b.maxX + t, south, b.maxZ + t]],
        [[b.minX - t, 0, b.minZ], [b.minX, height, b.maxZ]],
        [[b.maxX, 0, b.minZ], [b.maxX + t, height, b.maxZ]]
    ];
    const st = styleOf(theme, style);
    walls.forEach(([mn, mx], i) => {
        const geo = decorate(boxGeometry(mn, mx, 0.05), st.scale, tintFor(900 + i), 0);
        const [top, side] = splitTop(geo);
        if (top) push(buckets, `${style}:top`, top);
        if (side) push(buckets, `${style}:side`, side);
    });
}

function push(map, key, value) {
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(value);
}

// ---------------------------------------------------------------------------

export class ArenaView {
    constructor(stage, map, world) {
        this.stage = stage;
        this.map = map;
        this.world = world;
        this.theme = themeFor(map);
        this.group = new THREE.Group();
        this.group.name = `arena-${map.id}`;
        this.movers = [];
        this.faders = [];
        this.pads = [];
        this.waters = [];
        this.flames = [];
        this.time = 0;
        stage.applyTheme(this.theme, map.bounds);
        this.build();
        stage.scene.add(this.group);
        stage.bakeShadows();
    }

    build() {
        const { theme, map, world } = this;
        const themeId = map.theme;
        const buckets = new Map();
        const props = new Map();
        const animated = [];

        world.solids.forEach((s, i) => {
            if (s.style === 'invisible') return;
            if (PROPS.has(s.style)) { propParts(s, props); return; }
            const st = styleOf(theme, s.style);
            const bottom = s.type === 'cyl' ? s.y0 : s.min[1];
            const geo = decorate(solidGeometry(s.motion ? { ...s, min: s.baseMin, max: s.baseMax } : s), st.scale, tintFor(i), bottom);
            const [top, side] = splitTop(geo);

            if (s.motion || s.fade) {
                const g = new THREE.Group();
                const mats = [];
                for (const [part, pg] of [['top', top], ['side', side]]) {
                    if (!pg) continue;
                    let mat = surfaceMaterial(themeId, theme, s.style, part);
                    if (s.fade) {
                        mat = mat.clone();
                        mat.transparent = true;
                        mats.push(mat);
                    }
                    const mesh = new THREE.Mesh(pg, mat);
                    mesh.castShadow = !s.motion && !st.opacity;
                    mesh.receiveShadow = true;
                    g.add(mesh);
                }
                this.group.add(g);
                if (s.motion) this.movers.push({ group: g, id: s.id });
                if (s.fade) this.faders.push({ group: g, solid: s, mats, opacity: 1 });
                return;
            }
            if (top) push(buckets, `${s.style}:top`, top);
            if (side) push(buckets, `${s.style}:side`, side);
        });

        edgeWalls(map, theme, buckets);

        for (const [key, list] of buckets) {
            const [style, part] = key.split(':');
            const mat = surfaceMaterial(themeId, theme, style, part);
            const mesh = new THREE.Mesh(mergeGeometries(list), mat);
            mesh.castShadow = !mat.transparent;
            mesh.receiveShadow = true;
            this.group.add(mesh);
            list.forEach(g => g.dispose());
        }

        for (const d of map.decor || []) decorParts(d, theme, props, animated);
        for (const [color, list] of props) {
            const mesh = new THREE.Mesh(mergeGeometries(list), propMaterial(color, true));
            mesh.castShadow = true;
            mesh.receiveShadow = true;
            this.group.add(mesh);
            list.forEach(g => g.dispose());
        }

        backdrop(map, theme, this.group);
        this.buildPads();
        this.buildWater(animated);
        this.buildAnimated(animated);
    }

    buildPads() {
        const ringTex = texture('blob');
        for (const p of this.world.pads) {
            const g = new THREE.Group();
            g.position.set(p.x, p.y, p.z);
            const base = new THREE.Mesh(new THREE.CylinderGeometry(p.r + 0.12, p.r + 0.22, 0.14, 24), propMaterial('#2b2733'));
            base.position.y = 0.07;
            base.receiveShadow = true;
            const top = new THREE.Mesh(
                new THREE.CylinderGeometry(p.r, p.r, 0.06, 24),
                new THREE.MeshBasicMaterial({ color: '#3cd6c5' })
            );
            top.position.y = 0.16;
            const glow = new THREE.Mesh(
                new THREE.PlaneGeometry(p.r * 3.4, p.r * 3.4).rotateX(-Math.PI / 2),
                new THREE.MeshBasicMaterial({ map: ringTex, color: '#3cd6c5', transparent: true, opacity: 0.5, depthWrite: false, blending: THREE.AdditiveBlending })
            );
            glow.position.y = 0.2;
            g.add(base, top, glow);
            // chevrons show which way a directional pad throws you
            const [dx, dz] = p.dir || [0, 0];
            if (dx || dz) {
                const chevron = new THREE.Mesh(
                    new THREE.ConeGeometry(0.28, 0.5, 3).rotateX(Math.PI / 2),
                    new THREE.MeshBasicMaterial({ color: '#ffffff' })
                );
                chevron.position.set(dx * 0.2, 0.25, dz * 0.2);
                chevron.rotation.y = Math.atan2(dx, dz);
                chevron.scale.y = 0.3;
                g.add(chevron);
            }
            this.group.add(g);
            this.pads.push({ group: g, top, glow, pad: p, bounce: 0 });
        }
    }

    buildWater(animated) {
        const tex = texture('water').clone();
        tex.needsUpdate = true;
        tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
        const mat = new THREE.MeshLambertMaterial({
            color: '#3fb7c4',
            map: tex,
            transparent: true,
            opacity: 0.72,
            depthWrite: false
        });
        this.waterTex = tex;
        for (const w of this.world.water) {
            const width = w.max[0] - w.min[0];
            const depth = w.max[1] - w.min[1];
            const geo = new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2);
            const uv = geo.attributes.uv;
            for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * width / 3, uv.getY(i) * depth / 3);
            const mesh = new THREE.Mesh(geo, mat);
            mesh.position.set((w.min[0] + w.max[0]) / 2, w.y + 0.28, (w.min[1] + w.max[1]) / 2);
            mesh.receiveShadow = true;
            this.group.add(mesh);
        }
        for (const a of animated) {
            if (a.kind !== 'water') continue;
            const mesh = new THREE.Mesh(new THREE.CircleGeometry(a.r, 24).rotateX(-Math.PI / 2), mat);
            mesh.position.set(a.x, a.y + 0.02, a.z);
            this.group.add(mesh);
        }
    }

    buildAnimated(animated) {
        const glowTex = texture('blob');
        for (const a of animated) {
            if (a.kind === 'flame') {
                const g = new THREE.Group();
                g.position.set(a.x, a.y, a.z);
                const core = new THREE.Mesh(new THREE.ConeGeometry(a.size * 0.35, a.size * 1.2, 6), new THREE.MeshBasicMaterial({ color: '#ffd66b' }));
                const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: '#ff9a3c', transparent: true, opacity: 0.55, depthWrite: false, blending: THREE.AdditiveBlending }));
                halo.scale.setScalar(a.size * 4);
                g.add(core, halo);
                this.group.add(g);
                this.flames.push({ core, halo, size: a.size, seed: Math.random() * 10 });
            } else if (a.kind === 'dome') {
                // onion dome over the chhatri; fades with the roof under it
                const pts = [];
                for (let i = 0; i <= 14; i++) {
                    const t = i / 14;
                    const bulge = Math.sin(Math.PI * Math.min(1, t * 1.2)) * (1 - t * 0.2);
                    pts.push(new THREE.Vector2(Math.max(0.03, a.r * bulge), t * a.r * 1.5));
                }
                const mat = new THREE.MeshToonMaterial({ color: '#f7f3ea', gradientMap: toonGradient(), transparent: true });
                const dome = new THREE.Mesh(new THREE.LatheGeometry(pts, 22), mat);
                const finial = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.7, 8), mat);
                finial.position.y = a.r * 1.5 + 0.3;
                const g = new THREE.Group();
                g.position.set(a.x, a.y, a.z);
                g.add(dome, finial);
                dome.castShadow = true;
                this.group.add(g);
                const solid = { type: 'box', min: [a.x - a.r, a.y, a.z - a.r], max: [a.x + a.r, a.y + a.r * 1.6, a.z + a.r] };
                this.faders.push({ group: g, solid, mats: [mat], opacity: 1 });
            } else if (a.kind === 'billboard') {
                const canvas = document.createElement('canvas');
                canvas.width = 512;
                canvas.height = 192;
                const ctx = canvas.getContext('2d');
                ctx.fillStyle = '#1b1622';
                ctx.fillRect(0, 0, 512, 192);
                ctx.fillStyle = '#ff4d29';
                ctx.font = '900 132px Outfit, system-ui, sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillText('TAG', 256, 104);
                const tex = new THREE.CanvasTexture(canvas);
                tex.colorSpace = THREE.SRGBColorSpace;
                const board = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.5), new THREE.MeshBasicMaterial({ map: tex, fog: false }));
                board.position.set(a.x, a.y + 6.5, a.z);
                const legs = new THREE.Mesh(new THREE.BoxGeometry(10, 0.3, 0.3), propMaterial('#3b3340'));
                legs.position.set(a.x, a.y + 4.1, a.z - 0.2);
                const postL = new THREE.Mesh(new THREE.BoxGeometry(0.3, 4.4, 0.3), propMaterial('#3b3340'));
                postL.position.set(a.x - 4, a.y + 2.2, a.z - 0.2);
                const postR = postL.clone();
                postR.position.x = a.x + 4;
                this.group.add(board, legs, postL, postR);
            }
        }
    }

    // focus: the local player's position (for see-through), or null.
    update(dt, focus) {
        this.time += dt;
        const t = this.time;
        for (const m of this.movers) {
            const s = this.world.solids[m.id];
            m.group.position.set(s.min[0] - s.baseMin[0], s.min[1] - s.baseMin[1], s.min[2] - s.baseMin[2]);
        }
        for (const p of this.pads) {
            p.bounce = Math.max(0, p.bounce - dt * 3);
            const pulse = 0.5 + 0.5 * Math.sin(t * 4 + p.pad.id);
            p.glow.material.opacity = 0.3 + pulse * 0.35 + p.bounce * 0.5;
            p.top.position.y = 0.16 + Math.sin(p.bounce * Math.PI) * 0.12;
        }
        if (this.waterTex) {
            this.waterTex.offset.x = t * 0.03;
            this.waterTex.offset.y = t * 0.017;
        }
        for (const f of this.flames) {
            const k = 0.85 + 0.25 * Math.sin(t * 13 + f.seed) * Math.sin(t * 7.3 + f.seed * 2);
            f.core.scale.set(1, k, 1);
            f.halo.material.opacity = 0.4 + 0.2 * k;
        }
        this.updateFaders(dt, focus);
    }

    // A new round on the same arena brings a new collision world (movers live there).
    setWorld(world) {
        this.world = world;
    }

    padBounce(id) {
        const p = this.pads.find(q => q.pad.id === id);
        if (p) p.bounce = 1;
    }

    // Pieces marked `fade` go see-through while they hide the local player from the camera.
    updateFaders(dt, focus) {
        if (!this.faders.length) return;
        const cam = this.stage.camera.position;
        for (const f of this.faders) {
            let target = 1;
            if (focus && segmentHitsSolid(cam, focus, f.solid)) target = 0.22;
            const k = 1 - Math.exp(-dt * 10);
            f.opacity += (target - f.opacity) * k;
            for (const m of f.mats) {
                m.opacity = f.opacity;
                m.depthWrite = f.opacity > 0.97;
            }
        }
    }

    dispose() {
        this.stage.scene.remove(this.group);
        this.group.traverse(o => {
            if (o.geometry) o.geometry.dispose();
            if (o.material && o.material.map && o.material.map === this.waterTex) this.waterTex.dispose();
        });
        for (const f of this.faders) f.mats.forEach(m => m.dispose());
    }
}

const tmpDir = new THREE.Vector3();

function segmentHitsSolid(a, b, s) {
    let min, max;
    if (s.type === 'cyl') {
        min = [s.x - s.r, s.y0, s.z - s.r];
        max = [s.x + s.r, s.y1, s.z + s.r];
    } else {
        min = s.min;
        max = s.max;
    }
    tmpDir.subVectors(b, a);
    let t0 = 0;
    let t1 = 1;
    const o = [a.x, a.y, a.z];
    const d = [tmpDir.x, tmpDir.y, tmpDir.z];
    for (let i = 0; i < 3; i++) {
        const pad = i === 1 ? 0 : 0.35;
        if (Math.abs(d[i]) < 1e-9) {
            if (o[i] < min[i] - pad || o[i] > max[i] + pad) return false;
            continue;
        }
        let ta = (min[i] - pad - o[i]) / d[i];
        let tb = (max[i] + pad - o[i]) / d[i];
        if (ta > tb) [ta, tb] = [tb, ta];
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        if (t0 > t1) return false;
    }
    return t1 > 0 && t0 < 0.98;
}
