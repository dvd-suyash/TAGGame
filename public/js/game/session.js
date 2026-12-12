// A round played in this browser: solo against bots, or the all-bot match behind the menu.
// Sessions expose the same shape to the renderer and HUD as an online round:
//   players[] view objects, phase, timeLeft, countdown, results, update(dt, input) -> events
import * as C from '../../shared/constants.js';
import { Match } from '../../shared/match.js';
import { stepCharacter, NO_INPUT, EV_FELL } from '../../shared/physics.js';

export function viewOf(info) {
    return {
        id: info.id,
        name: info.name,
        colorIndex: info.colorIndex,
        isBot: !!info.isBot,
        slot: info.slot,
        isIt: !!info.isIt,
        stunned: false,
        dashing: false,
        grounded: true,
        inWater: false,
        x: info.spawn ? info.spawn[0] : 0,
        y: info.spawn ? info.spawn[1] : 0,
        z: info.spawn ? info.spawn[2] : 0,
        vx: 0, vy: 0, vz: 0, yaw: info.yaw || 0,
        itTime: 0,
        tags: 0,
        dashCooldown: 0
    };
}

export class LocalSession {
    constructor({ mapId, roster, meId = null, botLevel = 'normal', roundSeconds = C.ROUND_SECONDS, seed }) {
        this.kind = meId ? 'solo' : 'attract';
        this.meId = meId;
        this.events = [];
        this.match = new Match({ mapId, roster, seed, roundSeconds, botLevel, onEvent: ev => this.events.push(ev) });
        this.world = this.match.world;
        this.map = this.match.map;
        this.mapId = mapId;
        this.roundSeconds = roundSeconds;
        this.botLevel = botLevel;
        this.roster = roster;
        this.acc = 0;
        this.input = null;
        this.prev = this.match.players.map(p => [p.c.x, p.c.y, p.c.z]);
        this.players = this.match.rosterInfo().map(viewOf);
        if (meId) this.match.controllers.set(meId, (p, dt) => this.stepMe(p, dt));
        this.refresh(1);
    }

    stepMe(p, dt) {
        const inp = this.input ? this.input.tick() : NO_INPUT;
        const ev = stepCharacter(this.world, p.c, inp, dt, p.isIt ? C.IT_SPEED_MULT : 1);
        if (ev & EV_FELL) this.match.respawn(p);
    }

    update(dt, input) {
        this.input = input;
        const m = this.match;
        this.acc += Math.min(dt, 0.1);
        while (this.acc >= C.DT && m.phase !== 'ended') {
            m.players.forEach((p, i) => {
                const pr = this.prev[i];
                pr[0] = p.c.x; pr[1] = p.c.y; pr[2] = p.c.z;
            });
            m.step(C.DT);
            this.acc -= C.DT;
        }
        if (m.phase === 'ended') this.acc = 0;
        if (m.phase === 'countdown' && input) input.clearPresses();
        this.refresh(this.acc / C.DT);
        const out = this.events;
        this.events = [];
        return out;
    }

    // Smooth between the last two 60 Hz steps for high refresh rate screens.
    refresh(alpha) {
        const m = this.match;
        m.players.forEach((p, i) => {
            const v = this.players[i];
            const c = p.c;
            const pr = this.prev[i];
            const jump = Math.abs(c.x - pr[0]) + Math.abs(c.z - pr[2]) > 3;
            const a = jump ? 1 : alpha;
            v.x = pr[0] + (c.x - pr[0]) * a;
            v.y = pr[1] + (c.y - pr[1]) * a;
            v.z = pr[2] + (c.z - pr[2]) * a;
            v.vx = c.vx; v.vy = c.vy; v.vz = c.vz;
            v.yaw = c.yaw;
            v.grounded = c.grounded;
            v.inWater = c.inWater;
            v.dashing = c.dashTime > 0;
            v.dashCooldown = c.dashCooldown;
            v.isIt = p.isIt;
            v.isBot = p.isBot;
            v.stunned = m.phase === 'live' && m.liveTime < p.stunUntil;
            v.itTime = p.itTime;
            v.tags = p.tags;
        });
        this.phase = m.phase;
        this.timeLeft = m.timeLeft;
        this.liveTime = m.liveTime;
        this.countdown = m.phase === 'countdown' ? Math.max(0, C.COUNTDOWN_SECONDS - m.clock) : 0;
        this.results = m.results;
    }

    me() {
        return this.meId ? this.players.find(p => p.id === this.meId) : null;
    }

    dispose() {}
}
