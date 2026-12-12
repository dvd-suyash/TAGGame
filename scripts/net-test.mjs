// End-to-end check of the online server: two players join a room, play part of a
// round against bots, one leaves, and the round finishes. Takes about a minute.
// Run: node scripts/net-test.mjs
import { spawn } from 'node:child_process';
import { io } from 'socket.io-client';
import * as C from '../public/shared/constants.js';

const PORT = 3217;
const BASE = `http://127.0.0.1:${PORT}`;
const failures = [];
const check = (ok, what) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`);
    if (!ok) failures.push(what);
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const server = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: String(PORT) }, stdio: ['ignore', 'pipe', 'inherit'] });
process.on('exit', () => server.kill());
await new Promise((resolve, reject) => {
    server.stdout.on('data', d => { if (String(d).includes('running')) resolve(); });
    server.on('exit', code => reject(new Error(`server exited early (${code})`)));
});

try {
    // static files and helpers
    for (const url of ['/', '/shared/match.js', '/socket.io/socket.io.esm.min.js', '/vendor/three.min.js']) {
        const res = await fetch(BASE + url, { headers: { 'accept-encoding': 'gzip' } });
        check(res.ok, `GET ${url} -> ${res.status} ${res.headers.get('content-encoding') || ''}`);
    }
    const info = await (await fetch(`${BASE}/api/info`)).json();
    check(Array.isArray(info.lan), `/api/info lists LAN urls: ${info.lan.join(', ') || '(none)'}`);
    const qr = await fetch(`${BASE}/api/qr.svg?u=${encodeURIComponent('http://192.168.1.2:3000/?join=ABCD')}`);
    check(qr.ok && (await qr.text()).startsWith('<svg'), '/api/qr.svg returns an svg');
    check((await fetch(`${BASE}/api/qr.svg?u=javascript:alert(1)`)).status === 400, '/api/qr.svg refuses non-http text');

    const a = io(BASE, { transports: ['websocket'] });
    const b = io(BASE, { transports: ['websocket'] });
    await Promise.all([a, b].map(s => new Promise(r => s.on('connect', r))));
    const log = { a: [], b: [] };
    const snaps = { a: 0, b: 0 };
    let lastSnapB = null;
    const states = { a: null, b: null };
    const starts = { a: null, b: null };
    for (const [k, s] of [['a', a], ['b', b]]) {
        s.on('match:event', ev => log[k].push(ev));
        s.on('snap', buf => { snaps[k]++; if (k === 'b') lastSnapB = new Float32Array(buf instanceof ArrayBuffer ? buf : buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)); });
        s.on('room:state', st => { states[k] = st; });
        s.on('match:start', m => { starts[k] = m; });
    }

    const created = await a.emitWithAck('room:create', { name: 'Asha<script>', settings: { mapId: 'map3', maxPlayers: 4, fillBots: true, botLevel: 'normal', roundSeconds: 45 } });
    check(created.ok && /^[A-Z]{4}$/.test(created.code), `host created room ${created.code}`);
    const bad = await b.emitWithAck('room:join', { code: 'ZZZZ', name: 'Ben' });
    check(!bad.ok && bad.error, `joining a missing room explains why: "${bad.error}"`);
    const joined = await b.emitWithAck('room:join', { code: created.code.toLowerCase(), name: 'Ben' });
    check(joined.ok, 'second player joined with a lower-case code');
    await sleep(150);
    check(states.a?.members.length === 2 && states.a.hostId === a.id, 'room shows 2 members and the right host');
    check(states.a.members[0].name === 'Ashascript', `names are cleaned ("${states.a.members[0].name}")`);
    check(states.a.members[0].colorIndex !== states.a.members[1].colorIndex, 'players get different colours');

    b.emit('room:start');
    await sleep(150);
    check(!starts.a, 'a non-host cannot start the round');
    a.emit('room:start');
    await sleep(200);
    check(starts.a && starts.b && starts.a.roster.length === 4, `round started for both with ${starts.a?.roster.length} runners`);
    check(starts.a.roster.filter(r => r.isBot).length === 2, 'two bots filled the empty slots');
    const roster = starts.a.roster;
    const slotOf = id => roster.find(r => r.id === id).slot;

    // both humans stand on their spawn points and report in, 30 times a second
    const pos = { [a.id]: [...roster.find(r => r.id === a.id).spawn], [b.id]: [...roster.find(r => r.id === b.id).spawn] };
    const sendState = (s) => {
        const p = s.connected ? pos[s.id] : null;
        if (p) s.emit('state', [p[0], p[1], p[2], 0, 0, 0, 0, C.FLAG_GROUNDED, -1]);
    };
    const pump = setInterval(() => { sendState(a); sendState(b); }, 33);

    await sleep((C.COUNTDOWN_SECONDS + 0.3) * 1000);
    check(log.a.some(e => e.type === 'go'), 'countdown finished and the round went live');
    const before = snaps.b;
    await sleep(1000);
    const rate = snaps.b - before;
    check(rate >= 25 && rate <= 35, `snapshots arrive about 30 a second (${rate}/s)`);
    const off = C.SNAP_HEADER + slotOf(b.id) * C.SNAP_FIELDS;
    check(lastSnapB && Math.abs(lastSnapB[off] - pos[b.id][0]) < 0.01, 'server echoes the player\'s reported position');

    // If a human is IT, walk them into the other human and claim the tag.
    const itId = roster.find(r => r.isIt).id;
    await sleep(C.START_HOLD_SECONDS * 1000);
    if (itId === a.id || itId === b.id) {
        const tagger = itId === a.id ? a : b;
        const target = itId === a.id ? b : a;
        pos[tagger.id] = [pos[target.id][0] + 0.9, pos[target.id][1], pos[target.id][2]];
        sendState(tagger);
        await sleep(60);
        tagger.emit('tag:claim', target.id);
        await sleep(300);
        check(log.a.some(e => e.type === 'tag' && e.taggerId === tagger.id && e.taggedId === target.id), 'a human tag claim within reach is accepted');
    } else {
        await sleep(12000);
        check(log.a.some(e => e.type === 'tag'), 'bots tag each other on the server');
    }

    // a claim from someone who is not IT is ignored
    const tagsBefore = log.a.filter(e => e.type === 'tag').length;
    const nowIt = [...log.a].reverse().find(e => e.type === 'tag')?.taggedId ?? itId;
    const notIt = nowIt === a.id ? b : a;
    notIt.emit('tag:claim', nowIt);
    await sleep(200);
    check(log.a.filter(e => e.type === 'tag' && e.taggerId === notIt.id).length === 0 || log.a.filter(e => e.type === 'tag').length === tagsBefore, 'claims from a runner who is not IT are ignored');

    // b's network drops mid-round (phone switching Wi-Fi to mobile data) and comes back
    const bId = b.id;
    const snapsBefore = snaps.b;
    b.io.engine.close();
    await new Promise(r => b.once('connect', r));
    check(b.recovered && b.id === bId, 'a dropped player reconnects with the same id');
    await sleep(400);
    check(snaps.b > snapsBefore, 'snapshots resume after the reconnect');
    check(!log.a.some(e => e.type === 'roster' && e.players.find(p => p.id === bId)?.isBot), 'a reconnected runner is not handed to a bot');
    check(states.a.members.some(m => m.id === bId), 'the reconnected player keeps their seat');

    // host leaves mid-round: the round goes on, a bot takes over, b becomes host
    const aId = a.id;
    a.disconnect();
    await sleep(300);
    check(states.b.hostId === b.id, 'host left: the other player is now host');
    const rosterEv = [...log.b].reverse().find(e => e.type === 'roster');
    check(rosterEv && rosterEv.players.find(p => p.id === aId)?.isBot, 'the leaver\'s runner is now a bot');

    // late joiner watches the round in progress
    const c = io(BASE, { transports: ['websocket'] });
    await new Promise(r => c.on('connect', r));
    let cStart = null;
    c.on('match:start', m => { cStart = m; });
    await c.emitWithAck('room:join', { code: created.code, name: 'Cal' });
    await sleep(200);
    check(cStart?.spectating === true, 'someone joining mid-round spectates until the next round');

    // wait for the buzzer
    const deadline = Date.now() + 50000;
    while (!log.b.some(e => e.type === 'end') && Date.now() < deadline) await sleep(250);
    const end = log.b.find(e => e.type === 'end');
    check(!!end, 'the round ended on time');
    if (end) {
        const st = end.results.standings;
        check(st.length === 4 && st[3].id === end.results.loserId, 'results rank everyone, the last IT comes last');
        check(st.every((s, i) => i === 0 || i === 3 || s.itTime >= st[i - 1].itTime), 'others are ranked by least time as IT');
        console.log('     standings:', st.map(s => `${s.place}. ${s.name} ${s.itTime}s it, ${s.tags} tags`).join(' | '));
    }
    await sleep(200);
    check(states.b.phase === 'results', 'room shows results after the round');
    b.emit('room:start');
    await sleep(300);
    check(states.b.phase === 'playing' && states.b.round === 2, 'host can start the next round');
    check(starts.b.roster.filter(r => !r.isBot).length === 2, 'the late joiner plays in the next round');
    clearInterval(pump);
    b.disconnect();
    c.disconnect();
} catch (err) {
    console.error(err);
    failures.push(String(err));
} finally {
    server.kill();
}
console.log(failures.length ? `\n${failures.length} check(s) failed` : '\nall network checks passed');
process.exit(failures.length ? 1 : 0);
