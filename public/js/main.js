// TAG 3D: boots the renderer, runs the bot match behind the menu, and moves between
// solo rounds, online rooms and results.
import * as C from '../shared/constants.js';
import { MAPS, MAP_ORDER } from '../shared/maps.js';
import { Stage } from './render/stage.js';
import { ArenaView } from './render/arena.js';
import { Characters } from './render/characters.js';
import { Effects } from './render/fx.js';
import { FollowCamera } from './game/camera.js';
import { Input } from './game/input.js';
import { LocalSession } from './game/session.js';
import { Hud } from './ui/hud.js';
import { Menus } from './ui/menus.js';
import { sfx, unlockAudio, setSound, soundEnabled } from './audio.js';

const $ = id => document.getElementById(id);
const app = $('app');
const isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0 && !matchMedia('(pointer: fine)').matches;
app.dataset.touch = String(isTouch);

const stage = new Stage($('scene'));
const characters = new Characters(stage, $('labels'));
const fx = new Effects(stage.scene);
const camera = new FollowCamera(stage);
const input = new Input();
const hud = new Hud();
input.enabled = false;
input.attachTouch({
    zone: $('stickZone'),
    stickEl: $('stick'),
    knobEl: $('knob'),
    jumpBtn: $('btnJump'),
    dashBtn: $('btnDash'),
    onFirstTouch: () => { app.dataset.touch = 'true'; }
});

const BOT_NAMES = ['Pip', 'Mochi', 'Bolt', 'Tofu', 'Zuzu', 'Nori', 'Kiwi', 'Bean'];
const shuffled = list => [...list].sort(() => Math.random() - 0.5);

let session = null;
let arena = null;
let screen = 'home';
let paused = false;
let net = null;
let NetMod = null;
let joinBase = location.origin;
let attractIndex = Math.floor(Math.random() * MAP_ORDER.length);
let pendingResults = null;
const tracks = new Map();

const menus = new Menus(app, {
    onSolo: () => startSolo(),
    onHost: () => hostRoom(),
    onJoin: code => joinRoom(code),
    onStart: () => net && net.start(),
    onLeave: () => leaveOnline(),
    onRoomSettings: s => { if (net && net.room && net.room.hostId === net.id) net.settings(s); },
    onAgain: () => playAgain(),
    onResultsBack: () => resultsBack(),
    onPause: () => setPaused(true),
    onResume: () => setPaused(false),
    onQuit: () => quitRound(),
    onSound: () => {
        setSound(!soundEnabled());
        menus.setSoundLabel(soundEnabled());
    }
});
menus.setSoundLabel(soundEnabled());

// ---------------------------------------------------------------------------
// Sessions

function startSession(s) {
    if (session) session.dispose();
    session = s;
    if (!arena || arena.map.id !== s.map.id) {
        if (arena) arena.dispose();
        arena = new ArenaView(stage, s.map, s.world);
    } else {
        arena.setWorld(s.world);
    }
    characters.clear();
    characters.sync(s.players, s.meId);
    fx.clear();
    tracks.clear();
    const focus = s.me() || s.players.find(p => p.isIt) || s.players[0];
    camera.setBounds(s.map.bounds);
    camera.zoom = s.meId ? 1 : 1.2;
    camera.snap(focus.x, focus.y, focus.z);
    hud.reset(s);
    pendingResults = null;
}

function startAttract() {
    const mapId = MAP_ORDER[attractIndex++ % MAP_ORDER.length];
    const names = shuffled(BOT_NAMES);
    const roster = [0, 1, 2, 3].map(i => ({ id: `a${i}`, name: names[i], isBot: true, colorIndex: i, level: 'normal' }));
    startSession(new LocalSession({ mapId, roster, botLevel: 'normal', roundSeconds: 60 }));
}

function startSolo() {
    unlockAudio();
    const st = menus.solo;
    const mapId = st.mapId === 'random' || !MAPS[st.mapId] ? MAP_ORDER[Math.floor(Math.random() * MAP_ORDER.length)] : st.mapId;
    const names = shuffled(BOT_NAMES);
    const roster = [{ id: 'me', name: menus.name, colorIndex: 0 }];
    for (let i = 0; i < st.bots; i++) roster.push({ id: `bot${i}`, name: names[i], isBot: true, colorIndex: i + 1, level: st.level });
    localStorage.setItem('tag.name', menus.name);
    startSession(new LocalSession({ mapId, roster, meId: 'me', botLevel: st.level, roundSeconds: st.seconds }));
    enterPlay();
}

let rotateTipShown = false;

function enterPlay() {
    screen = 'play';
    paused = false;
    $('pause').hidden = true;
    menus.show('play');
    $('touch').hidden = app.dataset.touch !== 'true';
    input.enabled = true;
    input.releaseAll();
    if (app.dataset.touch === 'true' && document.documentElement.requestFullscreen && !document.fullscreenElement) {
        document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
    }
    // the arenas are wide, so a tall screen sees little to either side
    if (app.dataset.touch === 'true' && innerHeight > innerWidth && !rotateTipShown) {
        rotateTipShown = true;
        menus.toast('Tip: turn your phone sideways to see more of the arena', 3500);
    }
}

function goHome() {
    screen = 'home';
    paused = false;
    $('pause').hidden = true;
    input.enabled = false;
    menus.show('home');
    startAttract();
}

function setPaused(on) {
    if (screen !== 'play') return;
    paused = on;
    $('pause').hidden = !on;
    input.enabled = !on;
    input.releaseAll();
    menus.setPauseNote(on && session && session.kind === 'online' ? 'The round keeps going for everyone else while this menu is open.' : '');
}

function quitRound() {
    if (session && session.kind === 'online') leaveOnline();
    else goHome();
}

function playAgain() {
    if (session && session.kind === 'online') {
        if (net && net.room && net.room.hostId === net.id) net.start();
        return;
    }
    startSolo();
}

function resultsBack() {
    if (session && session.kind === 'online' && net && net.room) {
        screen = 'lobby';
        menus.show('lobby');
        menus.renderLobby(net.room, net.id, joinBase);
        return;
    }
    goHome();
}

function showResults() {
    if (!session || !session.results) return;
    screen = 'results';
    input.enabled = false;
    menus.show('results');
    const map = session.map;
    const isHost = !!(net && net.room && net.room.hostId === net.id);
    menus.renderResults({ results: session.results, meId: session.meId, mapName: `${map.name} · ${map.tagline}`, kind: session.kind, isHost });
    const mine = session.results.standings.find(s => s.id === session.meId);
    if (mine) {
        if (mine.id === session.results.loserId) sfx.lose();
        else if (mine.place === 1) sfx.win();
    }
    setTimeout(() => $('btnAgain').disabled || $('btnAgain').focus({ preventScroll: true }), 50);
}

// ---------------------------------------------------------------------------
// Online

async function ensureNet() {
    if (net) return net;
    NetMod = await import('./game/net.js');
    net = new NetMod.Net();
    net.on('room', room => {
        if (screen === 'lobby') menus.renderLobby(room, net.id, joinBase);
        if (screen === 'results' && session && session.kind === 'online') {
            const btn = $('btnAgain');
            const isHost = room.hostId === net.id;
            btn.disabled = !isHost;
            btn.textContent = isHost ? 'Next round' : 'Waiting for the host…';
        }
    });
    net.on('matchStart', info => {
        startSession(new NetMod.OnlineSession(net, info));
        enterPlay();
        if (info.spectating) menus.toast('Round in progress. You join the next one.');
    });
    net.on('closed', info => {
        menus.toast(info.reason || 'The room was closed.');
        goHome();
    });
    // A dropped phone gets 30 s to come back to its seat (the server holds it that long).
    let dropTimer = null;
    net.on('disconnect', reason => {
        if (screen === 'home') return;
        if (reason === 'io server disconnect' || reason === 'io client disconnect') {
            menus.toast('Lost connection to the game server.', 4000);
            goHome();
            return;
        }
        menus.toast('Connection lost. Reconnecting…', 30000);
        clearTimeout(dropTimer);
        dropTimer = setTimeout(() => {
            if (net.connected || screen === 'home') return;
            menus.toast('Could not reconnect. Check your internet and join again.', 5000);
            goHome();
        }, 30000);
    });
    net.on('connect', recovered => {
        clearTimeout(dropTimer);
        // came back after we gave up: give the seat back instead of leaving a ghost
        if (screen === 'home') { if (recovered) net.leave(); return; }
        if (recovered) menus.toast('Back in the game.', 1500);
        else {
            menus.toast('The server restarted or your seat expired. Join again.', 5000);
            goHome();
        }
    });
    try {
        const info = await fetch('/api/info').then(r => r.json());
        const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
        if (local && info.lan && info.lan.length) joinBase = info.lan[0];
    } catch {
        // static hosting without the API: share the page's own address
    }
    return net;
}

async function hostRoom() {
    unlockAudio();
    menus.homeError('');
    try {
        const n = await ensureNet();
        localStorage.setItem('tag.name', menus.name);
        const res = await n.create(menus.name, menus.roomSettings());
        if (!res.ok) throw new Error(res.error || 'Could not create a room.');
        showLobby();
    } catch (err) {
        menus.homeError(err.message.includes('timed out') ? 'The game server did not answer. Is it running?' : err.message);
    }
}

async function joinRoom(raw) {
    unlockAudio();
    menus.homeError('');
    const code = String(raw || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) {
        menus.homeError('Room codes are 4 letters.');
        return;
    }
    try {
        const n = await ensureNet();
        localStorage.setItem('tag.name', menus.name);
        const res = await n.join(code, menus.name);
        if (!res.ok) throw new Error(res.error);
        if (!session || session.kind !== 'online') showLobby();
    } catch (err) {
        menus.homeError(err.message.includes('timed out') ? 'The game server did not answer. Is it running?' : err.message);
    }
}

function showLobby() {
    screen = 'lobby';
    input.enabled = false;
    menus.show('lobby');
    if (net.room) menus.renderLobby(net.room, net.id, joinBase);
}

function leaveOnline() {
    if (net) net.leave();
    goHome();
}

// ---------------------------------------------------------------------------
// Events: rules (tags, countdown, end) and effects derived from movement

const nameOf = id => {
    const p = session.players.find(q => q.id === id);
    if (!p) return 'Someone';
    return p.id === session.meId ? 'You' : p.name;
};

function nearness(p) {
    if (!session.meId) return screen === 'home' ? 0 : 0.6;
    if (p.id === session.meId) return 1;
    const me = session.me();
    const d = Math.hypot(p.x - me.x, p.z - me.z);
    return Math.max(0, 1 - d / 22) * 0.8;
}

function handleEvents(events) {
    const playing = screen === 'play';
    for (const ev of events) {
        if (ev.type === 'countdown') {
            if (playing) sfx.count();
        } else if (ev.type === 'go') {
            if (playing) sfx.go();
        } else if (ev.type === 'tag') {
            const victim = session.players.find(p => p.id === ev.taggedId);
            const x = victim ? victim.x : ev.x;
            const y = victim ? victim.y : ev.y;
            const z = victim ? victim.z : ev.z;
            fx.burst(x, y + 0.8, z, C.IT_COLOR, 22, 6, 0.13, 0.7);
            fx.burst(x, y + 0.8, z, '#ffd04d', 10, 4, 0.09, 0.5);
            fx.ring(x, y + 0.1, z, C.IT_COLOR, 3.2, 0.5);
            if (!playing) continue;
            if (ev.taggedId === session.meId) {
                sfx.youreIt();
                camera.shake(0.5);
                input.vibrate(70);
            } else if (ev.taggerId === session.meId) {
                sfx.escaped();
                camera.shake(0.25);
                input.vibrate(30);
            } else {
                sfx.tag(Math.max(0.25, nearness(victim || { x, z, id: '' })));
            }
            hud.addFeed(`${escapeHtml(nameOf(ev.taggerId))} tagged <b>${escapeHtml(nameOf(ev.taggedId))}</b>`);
        } else if (ev.type === 'end') {
            if (playing) {
                sfx.buzzer();
                input.enabled = false;
                pendingResults = setTimeout(showResults, 1500);
            } else if (screen === 'home' && session.kind === 'attract') {
                setTimeout(() => { if (screen === 'home' && session && session.phase === 'ended') startAttract(); }, 2500);
            }
        } else if (ev.type === 'roster') {
            characters.sync(session.players, session.meId);
        }
    }
}

function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

function physicalFx(p) {
    let t = tracks.get(p.id);
    if (!t) {
        tracks.set(p.id, { g: p.grounded, vy: p.vy, dash: p.dashing, water: p.inWater });
        return;
    }
    const isMe = p.id === session.meId;
    const near = nearness(p);
    const dust = session.map.theme === 'snow' ? '#ffffff' : '#ece4d6';
    if (t.g && !p.grounded && p.vy > 4) {
        if (p.vy > C.JUMP_VELOCITY + 1.5) {
            fx.ring(p.x, p.y + 0.15, p.z, '#3cd6c5', 2.4, 0.45);
            const pad = session.world.pads.reduce((best, q) => {
                const d = Math.hypot(q.x - p.x, q.z - p.z);
                return d < 2 && (!best || d < best.d) ? { id: q.id, d } : best;
            }, null);
            if (pad) arena.padBounce(pad.id);
            if (near > 0) sfx.pad(near);
        } else {
            fx.dust(p.x, p.y, p.z, 0.35, dust);
            if (isMe && screen === 'play') sfx.jump();
        }
    }
    if (!t.g && p.grounded) {
        const impact = -t.vy;
        if (impact > 6) {
            fx.dust(p.x, p.y, p.z, Math.min(1.5, impact / 12), dust);
            if (near > 0) sfx.land(near * Math.min(1, impact / 14));
            if (isMe && impact > 17) camera.shake(0.12);
        }
    }
    if (!t.dash && p.dashing && near > 0) sfx.dash(near);
    if (p.dashing) fx.trail(p.x, p.y, p.z, C.PLAYER_COLORS[p.colorIndex % 6].hex);
    if (!t.water && p.inWater) {
        fx.splash(p.x, p.y, p.z);
        if (near > 0) sfx.splash(near);
    }
    t.g = p.grounded;
    t.vy = p.vy;
    t.dash = p.dashing;
    t.water = p.inWater;
}

// ---------------------------------------------------------------------------
// Frame loop

let last = performance.now();
let time = 0;
const fadeFocus = { x: 0, y: 0, z: 0 };

function frame(now) {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
    last = now;
    time += dt;
    input.sample();

    if (session) {
        const frozen = paused && session.kind !== 'online';
        if (!frozen) {
            const controlling = screen === 'play' && !paused && session.meId && session.phase !== 'ended';
            handleEvents(session.update(dt, controlling ? input : null));
        }
        characters.update(session.players, frozen ? 0 : dt, time, session.world);
        if (!frozen) for (const p of session.players) physicalFx(p);

        const me = session.me();
        const playingMe = screen === 'play' && me;
        const focus = playingMe ? me : (session.players.find(p => p.isIt) || session.players[0]);
        camera.zoom = playingMe ? 1 : 1.2;
        camera.update(frozen ? 0 : dt, focus);
        fadeFocus.x = focus.x;
        fadeFocus.y = focus.y + 0.9;
        fadeFocus.z = focus.z;
        arena.update(frozen ? 0 : dt, fadeFocus);
        if (screen === 'play') hud.update(session, stage, camera);
    }
    fx.update(paused && session && session.kind !== 'online' ? 0 : dt);
    stage.render(now);
}

// ---------------------------------------------------------------------------
// Boot

window.addEventListener('keydown', e => {
    if (e.code === 'Escape' && screen === 'play') setPaused(!paused);
});
document.addEventListener('visibilitychange', () => {
    if (document.hidden && screen === 'play' && session && session.kind === 'solo') setPaused(true);
});
window.addEventListener('pointerdown', unlockAudio, { once: true });
window.addEventListener('keydown', unlockAudio, { once: true });

const params = new URLSearchParams(location.search);
const joinCode = (params.get('join') || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
if (joinCode) {
    $('codeInput').value = joinCode;
    history.replaceState(null, '', location.pathname);
    menus.toast(`Room ${joinCode}: check your name, then press Join`, 4000);
}

goHome();
requestAnimationFrame(frame);
// handle for poking at a running game from the console
window.__tag = { get session() { return session; }, get arena() { return arena; }, stage, camera };
