// TAG 3D server: serves the game, helps phones on the same Wi-Fi join, and runs online rooms.
// Each room's match (bots, tags, timer) runs here; players' own movement comes from their browsers.
import express from 'express';
import compression from 'compression';
import { createServer } from 'node:http';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Server } from 'socket.io';
import qrcode from 'qrcode-generator';
import * as C from './public/shared/constants.js';
import { MAPS, MAP_ORDER, normalizeMapId } from './public/shared/maps.js';
import { Match } from './public/shared/match.js';
import { getNav } from './public/shared/nav.js';

const PORT = Number(process.env.PORT) || 3000;
const ROOT = path.dirname(fileURLToPath(import.meta.url));
const SNAPSHOT_EVERY = 2; // simulation ticks per snapshot: 30 a second
const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // no I or O: easy to read out loud
const BOT_NAMES = ['Pip', 'Mochi', 'Bolt', 'Tofu', 'Zuzu', 'Nori', 'Kiwi', 'Bean'];
const ROUND_LENGTHS = [45, 75, 120];

const app = express();
app.disable('x-powered-by');
app.use(compression());
app.use(express.static(path.join(ROOT, 'public'), {
    setHeaders(res, file) {
        const longLived = /[\\/](vendor|fonts)[\\/]/.test(file);
        res.setHeader('Cache-Control', longLived ? 'public, max-age=604800' : 'no-cache');
    }
}));

function lanAddresses() {
    const rank = a => (a.startsWith('192.168.') ? 0 : a.startsWith('10.') ? 1 : a.startsWith('172.') ? 2 : 3);
    const out = [];
    for (const list of Object.values(networkInterfaces())) {
        for (const info of list || []) {
            if (info.family === 'IPv4' && !info.internal) out.push(info.address);
        }
    }
    return out.sort((a, b) => rank(a) - rank(b));
}

app.get('/api/info', (req, res) => {
    res.set('Cache-Control', 'no-store').json({ lan: lanAddresses().map(a => `http://${a}:${PORT}`) });
});

app.get('/api/qr.svg', (req, res) => {
    const text = String(req.query.u || '');
    if (text.length > 300 || !/^https?:\/\/[^\s]+$/.test(text)) return res.status(400).end();
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    res.type('image/svg+xml').set('Cache-Control', 'no-cache');
    res.send(qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true }));
});

const http = createServer(app);
// A phone that drops off (Wi-Fi to mobile data, a tunnel) gets this long to come back with the
// same id and seat; Socket.IO restores its rooms and data, and the room keeps its runner.
const REJOIN_GRACE_MS = 30000;
const io = new Server(http, {
    maxHttpBufferSize: 16 * 1024,
    pingInterval: 10000,
    pingTimeout: 8000,
    connectionStateRecovery: { maxDisconnectionDuration: REJOIN_GRACE_MS, skipMiddlewares: true }
});

const rooms = new Map();

const clampInt = (v, lo, hi, fallback) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};

function cleanName(value) {
    const name = String(value ?? '').replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, 14);
    return name || 'Player';
}

function cleanSettings(input, base) {
    const s = { ...base };
    if (!input || typeof input !== 'object') return s;
    if ('mapId' in input) s.mapId = input.mapId === 'random' ? 'random' : normalizeMapId(input.mapId);
    if (C.BOT_LEVELS.includes(input.botLevel)) s.botLevel = input.botLevel;
    if ('maxPlayers' in input) s.maxPlayers = clampInt(input.maxPlayers, C.MIN_PLAYERS, C.MAX_PLAYERS, s.maxPlayers);
    if ('fillBots' in input) s.fillBots = !!input.fillBots;
    if (ROUND_LENGTHS.includes(Number(input.roundSeconds))) s.roundSeconds = Number(input.roundSeconds);
    return s;
}

function makeCode() {
    for (let tries = 0; tries < 2000; tries++) {
        let code = '';
        for (let i = 0; i < 4; i++) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
        if (!rooms.has(code)) return code;
    }
    throw new Error('ran out of room codes');
}

class Room {
    constructor(code, hostId) {
        this.code = code;
        this.hostId = hostId;
        this.members = new Map();
        this.settings = {
            mapId: 'map1',
            botLevel: 'normal',
            maxPlayers: C.DEFAULT_PLAYERS,
            fillBots: true,
            roundSeconds: C.ROUND_SECONDS
        };
        this.phase = 'lobby'; // lobby -> playing -> results -> playing ...
        this.match = null;
        this.results = null;
        this.round = 0;
        this.tick = 0;
        this.lastStep = 0;
    }

    publicState() {
        return {
            code: this.code,
            hostId: this.hostId,
            phase: this.phase,
            round: this.round,
            settings: this.settings,
            results: this.phase === 'results' ? this.results : null,
            members: [...this.members.values()].map(m => ({ id: m.id, name: m.name, colorIndex: m.colorIndex }))
        };
    }

    broadcast() {
        io.to(this.code).emit('room:state', this.publicState());
    }

    add(socket, name) {
        const used = new Set([...this.members.values()].map(m => m.colorIndex));
        let colorIndex = 0;
        while (used.has(colorIndex)) colorIndex++;
        this.members.set(socket.id, { id: socket.id, name, colorIndex, socket });
        socket.join(this.code);
        socket.data.room = this.code;
    }

    remove(id) {
        const m = this.members.get(id);
        if (!m) return;
        clearTimeout(m.dropTimer);
        this.members.delete(id);
        m.socket.leave(this.code);
        m.socket.data.room = null;
        if (!this.members.size) {
            rooms.delete(this.code);
            this.match = null;
            return;
        }
        // their runner keeps playing as a bot so the round is not ruined
        if (this.match && this.phase === 'playing') this.match.replaceWithBot(id, this.settings.botLevel);
        if (this.hostId === id) this.hostId = this.members.keys().next().value;
        this.broadcast();
    }

    start() {
        const roster = [...this.members.values()]
            .slice(0, C.MAX_PLAYERS)
            .map(m => ({ id: m.id, name: m.name, colorIndex: m.colorIndex }));
        const target = Math.max(C.MIN_PLAYERS, this.settings.fillBots ? this.settings.maxPlayers : roster.length);
        const usedColors = new Set(roster.map(r => r.colorIndex));
        const names = [...BOT_NAMES].sort(() => Math.random() - 0.5);
        for (let i = 0; roster.length < target; i++) {
            let colorIndex = 0;
            while (usedColors.has(colorIndex)) colorIndex++;
            usedColors.add(colorIndex);
            roster.push({ id: `bot-${this.round}-${i}`, name: names[i % names.length], isBot: true, colorIndex, level: this.settings.botLevel });
        }
        const mapId = this.settings.mapId === 'random'
            ? MAP_ORDER[Math.floor(Math.random() * MAP_ORDER.length)]
            : this.settings.mapId;
        this.round++;
        this.results = null;
        this.match = new Match({
            mapId,
            roster,
            roundSeconds: this.settings.roundSeconds,
            botLevel: this.settings.botLevel,
            onEvent: ev => this.onMatchEvent(ev)
        });
        this.phase = 'playing';
        this.tick = 0;
        this.lastStep = performance.now();
        io.to(this.code).emit('match:start', this.matchInfo());
        this.broadcast();
    }

    matchInfo() {
        const m = this.match;
        return {
            round: this.round,
            mapId: m.mapId,
            seed: m.seed,
            roundSeconds: m.roundSeconds,
            roster: m.rosterInfo(),
            phase: m.phase,
            clock: m.clock,
            liveTime: m.liveTime
        };
    }

    onMatchEvent(ev) {
        io.to(this.code).emit('match:event', ev);
        if (ev.type === 'end') {
            this.phase = 'results';
            this.results = ev.results;
            this.broadcast();
        }
    }

    step(now) {
        // Socket.IO can only restore a dropped player from a recent non-volatile packet
        // (snapshots are volatile), so keep one going out even when nothing happens.
        if (!(now - this.lastBeat < 5000)) {
            this.lastBeat = now;
            io.to(this.code).emit('room:beat');
        }
        if (!this.match || this.phase !== 'playing') return;
        const dt = Math.min(0.25, (now - this.lastStep) / 1000);
        this.lastStep = now;
        this.match.update(dt);
        this.tick++;
        if (this.tick % SNAPSHOT_EVERY === 0 || this.phase !== 'playing') {
            const snap = this.match.writeSnapshot();
            io.to(this.code).volatile.emit('snap', Buffer.from(snap.buffer));
        }
    }
}

// A bad message must never take the whole server down.
function guard(name, fn) {
    return (...args) => {
        try {
            fn(...args);
        } catch (err) {
            console.error(`socket handler "${name}" failed:`, err);
        }
    };
}

io.on('connection', socket => {
    // back within the grace period: same id, same seat; swap in the new socket
    const back = socket.recovered && socket.data.room ? rooms.get(socket.data.room) : null;
    const seat = back && back.members.get(socket.id);
    if (seat) {
        clearTimeout(seat.dropTimer);
        seat.dropTimer = null;
        seat.socket = socket;
        socket.join(back.code);
    } else {
        socket.data.room = null;
    }
    const bucket = { t: Date.now(), n: 0 };
    const room = () => (socket.data.room ? rooms.get(socket.data.room) || null : null);
    const leave = () => {
        const r = room();
        if (r) r.remove(socket.id);
    };

    socket.on('room:create', guard('room:create', (payload, ack) => {
        if (typeof ack !== 'function') return;
        leave();
        const r = new Room(makeCode(), socket.id);
        r.settings = cleanSettings(payload?.settings, r.settings);
        rooms.set(r.code, r);
        r.add(socket, cleanName(payload?.name));
        ack({ ok: true, code: r.code, you: socket.id });
        r.broadcast();
    }));

    socket.on('room:join', guard('room:join', (payload, ack) => {
        if (typeof ack !== 'function') return;
        const code = String(payload?.code || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        const r = rooms.get(code);
        if (!r) return ack({ ok: false, error: `No room called ${code || 'that'}. Check the code with your host.` });
        if (r.members.has(socket.id)) return ack({ ok: true, code: r.code, you: socket.id });
        if (r.members.size >= C.MAX_PLAYERS) return ack({ ok: false, error: 'That room is full: 6 players is the limit.' });
        leave();
        r.add(socket, cleanName(payload?.name));
        ack({ ok: true, code: r.code, you: socket.id });
        r.broadcast();
        // joined mid-round: watch it now, play from the next round
        if (r.match && r.phase === 'playing') socket.emit('match:start', { ...r.matchInfo(), spectating: true });
    }));

    socket.on('room:leave', guard('room:leave', leave));

    socket.on('room:settings', guard('room:settings', settings => {
        const r = room();
        if (!r || r.hostId !== socket.id || r.phase === 'playing') return;
        r.settings = cleanSettings(settings, r.settings);
        r.broadcast();
    }));

    socket.on('room:start', guard('room:start', () => {
        const r = room();
        if (!r || r.hostId !== socket.id || r.phase === 'playing') return;
        r.start();
    }));

    socket.on('state', guard('state', s => {
        const r = room();
        if (!r || !r.match || r.phase !== 'playing' || !Array.isArray(s) || s.length !== 9) return;
        const now = Date.now();
        if (now - bucket.t >= 1000) { bucket.t = now; bucket.n = 0; }
        if (++bucket.n > 90) return;
        r.match.setPlayerState(socket.id, {
            x: s[0], y: s[1], z: s[2], vx: s[3], vy: s[4], vz: s[5], yaw: s[6], flags: s[7], gid: s[8]
        });
    }));

    // payload: target id, or { id, t } where t is the server clock of what the tagger saw
    socket.on('tag:claim', guard('tag:claim', claim => {
        const r = room();
        if (!r || !r.match || r.phase !== 'playing') return;
        const targetId = typeof claim === 'string' ? claim : claim && claim.id;
        if (typeof targetId !== 'string') return;
        const seenAt = claim && Number.isFinite(claim.t) ? claim.t : null;
        r.match.claimTag(socket.id, targetId, seenAt);
    }));

    socket.on('ping:t', guard('ping:t', ack => {
        if (typeof ack === 'function') ack(Date.now());
    }));

    socket.on('disconnect', guard('disconnect', reason => {
        const r = room();
        const m = r && r.members.get(socket.id);
        // left on purpose: free the seat now; dropped: hold it for the grace period
        if (!m || reason === 'client namespace disconnect' || reason === 'server namespace disconnect') return leave();
        clearTimeout(m.dropTimer);
        m.dropTimer = setTimeout(() => {
            const still = rooms.get(r.code);
            if (still && still.members.get(socket.id) === m) still.remove(socket.id);
        }, REJOIN_GRACE_MS);
    }));
});

setInterval(() => {
    const now = performance.now();
    for (const r of rooms.values()) {
        try {
            r.step(now);
        } catch (err) {
            console.error(`room ${r.code} crashed and was closed:`, err);
            io.to(r.code).emit('room:closed', { reason: 'Something went wrong in this room. Start a new one.' });
            rooms.delete(r.code);
        }
    }
}, 1000 / 60);

http.listen(PORT, '0.0.0.0', () => {
    console.log(`TAG 3D is running: http://localhost:${PORT}`);
    const lan = lanAddresses();
    if (lan.length) console.log(`Phones on the same Wi-Fi can join at http://${lan[0]}:${PORT}`);
    // Build the bots' route maps up front so the first round starts without a hitch.
    for (const id of MAP_ORDER) getNav(MAPS[id]);
});
