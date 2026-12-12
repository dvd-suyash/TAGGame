// One round of tag. Authoritative for rules: who is IT, tags, timer, results.
// Runs on the server for online rooms and in the browser for solo play.
import * as C from './constants.js';
import { getMap } from './maps.js';
import { World, clamp } from './world.js';
import { getNav } from './nav.js';
import { BotBrain } from './bot.js';
import { createCharacter, stepCharacter, placeCharacter, EV_FELL } from './physics.js';
import { mulberry32, shuffle } from './rng.js';

const HIST = 72; // position samples kept per player for lag-compensated tag claims (1.2 s at 60 Hz)

export class Match {
    constructor({
        mapId,
        roster,
        seed = (Math.random() * 2 ** 31) | 0,
        roundSeconds = C.ROUND_SECONDS,
        botLevel = 'normal',
        onEvent = () => {},
        startItId = null
    }) {
        this.mapId = mapId;
        this.map = getMap(mapId);
        this.world = new World(this.map);
        this.seed = seed;
        this.rng = mulberry32(seed);
        this.roundSeconds = roundSeconds;
        this.botLevel = botLevel;
        this.onEvent = onEvent;

        const spawns = shuffle(this.map.spawns, this.rng);
        this.players = roster.map((r, slot) => {
            const sp = spawns[slot % spawns.length];
            const yaw = Math.atan2(-sp[0], -sp[2]);
            return {
                id: r.id,
                name: r.name,
                colorIndex: r.colorIndex ?? slot,
                isBot: !!r.isBot,
                level: r.level || botLevel,
                slot,
                spawn: sp,
                c: createCharacter(sp[0], sp[1], sp[2], yaw),
                isIt: false,
                itTime: 0,
                tags: 0,
                tagged: 0,
                stunUntil: 0,
                gone: false,
                hist: new Float32Array(HIST * 4),
                histHead: 0,
                histCount: 0,
                brain: r.isBot ? new BotBrain(r.level || botLevel, mulberry32(seed + slot * 7919)) : null
            };
        });
        this.nav = this.players.some(p => p.isBot) ? getNav(this.map) : null;

        let first = startItId ? this.players.find(p => p.id === startItId) : null;
        if (!first) first = this.players[Math.floor(this.rng() * this.players.length)];
        first.isIt = true;

        this.phase = 'countdown';
        this.clock = 0;
        this.liveTime = 0;
        this.timeLeft = roundSeconds;
        this.acc = 0;
        this.lastTagAt = -Infinity;
        this.countdownShown = C.COUNTDOWN_SECONDS + 1;
        this.results = null;
        this.controllers = new Map();
        this.world.setMotionTime(0);
        this.world.settleMovers();
    }

    get it() {
        return this.players.find(p => p.isIt) || null;
    }

    player(id) {
        return this.players.find(p => p.id === id) || null;
    }

    rosterInfo() {
        return this.players.map(p => ({
            id: p.id,
            name: p.name,
            colorIndex: p.colorIndex,
            isBot: p.isBot,
            slot: p.slot,
            spawn: p.spawn,
            yaw: p.c.yaw,
            isIt: p.isIt
        }));
    }

    emit(ev) {
        try { this.onEvent(ev); } catch (err) { console.error('match event handler failed', err); }
    }

    update(dt) {
        if (this.phase === 'ended') return;
        this.acc += Math.min(dt, 0.25);
        while (this.acc >= C.DT) {
            this.acc -= C.DT;
            this.step(C.DT);
            if (this.phase === 'ended') break;
        }
    }

    step(dt) {
        this.clock += dt;
        if (this.phase === 'countdown') {
            const remaining = C.COUNTDOWN_SECONDS - this.clock;
            const n = Math.ceil(remaining);
            if (n < this.countdownShown && n > 0) {
                this.countdownShown = n;
                this.emit({ type: 'countdown', n });
            }
            if (remaining <= 0) {
                this.phase = 'live';
                this.liveTime = 0;
                const it = this.it;
                if (it) {
                    it.stunUntil = C.START_HOLD_SECONDS;
                    it.c.stun = C.START_HOLD_SECONDS;
                }
                this.emit({ type: 'go', itId: it ? it.id : null, hold: C.START_HOLD_SECONDS });
            }
            return;
        }

        this.liveTime += dt;
        this.world.setMotionTime(this.liveTime);

        for (const p of this.players) {
            if (p.gone) continue;
            if (p.isBot) {
                const input = p.brain.update(this, p, dt);
                const mult = p.brain.speedMult() * (p.isIt ? C.IT_SPEED_MULT : 1);
                const ev = stepCharacter(this.world, p.c, input, dt, mult);
                if (ev & EV_FELL) this.respawn(p);
                this.record(p);
            } else if (this.controllers.has(p.id)) {
                // a human playing in this same process (solo mode): stepped in lockstep with the bots
                this.controllers.get(p.id)(p, dt);
                this.record(p);
            }
        }

        const it = this.it;
        if (it) it.itTime += dt;
        this.checkTags();

        this.timeLeft = Math.max(0, this.roundSeconds - this.liveTime);
        if (this.timeLeft <= 0) this.finish();
    }

    respawn(p) {
        const sp = p.spawn;
        placeCharacter(p.c, sp[0], sp[1], sp[2]);
    }

    record(p) {
        const i = p.histHead * 4;
        p.hist[i] = this.clock;
        p.hist[i + 1] = p.c.x;
        p.hist[i + 2] = p.c.y;
        p.hist[i + 3] = p.c.z;
        p.histHead = (p.histHead + 1) % HIST;
        p.histCount = Math.min(HIST, p.histCount + 1);
    }

    // Horizontal distance if `a` can tag `b`, else null. Walls and floors block tags.
    tagDistance(a, b, extra = 0) {
        const dh = Math.hypot(a.x - b.x, a.z - b.z);
        if (dh > C.TAG_RANGE + extra) return null;
        if (Math.abs(a.y - b.y) > C.TAG_HEIGHT) return null;
        const chest = C.PLAYER_HEIGHT * 0.55;
        if (this.world.segmentBlocked(a.x, a.y + chest, a.z, b.x, b.y + chest, b.z)) return null;
        return dh;
    }

    canTagNow(it) {
        return it && !it.gone && this.phase === 'live'
            && this.liveTime >= it.stunUntil
            && this.liveTime - this.lastTagAt >= C.TAG_COOLDOWN;
    }

    checkTags() {
        const it = this.it;
        if (!this.canTagNow(it)) return;
        let best = null;
        let bestD = Infinity;
        for (const p of this.players) {
            if (p === it || p.gone) continue;
            const d = this.tagDistance(it.c, p.c);
            if (d !== null && d < bestD) { bestD = d; best = p; }
        }
        if (best) this.applyTag(it, best);
    }

    // A client that is IT says it touched someone. Accept if the touch is plausible against
    // the target's recent positions (what the tagger saw on screen lags the server a bit).
    // seenAt: the server clock of the moment the tagger saw on screen, if the client sent it.
    claimTag(taggerId, targetId, seenAt = null) {
        const it = this.it;
        if (!it || it.id !== taggerId || !this.canTagNow(it)) return false;
        const target = this.player(targetId);
        if (!target || target === it || target.gone) return false;
        if (this.tagDistance(it.c, target.c, C.CLAIM_TOLERANCE) !== null) {
            this.applyTag(it, target);
            return true;
        }
        // rewind to what the tagger saw (bounded), or fall back to a short recent window
        let from = this.clock - C.CLAIM_WINDOW;
        let to = this.clock;
        if (Number.isFinite(seenAt)) {
            const t = Math.min(this.clock, Math.max(this.clock - C.CLAIM_MAX_REWIND, seenAt));
            from = t - C.CLAIM_SLACK;
            to = t + C.CLAIM_SLACK;
        }
        const sample = { x: 0, y: 0, z: 0 };
        for (let k = 0; k < target.histCount; k++) {
            const i = ((target.histHead - 1 - k + HIST) % HIST) * 4;
            if (target.hist[i] < from) break;
            if (target.hist[i] > to) continue;
            sample.x = target.hist[i + 1];
            sample.y = target.hist[i + 2];
            sample.z = target.hist[i + 3];
            if (this.tagDistance(it.c, sample, C.CLAIM_TOLERANCE) !== null) {
                this.applyTag(it, target);
                return true;
            }
        }
        return false;
    }

    applyTag(tagger, tagged) {
        tagger.isIt = false;
        tagger.tags++;
        tagged.isIt = true;
        tagged.tagged++;
        tagged.stunUntil = this.liveTime + C.STUN_TIME;
        tagged.c.stun = C.STUN_TIME;
        this.lastTagAt = this.liveTime;
        for (const p of this.players) {
            if (p.brain) p.brain.think = Math.min(p.brain.think, 0.05 + p.brain.skill.reaction * p.brain.rng());
        }
        this.emit({
            type: 'tag',
            taggerId: tagger.id,
            taggedId: tagged.id,
            x: tagged.c.x,
            y: tagged.c.y,
            z: tagged.c.z,
            time: this.liveTime
        });
    }

    // Human players report where they are; bots are simulated here.
    setPlayerState(id, s) {
        const p = this.player(id);
        if (!p || p.isBot || p.gone || this.phase !== 'live') return;
        if (![s.x, s.y, s.z, s.vx, s.vy, s.vz].every(Number.isFinite)) return;
        const b = this.world.bounds;
        const c = p.c;
        c.x = clamp(s.x, b.minX, b.maxX);
        c.y = clamp(s.y, -30, 40);
        c.z = clamp(s.z, b.minZ, b.maxZ);
        c.vx = clamp(s.vx, -40, 40);
        c.vy = clamp(s.vy, -40, 40);
        c.vz = clamp(s.vz, -40, 40);
        c.yaw = Number.isFinite(s.yaw) ? s.yaw : c.yaw;
        const flags = s.flags | 0;
        c.grounded = (flags & C.FLAG_GROUNDED) !== 0;
        c.dashTime = (flags & C.FLAG_DASHING) !== 0 ? 0.05 : 0;
        c.inWater = (flags & C.FLAG_WATER) !== 0;
        c.groundId = Number.isInteger(s.gid) ? s.gid : -1;
        this.record(p);
    }

    // A human left mid-round: a bot takes over their runner so the round goes on.
    replaceWithBot(id, level = this.botLevel) {
        const p = this.player(id);
        if (!p || p.isBot) return;
        p.isBot = true;
        p.brain = new BotBrain(level, mulberry32(this.seed + p.slot * 104729));
        if (!this.nav) this.nav = getNav(this.map);
        this.emit({ type: 'roster', players: this.rosterInfo() });
    }

    finish() {
        if (this.phase === 'ended') return;
        // a touch on the buzzer still counts
        const it = this.it;
        if (it && this.liveTime >= it.stunUntil) {
            for (const p of this.players) {
                if (p !== it && !p.gone && this.tagDistance(it.c, p.c) !== null) {
                    this.applyTag(it, p);
                    break;
                }
            }
        }
        this.phase = 'ended';
        const loser = this.it;
        const order = [...this.players].sort((a, b) => {
            if (a === loser) return 1;
            if (b === loser) return -1;
            return a.itTime - b.itTime || b.tags - a.tags;
        });
        this.results = {
            loserId: loser ? loser.id : null,
            standings: order.map((p, i) => ({
                id: p.id,
                name: p.name,
                colorIndex: p.colorIndex,
                isBot: p.isBot,
                itTime: Math.round(p.itTime * 10) / 10,
                tags: p.tags,
                tagged: p.tagged,
                place: i + 1
            }))
        };
        this.emit({ type: 'end', results: this.results });
    }

    writeSnapshot() {
        const out = new Float32Array(C.SNAP_HEADER + this.players.length * C.SNAP_FIELDS);
        out[0] = this.clock;
        out[1] = this.liveTime;
        out[2] = this.timeLeft;
        let o = C.SNAP_HEADER;
        for (const p of this.players) {
            const c = p.c;
            let flags = 0;
            if (c.grounded) flags |= C.FLAG_GROUNDED;
            if (c.dashTime > 0) flags |= C.FLAG_DASHING;
            if (p.isIt) flags |= C.FLAG_IT;
            if (this.phase === 'live' && this.liveTime < p.stunUntil) flags |= C.FLAG_STUNNED;
            if (c.inWater) flags |= C.FLAG_WATER;
            const ground = c.grounded && c.groundId >= 0 ? this.world.solids[c.groundId] : null;
            out[o++] = c.x;
            out[o++] = c.y;
            out[o++] = c.z;
            out[o++] = c.vx;
            out[o++] = c.vy;
            out[o++] = c.vz;
            out[o++] = c.yaw;
            out[o++] = flags;
            out[o++] = ground && ground.motion ? c.groundId : -1;
            out[o++] = p.slot;
            out[o++] = p.itTime;
        }
        return out;
    }
}
