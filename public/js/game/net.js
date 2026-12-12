// Online play. Your own runner moves instantly in your browser and reports its state; the
// server runs bots, tags and the timer; everyone else is drawn 80-300 ms in the past,
// smoothly interpolated between server snapshots.
import { io } from '/socket.io/socket.io.esm.min.js';
import * as C from '../../shared/constants.js';
import { getMap } from '../../shared/maps.js';
import { World, moverOffset } from '../../shared/world.js';
import { createCharacter, stepCharacter, placeCharacter, EV_FELL } from '../../shared/physics.js';
import { viewOf } from './session.js';

// Others are drawn this far in the past. It grows when snapshots arrive unevenly
// (mobile data) and shrinks back on a steady link.
const INTERP_MIN = 0.08;
const INTERP_MAX = 0.3;
const SNAP_INTERVAL = 1 / 30;

export class Net {
    constructor() {
        this.socket = io({ transports: ['websocket', 'polling'] });
        this.room = null;
        this.listeners = new Map();
        this.rtt = 0;
        const s = this.socket;
        s.on('room:state', st => {
            this.room = st;
            this.fire('room', st);
        });
        s.on('match:start', info => this.fire('matchStart', info));
        s.on('match:event', ev => this.fire('matchEvent', ev));
        s.on('snap', buf => this.fire('snap', buf));
        s.on('room:closed', info => {
            this.room = null;
            this.fire('closed', info);
        });
        s.on('disconnect', reason => this.fire('disconnect', reason));
        s.on('connect', () => this.fire('connect', s.recovered));
        this.pingTimer = setInterval(() => this.ping(), 3000);
    }

    get id() {
        return this.socket.id;
    }

    get connected() {
        return this.socket.connected;
    }

    on(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, new Set());
        this.listeners.get(type).add(fn);
        return () => this.listeners.get(type).delete(fn);
    }

    fire(type, payload) {
        for (const fn of this.listeners.get(type) || []) fn(payload);
    }

    async request(event, payload) {
        if (!this.socket.connected) {
            await new Promise((resolve, reject) => {
                const timer = setTimeout(() => reject(new Error('Could not reach the game server.')), 6000);
                this.socket.once('connect', () => { clearTimeout(timer); resolve(); });
            });
        }
        return this.socket.timeout(6000).emitWithAck(event, payload);
    }

    create(name, settings) { return this.request('room:create', { name, settings }); }
    join(code, name) { return this.request('room:join', { code, name }); }
    leave() { this.socket.emit('room:leave'); this.room = null; }
    settings(s) { this.socket.emit('room:settings', s); }
    start() { this.socket.emit('room:start'); }
    sendState(arr) { this.socket.volatile.emit('state', arr); }
    claim(id, seenAt) { this.socket.emit('tag:claim', { id, t: seenAt }); }

    ping() {
        if (!this.socket.connected) return;
        const t0 = performance.now();
        this.socket.timeout(2000).emit('ping:t', () => {
            const rtt = performance.now() - t0;
            this.rtt = this.rtt ? this.rtt * 0.7 + rtt * 0.3 : rtt;
        });
    }
}

const angleLerp = (a, b, k) => {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * k;
};

export class OnlineSession {
    constructor(net, info) {
        this.kind = 'online';
        this.net = net;
        this.mapId = info.mapId;
        this.map = getMap(info.mapId);
        this.world = new World(this.map);
        this.roundSeconds = info.roundSeconds;
        this.roster = info.roster;
        this.players = info.roster.map(viewOf);
        this.spectating = !!info.spectating || !info.roster.some(r => r.id === net.id);
        this.meId = this.spectating ? null : net.id;
        this.phase = info.phase;
        this.timeLeft = info.roundSeconds;
        this.liveTime = info.liveTime || 0;
        this.countdown = C.COUNTDOWN_SECONDS;
        this.results = null;
        this.events = [];
        this.snaps = [];
        this.offset = null;
        this.jitter = 0;
        this.interp = 0.1;
        this.liveStart = null;
        this.acc = 0;
        this.ticks = 0;
        this.claimAt = new Map();
        this.itId = (info.roster.find(r => r.isIt) || {}).id || null;
        this.input = null;

        const mine = info.roster.find(r => r.id === this.meId);
        if (mine) {
            this.myIndex = this.players.findIndex(p => p.id === this.meId);
            this.spawn = mine.spawn;
            this.c = createCharacter(mine.spawn[0], mine.spawn[1], mine.spawn[2], mine.yaw);
            this.prev = [this.c.x, this.c.y, this.c.z];
        }
        this.world.setMotionTime(this.liveTime);
        this.world.settleMovers();
        this.off = [
            net.on('snap', buf => this.onSnap(buf)),
            net.on('matchEvent', ev => this.onEvent(ev))
        ];
        this.refreshMe(1);
    }

    now() {
        return performance.now() / 1000;
    }

    serverNow() {
        return this.offset === null ? 0 : this.now() + this.offset;
    }

    onSnap(buf) {
        const data = new Float32Array(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
        const clock = data[0];
        const live = data[1];
        const sample = clock - this.now();
        if (this.offset === null) this.offset = sample;
        else if (sample > this.offset) this.offset += (sample - this.offset) * 0.25;
        else this.offset += (sample - this.offset) * 0.02;
        // how late this snapshot is against the fastest recent one; decaying peak
        const late = Math.max(0, this.offset - sample);
        this.jitter = Math.max(late, this.jitter * 0.97);
        if (live > 0) this.liveStart = clock - live;
        this.timeLeft = data[2];
        // IT time is the server's count, not ours: a throttled tab would fall behind
        for (const v of this.players) {
            const o = C.SNAP_HEADER + v.slot * C.SNAP_FIELDS;
            if (o + C.SNAP_FIELDS <= data.length) v.itTime = data[o + 10];
        }
        const last = this.snaps[this.snaps.length - 1];
        if (last && clock <= last.clock) return;
        this.snaps.push({ clock, live, data });
        while (this.snaps.length > 40) this.snaps.shift();
    }

    onEvent(ev) {
        if (ev.type === 'go') {
            this.phase = 'live';
            this.itId = ev.itId;
            this.liveStart = this.serverNow();
            if (this.c && ev.itId === this.meId) this.c.stun = ev.hold;
        } else if (ev.type === 'tag') {
            this.itId = ev.taggedId;
            const tagger = this.players.find(p => p.id === ev.taggerId);
            if (tagger) tagger.tags++;
            if (this.c && ev.taggedId === this.meId) this.c.stun = C.STUN_TIME;
        } else if (ev.type === 'end') {
            this.phase = 'ended';
            this.results = ev.results;
        } else if (ev.type === 'roster') {
            for (const r of ev.players) {
                const v = this.players.find(p => p.id === r.id);
                if (v) {
                    v.isBot = r.isBot;
                    v.name = r.name;
                }
            }
        }
        this.events.push(ev);
    }

    estLive() {
        if (this.phase !== 'live' || this.liveStart === null) return 0;
        return Math.max(0, this.serverNow() - this.liveStart);
    }

    update(dt, input) {
        this.input = input;
        if (this.c) {
            this.acc += Math.min(dt, 0.1);
            while (this.acc >= C.DT) {
                this.acc -= C.DT;
                this.tick(C.DT);
            }
        }
        if (this.phase !== 'live' && input) input.clearPresses();
        this.liveTime = this.estLive();
        if (this.phase === 'countdown') this.countdown = Math.max(0, C.COUNTDOWN_SECONDS - this.serverNow());
        else this.countdown = 0;
        if (this.phase === 'live') this.timeLeft = Math.max(0, this.timeLeft - dt);
        this.interpolate();
        this.refreshMe(this.acc / C.DT);
        const out = this.events;
        this.events = [];
        return out;
    }

    tick(dt) {
        const c = this.c;
        this.prev[0] = c.x; this.prev[1] = c.y; this.prev[2] = c.z;
        if (this.phase !== 'live') return;
        this.world.setMotionTime(this.estLive());
        const inp = this.input ? this.input.tick() : null;
        const isIt = this.itId === this.meId;
        const ev = stepCharacter(this.world, c, inp || { mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false }, dt, isIt ? C.IT_SPEED_MULT : 1);
        if (ev & EV_FELL) placeCharacter(c, this.spawn[0], this.spawn[1], this.spawn[2]);
        this.ticks++;
        if (this.ticks % 2 === 0) {
            let flags = 0;
            if (c.grounded) flags |= C.FLAG_GROUNDED;
            if (c.dashTime > 0) flags |= C.FLAG_DASHING;
            if (c.inWater) flags |= C.FLAG_WATER;
            const r = v => Math.round(v * 1000) / 1000;
            this.net.sendState([r(c.x), r(c.y), r(c.z), r(c.vx), r(c.vy), r(c.vz), r(c.yaw), flags, c.grounded ? c.groundId : -1]);
        }
        if (isIt && c.stun <= 0) this.tryClaims();
    }

    // As IT, claim a tag on anyone we touch as we see them; the server double-checks.
    tryClaims() {
        const c = this.c;
        const t = this.now();
        for (const p of this.players) {
            if (p.id === this.meId) continue;
            const dh = Math.hypot(p.x - c.x, p.z - c.z);
            if (dh > C.TAG_RANGE + 0.15 || Math.abs(p.y - c.y) > C.TAG_HEIGHT) continue;
            const chest = C.PLAYER_HEIGHT * 0.55;
            if (this.world.segmentBlocked(c.x, c.y + chest, c.z, p.x, p.y + chest, p.z)) continue;
            if ((this.claimAt.get(p.id) || 0) > t) continue;
            this.claimAt.set(p.id, t + 0.15);
            // others are drawn `interp` behind the server clock estimate: that is when we saw them
            this.net.claim(p.id, this.serverNow() - this.interp);
        }
    }

    // Everyone but me: draw them `interp` seconds in the past, between two snapshots.
    interpolate() {
        if (!this.snaps.length) return;
        const want = Math.min(INTERP_MAX, Math.max(INTERP_MIN, SNAP_INTERVAL * 1.5 + this.jitter * 1.2));
        // ease toward it: up quickly (stutter is worse than delay), down slowly (no visible slow-mo)
        this.interp += (want - this.interp) * (want > this.interp ? 0.1 : 0.01);
        const rt = this.serverNow() - this.interp;
        let a = this.snaps[0];
        let b = null;
        for (let i = 0; i < this.snaps.length; i++) {
            if (this.snaps[i].clock <= rt) a = this.snaps[i];
            else { b = this.snaps[i]; break; }
        }
        let t = 0;
        if (b && b.clock > a.clock && a.clock <= rt) t = (rt - a.clock) / (b.clock - a.clock);
        const ahead = b ? 0 : Math.min(0.25, Math.max(0, rt - a.clock));
        const live = a.live + ((b ? b.live : a.live) - a.live) * t + ahead;
        while (this.snaps.length > 2 && this.snaps[1].clock < rt - 0.5) this.snaps.shift();

        for (let i = 0; i < this.players.length; i++) {
            const v = this.players[i];
            if (v.id === this.meId) continue;
            const o = C.SNAP_HEADER + v.slot * C.SNAP_FIELDS;
            const A = a.data;
            if (o + C.SNAP_FIELDS > A.length) continue;
            const B = b ? b.data : A;
            const gmA = A[o + 8];
            const gmB = B[o + 8];
            if (gmA >= 0 && gmA === gmB && this.world.solids[gmA] && this.world.solids[gmA].motion) {
                // standing on a moving platform: interpolate relative to it so they stay glued on
                const pa = this.moverAt(gmA, a.live);
                const pb = this.moverAt(gmB, b ? b.live : a.live);
                const pn = this.moverAt(gmA, live);
                v.x = pn[0] + (A[o] - pa[0]) + ((B[o] - pb[0]) - (A[o] - pa[0])) * t;
                v.y = pn[1] + (A[o + 1] - pa[1]) + ((B[o + 1] - pb[1]) - (A[o + 1] - pa[1])) * t;
                v.z = pn[2] + (A[o + 2] - pa[2]) + ((B[o + 2] - pb[2]) - (A[o + 2] - pa[2])) * t;
            } else {
                v.x = A[o] + (B[o] - A[o]) * t + A[o + 3] * ahead;
                v.y = A[o + 1] + (B[o + 1] - A[o + 1]) * t;
                v.z = A[o + 2] + (B[o + 2] - A[o + 2]) * t + A[o + 5] * ahead;
            }
            v.vx = A[o + 3] + (B[o + 3] - A[o + 3]) * t;
            v.vy = A[o + 4] + (B[o + 4] - A[o + 4]) * t;
            v.vz = A[o + 5] + (B[o + 5] - A[o + 5]) * t;
            v.yaw = angleLerp(A[o + 6], B[o + 6], t);
            const flags = (t < 0.5 ? A : B)[o + 7];
            v.grounded = (flags & C.FLAG_GROUNDED) !== 0;
            v.dashing = (flags & C.FLAG_DASHING) !== 0;
            v.inWater = (flags & C.FLAG_WATER) !== 0;
            v.stunned = (flags & C.FLAG_STUNNED) !== 0;
            v.isIt = v.id === this.itId;
        }
    }

    moverAt(id, t) {
        const s = this.world.solids[id];
        const off = moverOffset(s.motion, t);
        return [s.baseMin[0] + off[0], s.baseMin[1] + off[1], s.baseMin[2] + off[2]];
    }

    refreshMe(alpha) {
        if (!this.c) return;
        const v = this.players[this.myIndex];
        const c = this.c;
        const pr = this.prev;
        const snap = Math.abs(c.x - pr[0]) + Math.abs(c.z - pr[2]) > 3;
        const a = snap ? 1 : alpha;
        v.x = pr[0] + (c.x - pr[0]) * a;
        v.y = pr[1] + (c.y - pr[1]) * a;
        v.z = pr[2] + (c.z - pr[2]) * a;
        v.vx = c.vx; v.vy = c.vy; v.vz = c.vz;
        v.yaw = c.yaw;
        v.grounded = c.grounded;
        v.inWater = c.inWater;
        v.dashing = c.dashTime > 0;
        v.dashCooldown = c.dashCooldown;
        v.stunned = c.stun > 0 && this.phase === 'live';
        v.isIt = this.itId === this.meId;
    }

    me() {
        return this.meId ? this.players[this.myIndex] : null;
    }

    dispose() {
        this.off.forEach(off => off());
    }
}
