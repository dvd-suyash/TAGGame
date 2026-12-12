// Navigation graph for bots. Built once per map from the static geometry:
// nodes on a grid over every walkable surface, linked by walk, jump, drop and pad
// edges. Jump/drop/pad edges are only kept if a simulated character actually makes it.
import * as C from './constants.js';
import { World, clamp } from './world.js';
import { createCharacter, stepCharacter } from './physics.js';

export const EDGE_WALK = 0;
export const EDGE_JUMP = 1;
export const EDGE_DROP = 2;
export const EDGE_PAD = 3;

const GRID = 1.5;
const navCache = new Map();

export function getNav(map) {
    let nav = navCache.get(map.id);
    if (!nav) {
        nav = new NavGraph(map);
        navCache.set(map.id, nav);
    }
    return nav;
}

class MinHeap {
    constructor() { this.ids = []; this.keys = []; }
    get size() { return this.ids.length; }
    push(id, key) {
        const ids = this.ids;
        const keys = this.keys;
        let i = ids.length;
        ids.push(id); keys.push(key);
        while (i > 0) {
            const p = (i - 1) >> 1;
            if (keys[p] <= key) break;
            ids[i] = ids[p]; keys[i] = keys[p];
            i = p;
        }
        ids[i] = id; keys[i] = key;
    }
    pop() {
        const ids = this.ids;
        const keys = this.keys;
        const top = ids[0];
        const lastId = ids.pop();
        const lastKey = keys.pop();
        const n = ids.length;
        if (n > 0) {
            let i = 0;
            while (true) {
                let l = i * 2 + 1;
                if (l >= n) break;
                const r = l + 1;
                if (r < n && keys[r] < keys[l]) l = r;
                if (keys[l] >= lastKey) break;
                ids[i] = ids[l]; keys[i] = keys[l];
                i = l;
            }
            ids[i] = lastId; keys[i] = lastKey;
        }
        return top;
    }
}

export class NavGraph {
    constructor(map) {
        const started = Date.now();
        // Moving platforms are left out: bots plan only on static ground.
        this.world = new World({ ...map, solids: map.solids.filter(s => !s.motion) });
        this.nodes = [];
        this.cells = new Map();
        this.build();
        this.buildMs = Date.now() - started;
    }

    key(ix, iz) { return ix * 1000 + iz; }
    cellOf(x, z) {
        return [Math.floor((x - this.world.bounds.minX) / GRID), Math.floor((z - this.world.bounds.minZ) / GRID)];
    }

    addNode(x, y, z, sid, padId = -1) {
        const id = this.nodes.length;
        const node = { id, x, y, z, sid, padId, edges: [], boundary: false };
        this.nodes.push(node);
        const [ix, iz] = this.cellOf(x, z);
        const k = this.key(ix, iz);
        if (!this.cells.has(k)) this.cells.set(k, []);
        this.cells.get(k).push(id);
        return node;
    }

    nodesNear(x, z, radius) {
        const out = [];
        const [cx, cz] = this.cellOf(x, z);
        const span = Math.ceil(radius / GRID);
        for (let ix = cx - span; ix <= cx + span; ix++) {
            for (let iz = cz - span; iz <= cz + span; iz++) {
                const list = this.cells.get(this.key(ix, iz));
                if (!list) continue;
                for (const id of list) {
                    const n = this.nodes[id];
                    if ((n.x - x) ** 2 + (n.z - z) ** 2 <= radius * radius) out.push(n);
                }
            }
        }
        return out;
    }

    onPad(x, z, y, extra = 0) {
        for (const p of this.world.pads) {
            if ((x - p.x) ** 2 + (z - p.z) ** 2 < (p.r + extra) ** 2 && Math.abs(y - p.y) < 0.3) return p;
        }
        return null;
    }

    tryNode(x, h, z) {
        const w = this.world;
        const sup = w.support(x, z, h);
        if (sup.id < 0 || Math.abs(sup.h - h) > 0.02) return;
        if (w.solids[sup.id].noNav) return;
        if (w.blocked(x, z, h, C.PLAYER_RADIUS + 0.06)) return;
        // Stay clear of ledges: the ground 0.75 m away must not drop off. On a ramp the
        // expected height follows the slope.
        const base = w.solids[sup.id];
        for (const [ox, oz] of [[0.75, 0], [-0.75, 0], [0, 0.75], [0, -0.75]]) {
            const px = x + ox;
            const pz = z + oz;
            let expected = h;
            if (base.type === 'ramp' && px >= base.min[0] && px <= base.max[0] && pz >= base.min[2] && pz <= base.max[2]) {
                expected = rampTop(base, px, pz);
            }
            const s2 = w.support(px, pz, Math.max(h, expected));
            if (s2.id < 0 || s2.h < Math.min(h, expected) - 0.3) return;
        }
        if (this.onPad(x, z, h, 0.55)) return;
        this.addNode(x, h, z, sup.id);
    }

    // Straight walk from a to b without falling or hitting a wall.
    walkable(a, b) {
        const w = this.world;
        const dx = b.x - a.x;
        const dz = b.z - a.z;
        const len = Math.hypot(dx, dz);
        const n = Math.max(2, Math.ceil(len / 0.25));
        let y = a.y;
        for (let i = 1; i <= n; i++) {
            const t = i / n;
            const x = a.x + dx * t;
            const z = a.z + dz * t;
            const s = w.support(x, z, y);
            if (s.id < 0) return false;
            if (s.h < y - C.GROUND_SNAP + 0.01) return false;
            if (w.solids[s.id].noNav) return false;
            if (w.blocked(x, z, s.h, C.PLAYER_RADIUS - 0.04)) return false;
            const pad = this.onPad(x, z, s.h);
            if (pad && b.padId !== pad.id) return false;
            y = s.h;
        }
        return Math.abs(y - b.y) < 0.05;
    }

    // Simulate a drop or jump from a toward b. Returns flight time or -1.
    simulate(a, b, jump, maxSteps = 120) {
        const c = createCharacter(a.x, a.y, a.z);
        c.groundId = a.sid;
        const inp = { mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false };
        let left = false;
        for (let i = 0; i < maxSteps; i++) {
            const dx = b.x - c.x;
            const dz = b.z - c.z;
            const d = Math.hypot(dx, dz);
            if (d > 0.15) { inp.mx = dx / d; inp.mz = dz / d; } else { inp.mx = 0; inp.mz = 0; }
            inp.jumpPressed = jump && i === 0;
            inp.jump = jump && i * C.DT < 0.42;
            stepCharacter(this.world, c, inp, C.DT);
            if (!c.grounded) {
                left = true;
            } else if (left) {
                const ok = Math.hypot(b.x - c.x, b.z - c.z) < 0.85 && Math.abs(c.y - b.y) < 0.08;
                return ok ? (i + 1) * C.DT : -1;
            } else if (!jump && i > 50) {
                return -1;
            }
        }
        return -1;
    }

    link(a, b, type, cost) {
        a.edges.push({ to: b.id, type, cost });
    }

    build() {
        const w = this.world;
        const b = w.bounds;

        // 1. nodes on every walkable surface
        for (let x = b.minX + GRID / 2; x < b.maxX; x += GRID) {
            for (let z = b.minZ + GRID / 2; z < b.maxZ; z += GRID) {
                const heights = new Set();
                for (const s of w.near(x, z, 0.01)) {
                    if (s.style === 'invisible' || s.noNav) continue;
                    const inside = s.type === 'cyl'
                        ? (x - s.x) ** 2 + (z - s.z) ** 2 <= s.r * s.r
                        : x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2];
                    if (!inside) continue;
                    const top = s.type === 'ramp' ? rampTop(s, x, z) : (s.type === 'cyl' ? s.y1 : s.max[1]);
                    heights.add(Math.round(top * 1000) / 1000);
                }
                for (const h of heights) this.tryNode(x, h, z);
            }
        }
        for (const p of w.pads) {
            const sup = w.support(p.x, p.z, p.y);
            this.addNode(p.x, p.y, p.z, sup.id, p.id);
        }

        // 2. walk edges between near neighbours
        for (const a of this.nodes) {
            if (a.padId >= 0) continue;
            let neighbours = 0;
            for (const n of this.nodesNear(a.x, a.z, 2.2)) {
                if (n === a || Math.abs(n.y - a.y) > 1.6) continue;
                if (this.walkable(a, n)) {
                    this.link(a, n, EDGE_WALK, Math.hypot(n.x - a.x, n.z - a.z, (n.y - a.y) * 0.5) / C.MOVE_SPEED);
                    neighbours++;
                }
            }
            a.boundary = neighbours < 8;
        }
        // bridge single missing cells for boundary nodes
        for (const a of this.nodes) {
            if (!a.boundary || a.padId >= 0) continue;
            for (const n of this.nodesNear(a.x, a.z, 3.4)) {
                if (n === a || a.edges.some(e => e.to === n.id)) continue;
                const d = Math.hypot(n.x - a.x, n.z - a.z);
                if (d <= 2.2 || Math.abs(n.y - a.y) > 1.6) continue;
                if (this.walkable(a, n)) this.link(a, n, EDGE_WALK, d / C.MOVE_SPEED);
            }
        }

        // 3. jump and drop edges from boundary nodes to other surfaces
        for (const a of this.nodes) {
            if (!a.boundary || a.padId >= 0) continue;
            const bySurface = new Map();
            for (const n of this.nodesNear(a.x, a.z, 6.0)) {
                if (n === a || n.sid === a.sid) continue;
                const dy = n.y - a.y;
                if (dy > 1.75 || dy < -8) continue;
                const d = Math.hypot(n.x - a.x, n.z - a.z);
                if (d < 0.6) continue;
                if (a.edges.some(e => e.to === n.id)) continue;
                const top = Math.max(a.y, n.y) + 1.25;
                if (w.segmentBlocked(a.x, top, a.z, n.x, top, n.z)) continue;
                const list = bySurface.get(n.sid) || [];
                list.push({ n, d });
                bySurface.set(n.sid, list);
            }
            for (const list of bySurface.values()) {
                list.sort((p, q) => p.d - q.d);
                let made = 0;
                for (const { n, d } of list) {
                    if (made >= 2) break;
                    if (n.y < a.y - 0.4) {
                        const t = this.simulate(a, n, false);
                        if (t > 0) { this.link(a, n, EDGE_DROP, t + 0.05); made++; continue; }
                    }
                    if (n.y - a.y > -8 && d <= 5.6) {
                        const t = this.simulate(a, n, true);
                        if (t > 0) { this.link(a, n, EDGE_JUMP, t + 0.2); made++; }
                    }
                }
            }
        }

        // 4. pad edges: launch and steer to reachable nodes
        for (const a of this.nodes) {
            if (a.padId < 0) continue;
            const bySurface = new Map();
            for (const n of this.nodesNear(a.x, a.z, 11)) {
                if (n === a || n.padId >= 0 || n.y < a.y - 0.5) continue;
                const d = Math.hypot(n.x - a.x, n.z - a.z);
                // same-level targets only count when the pad vaults you somewhere far
                if (n.y < a.y + 0.4 && d < 4.5) continue;
                const key = n.y < a.y + 0.4 ? `${n.sid}:${Math.round(Math.atan2(n.z - a.z, n.x - a.x) / (Math.PI / 4))}` : n.sid;
                const list = bySurface.get(key) || [];
                list.push({ n, d });
                bySurface.set(key, list);
            }
            for (const list of bySurface.values()) {
                list.sort((p, q) => p.d - q.d);
                let made = 0;
                for (const { n } of list) {
                    if (made >= 3) break;
                    const t = this.simulate(a, n, false, 150);
                    if (t > 0) { this.link(a, n, EDGE_PAD, t + 0.1); made++; }
                }
            }
        }

        // 5. keep only nodes that are reachable from the main area and can get back to it
        this.buildReverse();
        const hub = this.nearestRaw(...(this.world.spawns[0] || [0, 0, 0]));
        if (hub >= 0) {
            const fwd = this.dijkstra(hub).dist;
            const back = this.dijkstra(hub, true).dist;
            const keep = this.nodes.map(n => Number.isFinite(fwd[n.id]) && Number.isFinite(back[n.id]));
            this.compact(keep);
        }
        this.edgeCount = this.nodes.reduce((sum, n) => sum + n.edges.length, 0);
    }

    buildReverse() {
        this.reverse = this.nodes.map(() => []);
        for (const a of this.nodes) {
            for (const e of a.edges) this.reverse[e.to].push({ to: a.id, type: e.type, cost: e.cost });
        }
    }

    compact(keep) {
        const remap = new Int32Array(this.nodes.length).fill(-1);
        const nodes = [];
        this.nodes.forEach((n, i) => {
            if (!keep[i]) return;
            remap[i] = nodes.length;
            nodes.push(n);
        });
        for (const n of nodes) {
            n.id = remap[n.id];
            n.edges = n.edges.filter(e => remap[e.to] >= 0).map(e => ({ ...e, to: remap[e.to] }));
        }
        this.nodes = nodes;
        this.cells = new Map();
        for (const n of nodes) {
            const [ix, iz] = this.cellOf(n.x, n.z);
            const k = this.key(ix, iz);
            if (!this.cells.has(k)) this.cells.set(k, []);
            this.cells.get(k).push(n.id);
        }
        this.buildReverse();
    }

    nearestRaw(x, y, z) {
        let best = -1;
        let bestD = Infinity;
        for (const n of this.nodes) {
            const d = (n.x - x) ** 2 + (n.z - z) ** 2 + ((n.y - y) * 2) ** 2;
            if (d < bestD) { bestD = d; best = n.id; }
        }
        return best;
    }

    // Nearest node to a position, preferring the same level.
    nearest(x, y, z, maxRadius = 6) {
        let best = -1;
        let bestScore = Infinity;
        for (let r = 2.2; r <= maxRadius + 0.01; r += 2) {
            for (const n of this.nodesNear(x, z, r)) {
                const dy = n.y - y;
                if (dy > 0.9 || dy < -2.5) continue;
                const score = Math.hypot(n.x - x, n.z - z) + Math.abs(dy) * 2.5;
                if (score < bestScore) { bestScore = score; best = n.id; }
            }
            if (best >= 0) return best;
        }
        return best;
    }

    // Single-source shortest paths (seconds). `reverse` gives times *to* the source instead.
    dijkstra(source, reverse = false, maxCost = Infinity) {
        const n = this.nodes.length;
        const dist = new Float64Array(n).fill(Infinity);
        const prev = new Int32Array(n).fill(-1);
        if (source < 0) return { dist, prev };
        const heap = new MinHeap();
        dist[source] = 0;
        heap.push(source, 0);
        while (heap.size) {
            const u = heap.pop();
            const du = dist[u];
            if (du > maxCost) break;
            const edges = reverse ? this.reverse[u] : this.nodes[u].edges;
            for (let i = 0; i < edges.length; i++) {
                const e = edges[i];
                const nd = du + e.cost;
                if (nd < dist[e.to]) {
                    dist[e.to] = nd;
                    prev[e.to] = u;
                    heap.push(e.to, nd);
                }
            }
        }
        return { dist, prev };
    }

    // A* path as a list of node ids (start excluded), or null.
    path(from, to) {
        if (from < 0 || to < 0) return null;
        if (from === to) return [];
        const n = this.nodes.length;
        const g = new Float64Array(n).fill(Infinity);
        const prev = new Int32Array(n).fill(-1);
        const goal = this.nodes[to];
        const h = id => Math.hypot(this.nodes[id].x - goal.x, this.nodes[id].z - goal.z) / (C.MOVE_SPEED * 1.6);
        const heap = new MinHeap();
        g[from] = 0;
        heap.push(from, h(from));
        let expanded = 0;
        while (heap.size) {
            const u = heap.pop();
            if (u === to) break;
            if (++expanded > 6000) return null;
            for (const e of this.nodes[u].edges) {
                const ng = g[u] + e.cost;
                if (ng < g[e.to]) {
                    g[e.to] = ng;
                    prev[e.to] = u;
                    heap.push(e.to, ng + h(e.to));
                }
            }
        }
        if (prev[to] < 0) return null;
        return unwind(prev, from, to);
    }

    edgeBetween(a, b) {
        const node = this.nodes[a];
        if (!node) return null;
        for (const e of node.edges) if (e.to === b) return e;
        return null;
    }
}

export function unwind(prev, from, to) {
    const out = [];
    let cur = to;
    let guard = 0;
    while (cur !== from && cur >= 0 && guard++ < 4000) {
        out.push(cur);
        cur = prev[cur];
    }
    if (cur !== from) return null;
    out.reverse();
    return out;
}

function rampTop(s, x, z) {
    let t;
    switch (s.dir) {
        case 'x+': t = (x - s.min[0]) / (s.max[0] - s.min[0]); break;
        case 'x-': t = (s.max[0] - x) / (s.max[0] - s.min[0]); break;
        case 'z+': t = (z - s.min[2]) / (s.max[2] - s.min[2]); break;
        default: t = (s.max[2] - z) / (s.max[2] - s.min[2]); break;
    }
    return s.yLow + (s.yHigh - s.yLow) * clamp(t, 0, 1);
}
