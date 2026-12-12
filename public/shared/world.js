// Collision world built from a map definition. Pure math, no DOM: runs in Node and the browser.
import { PLAYER_RADIUS, PLAYER_HEIGHT, STEP_HEIGHT, SUPPORT_RADIUS } from './constants.js';

export const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function rampHeight(s, x, z) {
    let t;
    switch (s.dir) {
        case 'x+': t = (x - s.min[0]) / (s.max[0] - s.min[0]); break;
        case 'x-': t = (s.max[0] - x) / (s.max[0] - s.min[0]); break;
        case 'z+': t = (z - s.min[2]) / (s.max[2] - s.min[2]); break;
        default: t = (s.max[2] - z) / (s.max[2] - s.min[2]); break;
    }
    t = clamp(t, 0, 1);
    return s.yLow + (s.yHigh - s.yLow) * t;
}

export function moverOffset(motion, t) {
    const wave = Math.sin((t / Math.max(motion.period, 0.001)) * Math.PI * 2 + (motion.phase || 0)) * motion.amp;
    if (motion.axis === 'z') return [0, 0, wave];
    if (motion.axis === 'y') return [0, wave, 0];
    return [wave, 0, 0];
}

// Top of a solid at the point of the footprint nearest (x, z).
function topAt(s, x, z) {
    if (s.type === 'cyl') return s.y1;
    if (s.type === 'ramp') return rampHeight(s, clamp(x, s.min[0], s.max[0]), clamp(z, s.min[2], s.max[2]));
    return s.max[1];
}

function bottomOf(s) {
    return s.type === 'cyl' ? s.y0 : s.min[1];
}

function circleOverlaps(s, x, z, r) {
    if (s.type === 'cyl') {
        const dx = x - s.x;
        const dz = z - s.z;
        const rr = r + s.r;
        return dx * dx + dz * dz < rr * rr;
    }
    const cx = clamp(x, s.min[0], s.max[0]);
    const cz = clamp(z, s.min[2], s.max[2]);
    const dx = x - cx;
    const dz = z - cz;
    return dx * dx + dz * dz < r * r;
}

function pointInside(s, x, z) {
    if (s.type === 'cyl') {
        const dx = x - s.x;
        const dz = z - s.z;
        return dx * dx + dz * dz <= s.r * s.r;
    }
    return x >= s.min[0] && x <= s.max[0] && z >= s.min[2] && z <= s.max[2];
}

export class World {
    constructor(map) {
        this.map = map;
        this.bounds = map.bounds;
        this.solids = map.solids.map((s, id) => ({
            ...s,
            id,
            min: s.min ? [...s.min] : undefined,
            max: s.max ? [...s.max] : undefined
        }));
        this.movers = this.solids.filter(s => s.motion);
        for (const m of this.movers) {
            m.baseMin = [...m.min];
            m.baseMax = [...m.max];
            m.dx = 0;
            m.dy = 0;
            m.dz = 0;
        }
        this.pads = (map.pads || []).map((p, id) => ({ ...p, id }));
        this.water = map.water || [];
        this.motionTime = 0;
        this.spawns = map.spawns;
        this.buildGrid();
    }

    // Uniform grid over static solids; movers are always checked. Cuts collision work ~10x.
    buildGrid() {
        const cell = 4;
        const b = this.bounds;
        this.cell = cell;
        this.gx0 = b.minX - cell;
        this.gz0 = b.minZ - cell;
        this.cols = Math.ceil((b.maxX - b.minX + cell * 2) / cell);
        this.rows = Math.ceil((b.maxZ - b.minZ + cell * 2) / cell);
        this.grid = Array.from({ length: this.cols * this.rows }, () => []);
        this.stamp = 0;
        this.out = [];
        for (const s of this.solids) {
            s.q = 0;
            if (s.motion) continue;
            const [x0, z0, x1, z1] = s.type === 'cyl'
                ? [s.x - s.r, s.z - s.r, s.x + s.r, s.z + s.r]
                : [s.min[0], s.min[2], s.max[0], s.max[2]];
            const c0 = this.col(x0); const c1 = this.col(x1);
            const r0 = this.row(z0); const r1 = this.row(z1);
            for (let r = r0; r <= r1; r++) {
                for (let c = c0; c <= c1; c++) this.grid[r * this.cols + c].push(s);
            }
        }
    }

    col(x) { return clamp(Math.floor((x - this.gx0) / this.cell), 0, this.cols - 1); }
    row(z) { return clamp(Math.floor((z - this.gz0) / this.cell), 0, this.rows - 1); }

    // Solids whose footprint may touch the rectangle. Returns a reused array: do not nest calls.
    query(x0, z0, x1, z1) {
        const out = this.out;
        out.length = 0;
        const q = ++this.stamp;
        const c0 = this.col(x0); const c1 = this.col(x1);
        const r0 = this.row(z0); const r1 = this.row(z1);
        for (let r = r0; r <= r1; r++) {
            for (let c = c0; c <= c1; c++) {
                const list = this.grid[r * this.cols + c];
                for (let i = 0; i < list.length; i++) {
                    const s = list[i];
                    if (s.q !== q) { s.q = q; out.push(s); }
                }
            }
        }
        for (const m of this.movers) out.push(m);
        return out;
    }

    near(x, z, r) {
        return this.query(x - r, z - r, x + r, z + r);
    }

    // Moving platforms are a pure function of round time, so every machine agrees.
    setMotionTime(t) {
        this.motionTime = t;
        for (const m of this.movers) {
            const off = moverOffset(m.motion, t);
            const nx = m.baseMin[0] + off[0];
            const ny = m.baseMin[1] + off[1];
            const nz = m.baseMin[2] + off[2];
            m.dx = nx - m.min[0];
            m.dy = ny - m.min[1];
            m.dz = nz - m.min[2];
            m.min[0] = nx; m.min[1] = ny; m.min[2] = nz;
            m.max[0] = m.baseMax[0] + off[0];
            m.max[1] = m.baseMax[1] + off[1];
            m.max[2] = m.baseMax[2] + off[2];
        }
    }

    // Clear the per-step deltas (e.g. after a time jump) so nobody gets flung.
    settleMovers() {
        for (const m of this.movers) { m.dx = 0; m.dy = 0; m.dz = 0; }
    }

    moverPosition(id) {
        const s = this.solids[id];
        return s && s.motion ? [s.min[0], s.min[1], s.min[2]] : null;
    }

    // Highest surface a character standing at (x, feetY, z) would rest on, within a step.
    support(x, z, feetY, radius = SUPPORT_RADIUS) {
        let best = -Infinity;
        let bestId = -1;
        for (const s of this.near(x, z, radius)) {
            if (!circleOverlaps(s, x, z, radius)) continue;
            const top = topAt(s, x, z);
            if (top > feetY + STEP_HEIGHT) continue;
            if (top > best) { best = top; bestId = s.id; }
        }
        return { h: best, id: bestId };
    }

    // Highest top directly below a point (for blob shadows and spawn checks).
    groundBelow(x, z, maxY) {
        let best = -Infinity;
        for (const s of this.near(x, z, 0.01)) {
            if (s.style === 'invisible') continue;
            if (!pointInside(s, x, z)) continue;
            const top = s.type === 'ramp' ? rampHeight(s, x, z) : (s.type === 'cyl' ? s.y1 : s.max[1]);
            if (top <= maxY + 0.01 && top > best) best = top;
        }
        return best;
    }

    // Does a body at (x, feetY, z) overlap any wall (something it could not step onto)?
    blocked(x, z, feetY, radius = PLAYER_RADIUS) {
        const head = feetY + PLAYER_HEIGHT;
        for (const s of this.near(x, z, radius)) {
            if (bottomOf(s) >= head) continue;
            if (!circleOverlaps(s, x, z, radius)) continue;
            if (topAt(s, x, z) <= feetY + STEP_HEIGHT) continue;
            return true;
        }
        return false;
    }

    waterAt(x, z, feetY) {
        for (const w of this.water) {
            if (x >= w.min[0] && x <= w.max[0] && z >= w.min[1] && z <= w.max[1] && Math.abs(feetY - w.y) < 0.2) {
                return true;
            }
        }
        return false;
    }

    // Line of sight between two points: true if any solid sits in between.
    segmentBlocked(ax, ay, az, bx, by, bz, ignoreInvisible = true) {
        const list = this.query(Math.min(ax, bx), Math.min(az, bz), Math.max(ax, bx), Math.max(az, bz));
        for (const s of list) {
            if (ignoreInvisible && s.style === 'invisible') continue;
            if (s.type === 'cyl') {
                if (segCyl(ax, ay, az, bx, by, bz, s)) return true;
            } else if (s.type === 'ramp') {
                if (segRamp(ax, ay, az, bx, by, bz, s)) return true;
            } else if (segBox(ax, ay, az, bx, by, bz, s.min, s.max)) {
                return true;
            }
        }
        return false;
    }
}

function segBox(ax, ay, az, bx, by, bz, min, max) {
    let t0 = 0;
    let t1 = 1;
    const d = [bx - ax, by - ay, bz - az];
    const a = [ax, ay, az];
    for (let i = 0; i < 3; i++) {
        if (Math.abs(d[i]) < 1e-9) {
            if (a[i] < min[i] || a[i] > max[i]) return false;
            continue;
        }
        let ta = (min[i] - a[i]) / d[i];
        let tb = (max[i] - a[i]) / d[i];
        if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
        if (ta > t0) t0 = ta;
        if (tb < t1) t1 = tb;
        if (t0 > t1) return false;
    }
    return true;
}

function segCyl(ax, ay, az, bx, by, bz, s) {
    const dx = bx - ax;
    const dz = bz - az;
    const fx = ax - s.x;
    const fz = az - s.z;
    const a = dx * dx + dz * dz;
    const c = fx * fx + fz * fz - s.r * s.r;
    let t0;
    let t1;
    if (a < 1e-9) {
        if (c > 0) return false;
        t0 = 0; t1 = 1;
    } else {
        const b = 2 * (fx * dx + fz * dz);
        const disc = b * b - 4 * a * c;
        if (disc < 0) return false;
        const sq = Math.sqrt(disc);
        t0 = Math.max(0, (-b - sq) / (2 * a));
        t1 = Math.min(1, (-b + sq) / (2 * a));
        if (t0 > t1) return false;
    }
    const y0 = ay + (by - ay) * t0;
    const y1 = ay + (by - ay) * t1;
    return Math.max(y0, y1) >= s.y0 && Math.min(y0, y1) <= s.y1;
}

function segRamp(ax, ay, az, bx, by, bz, s) {
    // Clip to the footprint, then compare the (linear) segment height with the (linear) surface.
    let t0 = 0;
    let t1 = 1;
    const dx = bx - ax;
    const dz = bz - az;
    const clip = (p, d, lo, hi) => {
        if (Math.abs(d) < 1e-9) return p >= lo && p <= hi;
        let ta = (lo - p) / d;
        let tb = (hi - p) / d;
        if (ta > tb) { const tmp = ta; ta = tb; tb = tmp; }
        t0 = Math.max(t0, ta);
        t1 = Math.min(t1, tb);
        return t0 <= t1;
    };
    if (!clip(ax, dx, s.min[0], s.max[0]) || !clip(az, dz, s.min[2], s.max[2])) return false;
    for (const t of [t0, t1, (t0 + t1) / 2]) {
        const x = ax + dx * t;
        const z = az + dz * t;
        const y = ay + (by - ay) * t;
        if (y >= s.min[1] && y <= rampHeight(s, x, z)) return true;
    }
    return false;
}

export function solidTopAt(s, x, z) {
    return topAt(s, x, z);
}

export { circleOverlaps, bottomOf };
