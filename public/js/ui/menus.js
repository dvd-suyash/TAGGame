// Screens around the game: home, solo settings, online lobby, results, pause, toasts.
import * as C from '../../shared/constants.js';
import { MAPS, MAP_ORDER } from '../../shared/maps.js';

const $ = id => document.getElementById(id);
const SWATCH = { sunset: '#ff8a5c', snow: '#9cc4e8', courtyard: '#dc8656', cathedral: '#8f7ab8', bunker: '#9aa07a' };
const LEVELS = [['easy', 'Easy'], ['normal', 'Normal'], ['hard', 'Hard']];
const SECONDS = [[45, '45 s'], [75, '75 s'], [120, '2 min']];

function load(key, fallback) {
    try {
        return { ...fallback, ...JSON.parse(localStorage.getItem(key) || '{}') };
    } catch {
        return { ...fallback };
    }
}

function seg(container, name, options, current, onChange) {
    container.textContent = '';
    for (const [value, label] of options) {
        const l = document.createElement('label');
        const input = document.createElement('input');
        input.type = 'radio';
        input.name = name;
        input.value = String(value);
        input.checked = String(value) === String(current);
        input.addEventListener('change', () => onChange(value));
        const span = document.createElement('span');
        span.textContent = label;
        l.append(input, span);
        container.appendChild(l);
    }
}

function setSeg(container, value) {
    for (const input of container.querySelectorAll('input')) input.checked = input.value === String(value);
}

export class Menus {
    constructor(app, handlers) {
        this.app = app;
        this.h = handlers;
        this.sections = ['home', 'lobby', 'results'].map($);
        this.solo = load('tag.solo', { mapId: 'map1', bots: 3, level: 'normal', seconds: 75 });
        this.room = load('tag.room', { mapId: 'map1', maxPlayers: 4, botLevel: 'normal', roundSeconds: 75 });

        const nameInput = $('nameInput');
        nameInput.value = localStorage.getItem('tag.name') || `Runner ${Math.floor(10 + Math.random() * 90)}`;
        nameInput.addEventListener('change', () => localStorage.setItem('tag.name', this.name));

        $('btnSolo').addEventListener('click', () => handlers.onSolo());
        $('btnSoloSettings').addEventListener('click', () => this.openSheet('soloSheet'));
        $('btnHost').addEventListener('click', () => handlers.onHost());
        $('joinForm').addEventListener('submit', e => {
            e.preventDefault();
            handlers.onJoin($('codeInput').value);
        });
        $('codeInput').addEventListener('input', e => {
            e.target.value = e.target.value.toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
        });
        $('soloForm').addEventListener('submit', e => {
            e.preventDefault();
            this.closeSheet('soloSheet');
            handlers.onSolo();
        });
        for (const sheet of document.querySelectorAll('.sheet')) {
            sheet.addEventListener('click', e => {
                if (e.target === sheet || e.target.closest('[data-close]')) {
                    if (sheet.id === 'pause') handlers.onResume();
                    else this.closeSheet(sheet.id);
                }
            });
        }
        $('btnStart').addEventListener('click', () => handlers.onStart());
        $('btnLeave').addEventListener('click', () => handlers.onLeave());
        $('btnShare').addEventListener('click', () => this.share());
        $('btnAgain').addEventListener('click', () => handlers.onAgain());
        $('btnResultsMenu').addEventListener('click', () => handlers.onResultsBack());
        $('btnPause').addEventListener('click', () => handlers.onPause());
        $('btnResume').addEventListener('click', () => handlers.onResume());
        $('btnQuit').addEventListener('click', () => handlers.onQuit());
        $('btnSound').addEventListener('click', () => handlers.onSound());

        this.buildSolo();
        this.buildRoom();
    }

    get name() {
        const v = $('nameInput').value.replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, 14);
        return v || 'Player';
    }

    show(screen) {
        this.app.dataset.screen = screen;
        for (const s of this.sections) s.hidden = s.id !== screen;
        $('hud').hidden = screen !== 'play';
    }

    openSheet(id) {
        $(id).hidden = false;
        const first = $(id).querySelector('input:checked') || $(id).querySelector('button, input');
        if (first) first.focus({ preventScroll: true });
    }

    closeSheet(id) {
        $(id).hidden = true;
    }

    homeError(text) {
        $('homeError').textContent = text || '';
    }

    toast(text, ms = 2600) {
        const t = $('toast');
        t.textContent = text;
        t.classList.add('is-on');
        clearTimeout(this.toastTimer);
        this.toastTimer = setTimeout(() => t.classList.remove('is-on'), ms);
    }

    setSoundLabel(on) {
        $('btnSound').textContent = on ? 'Sound: on' : 'Sound: off';
    }

    // ---- solo settings
    buildSolo() {
        const box = $('soloMaps');
        for (const id of [...MAP_ORDER, 'random']) {
            const m = MAPS[id];
            const label = document.createElement('label');
            label.className = 'map-card';
            label.style.setProperty('--swatch', m ? SWATCH[m.theme] : 'linear-gradient(90deg,#ff8a5c,#9cc4e8,#dc8656,#8f7ab8,#9aa07a)');
            const input = document.createElement('input');
            input.type = 'radio';
            input.name = 'soloMap';
            input.value = id;
            input.checked = this.solo.mapId === id;
            input.addEventListener('change', () => this.saveSolo({ mapId: id }));
            const strong = document.createElement('strong');
            strong.textContent = m ? m.name : 'Surprise me';
            const small = document.createElement('small');
            small.textContent = m ? m.tagline : 'A different arena each round';
            label.append(input, strong, small);
            box.appendChild(label);
        }
        seg($('soloBots'), 'soloBots', [1, 2, 3, 4, 5].map(n => [n, String(n)]), this.solo.bots, v => this.saveSolo({ bots: v }));
        seg($('soloLevel'), 'soloLevel', LEVELS, this.solo.level, v => this.saveSolo({ level: v }));
        seg($('soloSeconds'), 'soloSeconds', SECONDS, this.solo.seconds, v => this.saveSolo({ seconds: v }));
    }

    saveSolo(patch) {
        Object.assign(this.solo, patch);
        localStorage.setItem('tag.solo', JSON.stringify(this.solo));
    }

    // ---- online room settings (host)
    buildRoom() {
        const sel = $('roomMap');
        for (const id of [...MAP_ORDER, 'random']) {
            const o = document.createElement('option');
            o.value = id;
            o.textContent = MAPS[id] ? `${MAPS[id].name}: ${MAPS[id].tagline}` : 'Surprise me (new arena each round)';
            sel.appendChild(o);
        }
        sel.value = this.room.mapId;
        sel.addEventListener('change', () => this.saveRoom({ mapId: sel.value }));
        seg($('roomSize'), 'roomSize', [2, 3, 4, 5, 6].map(n => [n, String(n)]), this.room.maxPlayers, v => this.saveRoom({ maxPlayers: v }));
        seg($('roomLevel'), 'roomLevel', LEVELS, this.room.botLevel, v => this.saveRoom({ botLevel: v }));
        seg($('roomSeconds'), 'roomSeconds', SECONDS, this.room.roundSeconds, v => this.saveRoom({ roundSeconds: v }));
    }

    saveRoom(patch) {
        Object.assign(this.room, patch);
        localStorage.setItem('tag.room', JSON.stringify(this.room));
        this.h.onRoomSettings(this.roomSettings());
    }

    roomSettings() {
        return { ...this.room, fillBots: true };
    }

    renderLobby(room, meId, joinBase) {
        this.lobbyRoom = room;
        const isHost = room.hostId === meId;
        $('lobbyCode').textContent = room.code;
        const url = `${joinBase}/?join=${room.code}`;
        this.joinUrl = url;
        const img = $('qrImg');
        const src = `/api/qr.svg?u=${encodeURIComponent(url)}`;
        if (img.getAttribute('src') !== src) img.src = src;
        $('joinUrl').textContent = url.replace(/^https?:\/\//, '');
        $('lobbyCount').textContent = `${room.members.length}/${room.settings.maxPlayers}`;

        const list = $('lobbyPlayers');
        list.textContent = '';
        for (const m of room.members) {
            const li = document.createElement('li');
            li.innerHTML = `<i class="dot" style="--c:${C.PLAYER_COLORS[m.colorIndex % 6].hex}"></i><span></span><em></em>`;
            li.querySelector('span').textContent = m.name;
            li.querySelector('em').textContent = [m.id === room.hostId ? 'host' : '', m.id === meId ? 'you' : ''].filter(Boolean).join(', ');
            list.appendChild(li);
        }
        const bots = Math.max(0, room.settings.maxPlayers - room.members.length);
        if (bots) {
            const li = document.createElement('li');
            li.innerHTML = `<i class="dot" style="--c:#6d6878"></i><span></span>`;
            li.querySelector('span').textContent = `+ ${bots} bot${bots > 1 ? 's' : ''}`;
            list.appendChild(li);
        }

        $('hostSettings').hidden = !isHost;
        $('btnStart').hidden = !isHost;
        $('lobbyWait').hidden = isHost;
        if (isHost) {
            $('roomMap').value = room.settings.mapId;
            setSeg($('roomSize'), room.settings.maxPlayers);
            setSeg($('roomLevel'), room.settings.botLevel);
            setSeg($('roomSeconds'), room.settings.roundSeconds);
            for (const input of $('roomSize').querySelectorAll('input')) input.disabled = Number(input.value) < room.members.length;
            $('btnStart').textContent = room.round > 0 ? 'Start next round' : 'Start round';
        } else {
            const s = room.settings;
            const mapName = MAPS[s.mapId] ? MAPS[s.mapId].name : 'Surprise arena';
            $('lobbyWait').textContent = `Waiting for the host. ${mapName}, ${s.roundSeconds} s rounds.`;
        }
    }

    async share() {
        const url = this.joinUrl;
        if (!url) return;
        if (navigator.share && this.app.dataset.touch === 'true') {
            try {
                await navigator.share({ title: 'Join my TAG room', text: `Room ${this.lobbyRoom.code}`, url });
                return;
            } catch {
                // cancelled: fall through to copying
            }
        }
        try {
            await navigator.clipboard.writeText(url);
            this.toast('Invite link copied');
        } catch {
            this.toast(url, 5000);
        }
    }

    // ---- results
    renderResults({ results, meId, mapName, kind, isHost }) {
        const st = results.standings;
        const loser = st.find(s => s.id === results.loserId);
        const mine = st.find(s => s.id === meId);
        let title;
        if (!mine) title = `${st[0].name} wins`;
        else if (mine.id === results.loserId) title = 'Caught at the buzzer';
        else if (mine.place === 1) title = 'You win!';
        else title = `You came ${['', '1st', '2nd', '3rd', '4th', '5th', '6th'][mine.place]}`;
        $('resultsTitle').textContent = title;
        $('resultsMap').textContent = mapName;
        $('resultsSub').textContent = loser
            ? `${loser.id === meId ? 'You were' : `${loser.name} was`} IT when time ran out. Least time as IT wins.`
            : 'Least time as IT wins.';

        const list = $('standings');
        list.textContent = '';
        st.forEach((s, i) => {
            const li = document.createElement('li');
            li.style.setProperty('--i', i);
            if (s.id === results.loserId) li.classList.add('is-loser');
            if (s.id === meId) li.classList.add('is-me');
            li.innerHTML = `<span class="place">${s.place}</span><i class="dot" style="--c:${C.PLAYER_COLORS[s.colorIndex % 6].hex}"></i><span class="who"></span><span class="stat">IT <b>${s.itTime.toFixed(1)}s</b> · ${s.tags} tag${s.tags === 1 ? '' : 's'}</span>`;
            const who = li.querySelector('.who');
            who.textContent = s.name;
            if (s.isBot) {
                const small = document.createElement('small');
                small.textContent = 'bot';
                who.appendChild(small);
            }
            list.appendChild(li);
        });

        const again = $('btnAgain');
        const back = $('btnResultsMenu');
        if (kind === 'online') {
            again.disabled = !isHost;
            again.textContent = isHost ? 'Next round' : 'Waiting for the host…';
            back.textContent = 'Back to room';
        } else {
            again.disabled = false;
            again.textContent = 'Play again';
            back.textContent = 'Main menu';
        }
    }

    setPauseNote(text) {
        $('pauseNote').textContent = text;
    }
}
