// Bot players. The same brain runs on the server (online rooms) and in the browser
// (solo matches and the menu's background match).
import * as C from './constants.js';
import { EDGE_JUMP, EDGE_DROP, EDGE_PAD, EDGE_WALK } from './nav.js';

export const BOT_SKILL = {
    // reaction: seconds between decisions; speed: top-speed factor; dash: willingness/accuracy
    // lead: how far ahead the chaser aims; noise: randomness in choices; track: re-aim every frame
    easy: { reaction: 0.55, speed: 0.86, dash: 0.15, lead: 0.0, noise: 1.3, juke: 0.0, track: false, relax: 3.2 },
    normal: { reaction: 0.3, speed: 0.94, dash: 0.5, lead: 0.5, noise: 0.7, juke: 0.35, track: true, relax: 4.0 },
    hard: { reaction: 0.16, speed: 1.0, dash: 0.9, lead: 0.9, noise: 0.3, juke: 0.75, track: true, relax: 4.8 }
};

const hdist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

function hash01(x) {
    x = Math.imul(x ^ (x >>> 16), 0x7feb352d);
    x = Math.imul(x ^ (x >>> 15), 0x846ca68b);
    return ((x ^ (x >>> 16)) >>> 0) / 4294967296;
}

export class BotBrain {
    constructor(level = 'normal', rng = Math.random) {
        this.level = BOT_SKILL[level] ? level : 'normal';
        this.skill = BOT_SKILL[this.level];
        this.rng = rng;
        this.think = rng() * 0.4;
        this.input = { mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false };
        this.path = null;
        this.edges = null;
        this.pathIdx = 0;
        this.fromNode = -1;
        this.direct = null;
        this.targetId = null;
        this.mode = 'wander';
        this.jumpHold = 0;
        this.lastX = 0;
        this.lastZ = 0;
        this.progressTimer = 0;
        this.stuck = 0;
        this.unstick = 0;
        this.unstickX = 0;
        this.unstickZ = 0;
        this.pause = 0;
        this.walkScale = 1;
        this.wanderGoal = -1;
        this.skipTimer = 0;
        this.fleeGoal = -1;
        this.noiseEpoch = 0;
        this.noiseUntil = -1;
    }

    speedMult() {
        return this.skill.speed;
    }

    reset() {
        this.path = null;
        this.direct = null;
        this.think = this.rng() * 0.3;
        this.pause = 0;
        this.unstick = 0;
        this.stuck = 0;
    }

    update(match, me, dt) {
        const inp = this.input;
        const c = me.c;
        inp.jumpPressed = false;
        inp.dashPressed = false;
        if (match.phase !== 'live' || c.stun > 0) {
            inp.mx = 0; inp.mz = 0; inp.jump = false;
            this.jumpHold = 0;
            return inp;
        }

        this.trackProgress(dt, c);
        if (this.unstick > 0) {
            this.unstick -= dt;
            inp.mx = this.unstickX;
            inp.mz = this.unstickZ;
            this.holdJump(dt);
            return inp;
        }

        this.think -= dt;
        if (this.think <= 0) {
            this.decide(match, me);
            this.think = this.skill.reaction * (0.75 + this.rng() * 0.5);
        }

        if (this.pause > 0) {
            this.pause -= dt;
            inp.mx = 0; inp.mz = 0;
            this.holdJump(dt);
            return inp;
        }

        if (this.direct) this.steerDirect(match, me, dt);
        else this.followPath(match, me, dt);

        this.holdJump(dt);
        return inp;
    }

    holdJump(dt) {
        // keep the button down for the whole rise so the physics does not cut the jump short
        if (this.jumpHold > 0) {
            this.input.jump = true;
            this.jumpHold -= dt;
        } else {
            this.input.jump = false;
        }
    }

    pressJump(hold = 0.42) {
        this.input.jumpPressed = true;
        this.input.jump = true;
        this.jumpHold = hold;
    }

    trackProgress(dt, c) {
        this.progressTimer += dt;
        if (this.progressTimer < 0.5) return;
        const moved = Math.hypot(c.x - this.lastX, c.z - this.lastZ);
        const wanted = Math.hypot(this.input.mx, this.input.mz) > 0.3 && this.pause <= 0;
        if (wanted && moved < 0.45) this.stuck += this.progressTimer;
        else this.stuck = 0;
        this.lastX = c.x;
        this.lastZ = c.z;
        this.progressTimer = 0;
        if (this.stuck >= 1.0) {
            const a = this.rng() * Math.PI * 2;
            this.unstickX = Math.cos(a);
            this.unstickZ = Math.sin(a);
            this.unstick = 0.45;
            this.stuck = 0;
            this.path = null;
            this.direct = null;
            this.think = 0;
            if (c.grounded) this.pressJump(0.35);
        }
    }

    // ---- decisions ---------------------------------------------------------

    // Preferences that stay put for a couple of seconds, so a bot does not flip between
    // two equally good choices on every decision.
    nodeNoise(i) {
        return (hash01((i + 1) * 2654435761 ^ this.noiseEpoch) - 0.5) * this.skill.noise;
    }

    decide(match, me) {
        const nav = match.nav;
        const c = me.c;
        if (match.liveTime >= this.noiseUntil) {
            this.noiseEpoch = (this.rng() * 2 ** 31) | 0;
            this.noiseUntil = match.liveTime + 2 + this.rng() * 2;
        }
        const myNode = nav.nearest(c.x, c.y, c.z);
        if (me.isIt) this.decideChase(match, me, myNode);
        else this.decideFlee(match, me, myNode);
    }

    decideChase(match, me, myNode) {
        const nav = match.nav;
        const c = me.c;
        this.mode = 'chase';
        this.walkScale = 1;
        this.pause = 0;
        const runners = match.players.filter(p => !p.isIt && !p.gone);
        if (!runners.length) { this.direct = null; this.path = null; return; }
        const fromMe = nav.dijkstra(myNode, false, 14);
        let best = null;
        let bestNode = -1;
        let bestScore = Infinity;
        for (const r of runners) {
            const rn = nav.nearest(r.c.x, r.c.y, r.c.z);
            let t = rn >= 0 && Number.isFinite(fromMe.dist[rn]) ? fromMe.dist[rn] : hdist(r.c, c) / C.MOVE_SPEED * 2.5;
            if (r.id === this.targetId) t *= 0.75;
            t += this.rng() * this.skill.noise * 0.35;
            if (t < bestScore) { bestScore = t; best = r; bestNode = rn; }
        }
        this.targetId = best.id;
        const dy = best.c.y - c.y;
        if (hdist(best.c, c) < 7 && Math.abs(dy) < 0.9 && lineWalkable(match.world, c, best.c)) {
            this.direct = { id: best.id, x: best.c.x, z: best.c.z };
            this.path = null;
            return;
        }
        this.direct = null;
        if (!this.onTrack(nav, c, bestNode)) this.setPath(nav, myNode, bestNode, fromMe.prev, c);
    }

    decideFlee(match, me, myNode) {
        const nav = match.nav;
        const c = me.c;
        const it = match.players.find(p => p.isIt && !p.gone);
        if (!it || myNode < 0) { this.wander(match, me, myNode); return; }
        const itNode = nav.nearest(it.c.x, it.c.y, it.c.z);
        const fromIt = nav.dijkstra(itNode, false, 9);
        const tThreat = Number.isFinite(fromIt.dist[myNode]) ? fromIt.dist[myNode] : hdist(it.c, c) / C.MOVE_SPEED;
        const stunLeft = Math.max(0, it.stunUntil - match.liveTime);
        const chasingMe = it.isBot && it.brain && it.brain.targetId === me.id;
        if (tThreat - stunLeft > this.skill.relax && !(chasingMe && tThreat < this.skill.relax * 1.4)) {
            this.wander(match, me, myNode, fromIt.dist);
            return;
        }
        this.mode = 'flee';
        this.walkScale = 1;
        this.pause = 0;
        this.direct = null;
        const mine = nav.dijkstra(myNode, false, 4.5);
        const scored = [];
        let kept = null;
        for (let i = 0; i < nav.nodes.length; i++) {
            const dMe = mine.dist[i];
            if (!Number.isFinite(dMe) || dMe < 0.25) continue;
            const dIt = Math.min(Number.isFinite(fromIt.dist[i]) ? fromIt.dist[i] : 9, 9);
            const degree = Math.min(nav.nodes[i].edges.length, 14) / 14;
            let s = dIt - dMe * 0.35 + degree * 0.6 + this.nodeNoise(i);
            if (i === this.fleeGoal) { s += 0.9; kept = { i, s }; }
            scored.push({ i, s });
        }
        scored.sort((a, b) => b.s - a.s);
        const candidates = scored.slice(0, 18);
        if (kept && !candidates.includes(kept)) candidates.push(kept);
        let goal = -1;
        let goalScore = -Infinity;
        for (const { i, s } of candidates) {
            // the tightest race along the route: does IT get to any point of it first?
            let margin = Infinity;
            let cur = i;
            let guard = 0;
            while (cur !== myNode && cur >= 0 && guard++ < 200) {
                const dIt = Number.isFinite(fromIt.dist[cur]) ? fromIt.dist[cur] : 9;
                margin = Math.min(margin, dIt - mine.dist[cur] * 1.05);
                cur = mine.prev[cur];
            }
            const total = s + Math.max(-2, Math.min(2, margin)) * 1.6;
            if (total > goalScore) { goalScore = total; goal = i; }
        }
        if (goal < 0) { this.fleeGoal = -1; this.wander(match, me, myNode, fromIt.dist); return; }
        const keep = goal === this.fleeGoal && this.onTrack(nav, c, goal);
        this.fleeGoal = goal;
        if (!keep) this.setPath(nav, myNode, goal, mine.prev, c);
    }

    wander(match, me, myNode, itDist = null) {
        const nav = match.nav;
        this.mode = 'wander';
        this.direct = null;
        this.walkScale = 0.6;
        const still = this.path && this.pathIdx < this.path.length;
        if (still && this.rng() > 0.15) return;
        if (this.rng() < 0.3) {
            this.pause = 0.4 + this.rng() * 1.1;
            this.path = null;
            return;
        }
        if (myNode < 0) return;
        const near = nav.dijkstra(myNode, false, 2.6);
        let best = -1;
        let bestScore = -Infinity;
        for (let k = 0; k < 24; k++) {
            const i = Math.floor(this.rng() * nav.nodes.length);
            const d = near.dist[i];
            if (!Number.isFinite(d) || d < 0.6) continue;
            const away = itDist && Number.isFinite(itDist[i]) ? Math.min(itDist[i], 9) : 4;
            const s = away + this.rng() * 2;
            if (s > bestScore) { bestScore = s; best = i; }
        }
        if (best >= 0) this.setPath(nav, myNode, best, near.prev, me.c);
    }

    // Is the current path still heading to `goal` and are we still following it? Re-planning
    // from the nearest node while already on the way makes bots turn back and forth.
    onTrack(nav, c, goal) {
        if (!this.path || this.pathIdx >= this.path.length || this.path[this.path.length - 1] !== goal) return false;
        const node = nav.nodes[this.path[this.pathIdx]];
        if (Math.hypot(node.x - c.x, node.z - c.z) > 4.5) return false;
        if (!c.grounded) return true;
        const from = this.fromNode >= 0 ? nav.nodes[this.fromNode] : null;
        return Math.abs(c.y - node.y) < 0.8 || (from !== null && Math.abs(c.y - from.y) < 0.8);
    }

    setPath(nav, from, to, prev, c = null) {
        if (from < 0 || to < 0) { this.path = null; return; }
        let ids = null;
        if (prev) {
            ids = [];
            let cur = to;
            let guard = 0;
            while (cur !== from && cur >= 0 && guard++ < 3000) { ids.push(cur); cur = prev[cur]; }
            if (cur !== from) ids = null;
            else ids.reverse();
        }
        if (!ids) ids = nav.path(from, to);
        if (!ids) { this.path = null; return; }
        this.path = [from, ...ids];
        this.edges = this.path.map((id, k) => (k === 0 ? EDGE_WALK : (nav.edgeBetween(this.path[k - 1], id) || { type: EDGE_WALK }).type));
        this.pathIdx = 0;
        this.fromNode = -1;
        this.skipTimer = 0;
        // Re-planning always starts at the nearest node. If we are already past it on the way
        // to the next one, carry on instead of turning back (that turned into a dither).
        if (c && this.path.length > 1) {
            const a = nav.nodes[this.path[0]];
            const b = nav.nodes[this.path[1]];
            const type = this.edges[1];
            const ab = Math.hypot(b.x - a.x, b.z - a.z);
            const cb = Math.hypot(b.x - c.x, b.z - c.z);
            const ca = Math.hypot(a.x - c.x, a.z - c.z);
            if (cb < ab && (type === EDGE_WALK || type === EDGE_DROP || (type === EDGE_JUMP && ca < 0.9))) {
                this.fromNode = this.path[0];
                this.pathIdx = 1;
            }
        }
    }

    // ---- steering ----------------------------------------------------------

    steerDirect(match, me) {
        const c = me.c;
        const inp = this.input;
        const target = match.players.find(p => p.id === this.direct.id && !p.gone);
        if (!target) { this.direct = null; return; }
        if (this.skill.track) {
            const lead = Math.min(0.55, hdist(target.c, c) / C.MOVE_SPEED) * this.skill.lead;
            this.direct.x = target.c.x + target.c.vx * lead;
            this.direct.z = target.c.z + target.c.vz * lead;
        }
        let dx = this.direct.x - c.x;
        let dz = this.direct.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.05) { dx /= d; dz /= d; }
        inp.mx = dx;
        inp.mz = dz;

        const dy = target.c.y - c.y;
        if (c.grounded && dy > 0.45 && dy < 1.7 && d < 2.6) this.pressJump();
        this.hopIfBlocked(match.world, c, dx, dz);

        const realD = hdist(target.c, c);
        if (realD < 3.3 && Math.abs(dy) < 0.7 && c.dashCooldown <= 0 && this.rng() < this.skill.dash * 0.12) {
            inp.dashPressed = true;
        }
        if (realD > 8 || Math.abs(dy) > 1.4) this.think = 0;
    }

    followPath(match, me, dt) {
        const nav = match.nav;
        const c = me.c;
        const inp = this.input;
        if (!this.path) { inp.mx = 0; inp.mz = 0; return; }

        while (this.pathIdx < this.path.length) {
            const node = nav.nodes[this.path[this.pathIdx]];
            const type = this.edges[this.pathIdx];
            const close = Math.hypot(node.x - c.x, node.z - c.z) < (node.padId >= 0 ? 0.45 : 0.75);
            const level = Math.abs(c.y - node.y) < 0.55;
            if (close && level && (c.grounded || type === EDGE_WALK)) {
                this.fromNode = this.path[this.pathIdx];
                this.pathIdx++;
                continue;
            }
            break;
        }
        if (this.pathIdx >= this.path.length) {
            this.path = null;
            inp.mx = 0; inp.mz = 0;
            if (this.mode !== 'wander') this.think = 0;
            return;
        }

        // String pulling: when the node after this one is in plain walking reach, head
        // straight for it. Also drops a start node that lies behind us.
        this.skipTimer -= dt;
        if (this.skipTimer <= 0 && c.grounded) {
            this.skipTimer = 0.12;
            while (this.pathIdx + 1 < this.path.length
                && this.edges[this.pathIdx] === EDGE_WALK && this.edges[this.pathIdx + 1] === EDGE_WALK) {
                const next = nav.nodes[this.path[this.pathIdx + 1]];
                if (Math.hypot(next.x - c.x, next.z - c.z) > 4 || !lineWalkable(match.world, c, next)) break;
                this.fromNode = this.path[this.pathIdx];
                this.pathIdx++;
            }
        }

        const node = nav.nodes[this.path[this.pathIdx]];
        const type = this.edges[this.pathIdx];
        let dx = node.x - c.x;
        let dz = node.z - c.z;
        const d = Math.hypot(dx, dz);
        if (d > 0.02) { dx /= d; dz /= d; }
        const scale = this.mode === 'wander' ? this.walkScale : 1;
        inp.mx = dx * scale;
        inp.mz = dz * scale;

        const from = this.fromNode >= 0 ? nav.nodes[this.fromNode] : null;
        if (type === EDGE_JUMP && c.grounded && from && Math.hypot(from.x - c.x, from.z - c.z) < 0.9) {
            const sp = Math.hypot(c.vx, c.vz);
            const aligned = sp < 1.5 || (c.vx * dx + c.vz * dz) / sp > 0.72;
            if (aligned) this.pressJump();
        } else if (type === EDGE_WALK) {
            this.hopIfBlocked(match.world, c, dx, dz);
        }
        // landed somewhere unexpected after a jump/drop/pad: replan
        if (c.grounded && (type === EDGE_JUMP || type === EDGE_DROP || type === EDGE_PAD) && from
            && c.airTime === 0 && Math.abs(c.y - node.y) > 0.6 && Math.abs(c.y - from.y) > 0.6) {
            this.think = 0;
        }
    }

    hopIfBlocked(world, c, dx, dz) {
        if (!c.grounded) return;
        const px = c.x + dx * 0.75;
        const pz = c.z + dz * 0.75;
        if (!world.blocked(px, pz, c.y)) return;
        const sup = world.support(px, pz, c.y + 1.4);
        if (sup.id >= 0 && sup.h > c.y + C.STEP_HEIGHT && sup.h < c.y + 1.75) this.pressJump();
    }
}

// Straight-line walk check used for direct chasing (no drops, no walls).
export function lineWalkable(world, a, b) {
    const dx = b.x - a.x;
    const dz = b.z - a.z;
    const len = Math.hypot(dx, dz);
    const n = Math.max(2, Math.ceil(len / 0.35));
    let y = a.y;
    for (let i = 1; i <= n; i++) {
        const t = i / n;
        const x = a.x + dx * t;
        const z = a.z + dz * t;
        const s = world.support(x, z, y);
        if (s.id < 0 || s.h < y - C.GROUND_SNAP - 0.01) return false;
        if (world.blocked(x, z, s.h, C.PLAYER_RADIUS - 0.08)) return false;
        y = s.h;
    }
    return Math.abs(y - b.y) < 1.0;
}
