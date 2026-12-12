// In-round overlay: timer, roster, role banner, countdown, tag feed, off-screen arrows,
// danger vignette and the dash cooldown.
import * as C from '../../shared/constants.js';

const $ = id => document.getElementById(id);
const ARROW_SVG = '<svg viewBox="0 0 46 46" aria-hidden="true"><path d="M8 9 L40 23 L8 37 L15 23 Z"/></svg>';

const fmt = s => {
    const t = Math.max(0, Math.ceil(s));
    return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

export class Hud {
    constructor() {
        this.timer = $('timer');
        this.timerText = $('timerText');
        this.roster = $('roster');
        this.role = $('role');
        this.countdown = $('countdown');
        this.feed = $('feed');
        this.dashMeter = $('dashMeter');
        this.dashFill = $('dashFill');
        this.dashBtn = $('btnDash');
        this.dashRing = $('dashRing');
        this.vignette = $('vignette');
        this.arrowsEl = $('arrows');
        this.spectate = $('spectate');
        this.ping = $('ping');
        this.lastPing = '';
        this.arrows = [];
        this.rosterKey = '';
        this.roleKey = '';
        this.lastCount = '';
        this.lastTimer = '';
    }

    reset(session) {
        this.rosterKey = '';
        this.roleKey = '';
        this.lastCount = '';
        this.lastTimer = '';
        this.feed.textContent = '';
        this.role.textContent = '';
        this.countdown.textContent = '';
        this.spectate.hidden = !(session.kind === 'online' && !session.meId);
        this.timer.classList.remove('is-low');
    }

    // Big 3-2-1-GO, re-triggering the pop animation for each number.
    showCount(text) {
        if (text === this.lastCount) return;
        this.lastCount = text;
        this.countdown.textContent = '';
        if (!text) return;
        const span = document.createElement('span');
        span.textContent = text;
        if (text === 'GO!') span.className = 'go';
        this.countdown.appendChild(span);
        if (text === 'GO!') setTimeout(() => { if (this.lastCount === 'GO!') this.showCount(''); }, 750);
    }

    addFeed(html) {
        const li = document.createElement('li');
        li.innerHTML = html;
        this.feed.prepend(li);
        while (this.feed.children.length > 3) this.feed.lastChild.remove();
        setTimeout(() => li.classList.add('out'), 2600);
        setTimeout(() => li.remove(), 3000);
    }

    update(session, stage, camera) {
        const players = session.players;
        const me = session.me();
        const it = players.find(p => p.isIt) || null;

        // timer
        const shown = fmt(session.phase === 'countdown' ? session.roundSeconds : session.timeLeft);
        if (shown !== this.lastTimer) {
            this.lastTimer = shown;
            this.timerText.textContent = shown;
            this.timer.classList.toggle('is-low', session.phase === 'live' && session.timeLeft <= 10);
        }

        // ping: online only; green under 100 ms, amber under 200, red above
        const rtt = session.kind === 'online' ? Math.round(session.net.rtt) : 0;
        const pingText = !rtt ? '' : session.net.connected ? `${rtt} ms` : 'offline';
        if (pingText !== this.lastPing) {
            this.lastPing = pingText;
            this.ping.hidden = !pingText;
            this.ping.textContent = pingText;
            this.ping.classList.toggle('is-meh', rtt >= 100 && rtt < 200);
            this.ping.classList.toggle('is-bad', rtt >= 200 || !session.net.connected);
        }

        // roster (rebuilt only when names/bots change; IT time updates in place)
        const key = players.map(p => `${p.id}:${p.name}:${p.isBot}`).join('|');
        if (key !== this.rosterKey) {
            this.rosterKey = key;
            this.roster.textContent = '';
            for (const p of players) {
                const li = document.createElement('li');
                li.dataset.id = p.id;
                li.innerHTML = `<i class="dot" style="--c:${C.PLAYER_COLORS[p.colorIndex % 6].hex}"></i><span class="nm"></span><span class="t"></span>`;
                li.querySelector('.nm').textContent = p.id === session.meId ? 'You' : p.name;
                if (p.id === session.meId) li.classList.add('is-me');
                this.roster.appendChild(li);
            }
        }
        for (const li of this.roster.children) {
            const p = players.find(q => q.id === li.dataset.id);
            if (!p) continue;
            li.classList.toggle('is-it', p.isIt);
            const t = `${Math.floor(p.itTime)}s`;
            const tEl = li.lastChild;
            if (tEl.textContent !== t) tEl.textContent = t;
        }

        // role banner
        let roleText = '';
        let roleClass = '';
        if ((session.phase === 'live' || session.phase === 'countdown') && it) {
            const waiting = session.phase === 'countdown' || (me && me.stunned);
            if (me && me.isIt) { roleText = waiting ? 'You are IT. Get ready…' : 'You are IT! Tag someone'; roleClass = 'is-it'; }
            else if (me) { roleText = `Run! ${it.name} is IT`; roleClass = 'is-run'; }
            else { roleText = `${it.name} is IT`; }
        }
        const rk = `${roleClass}:${it ? it.id : ''}:${roleText}`;
        if (rk !== this.roleKey) {
            const changedRole = this.roleKey.split(':')[0] !== roleClass || this.roleKey.split(':')[1] !== (it ? it.id : '');
            this.roleKey = rk;
            this.role.textContent = roleText;
            this.role.className = `role ${roleClass}`;
            if (changedRole && roleText) {
                void this.role.offsetWidth;
                this.role.classList.add('stamp');
            }
        }

        // countdown
        if (session.phase === 'countdown') this.showCount(String(Math.max(1, Math.ceil(session.countdown))));
        else if (session.phase === 'live' && session.liveTime < 0.7) this.showCount('GO!');
        else if (this.lastCount && this.lastCount !== 'GO!') this.showCount('');

        // danger vignette for a runner with IT close by
        let danger = 0;
        if (me && it && !me.isIt && session.phase === 'live') {
            const d = Math.hypot(it.x - me.x, it.z - me.z);
            danger = Math.max(0, Math.min(1, (7 - d) / 5));
        }
        this.vignette.style.opacity = danger.toFixed(2);

        // dash cooldown
        if (me) {
            const k = 1 - Math.min(1, me.dashCooldown / C.DASH_COOLDOWN);
            this.dashFill.style.transform = `scaleX(${k.toFixed(3)})`;
            this.dashMeter.classList.toggle('is-ready', k >= 1);
            this.dashRing.style.strokeDashoffset = String(Math.round((1 - k) * 100));
            this.dashBtn.classList.toggle('is-cooling', k < 1);
        }
        this.dashMeter.hidden = !me;

        this.updateArrows(session, me, it, stage, camera);
    }

    // Arrows at the screen edge toward IT (when running) or the nearest runners (when IT).
    updateArrows(session, me, it, stage, camera) {
        const targets = [];
        if (session.phase === 'live') {
            if (me && !me.isIt && it) targets.push(it);
            else if (me && me.isIt) {
                const runners = session.players.filter(p => !p.isIt)
                    .sort((a, b) => Math.hypot(a.x - me.x, a.z - me.z) - Math.hypot(b.x - me.x, b.z - me.z));
                targets.push(...runners.slice(0, 2));
            } else if (!me && it) targets.push(it);
        }
        while (this.arrows.length < targets.length) {
            const el = document.createElement('div');
            el.className = 'arrow';
            el.innerHTML = `${ARROW_SVG}<b></b>`;
            this.arrowsEl.appendChild(el);
            this.arrows.push(el);
        }
        const W = stage.width;
        const H = stage.height;
        const top = 96;
        const margin = 34;
        this.arrows.forEach((el, i) => {
            const p = targets[i];
            if (!p) { el.style.display = 'none'; return; }
            const sp = camera.toScreen(p.x, p.y + 0.8, p.z);
            const inside = sp && sp.x > margin && sp.x < W - margin && sp.y > top && sp.y < H - margin;
            if (inside) { el.style.display = 'none'; return; }
            const cx = W / 2;
            const cy = H / 2;
            let dx = sp ? sp.x - cx : p.x - (me ? me.x : 0);
            let dy = sp ? sp.y - cy : p.z - (me ? me.z : 0);
            const len = Math.hypot(dx, dy) || 1;
            dx /= len;
            dy /= len;
            const sx = dx > 0 ? (W - margin - cx) / dx : dx < 0 ? (margin - cx) / dx : Infinity;
            const sy = dy > 0 ? (H - margin - cy) / dy : dy < 0 ? (top - cy) / dy : Infinity;
            const s = Math.min(sx, sy);
            const x = cx + dx * s;
            const y = cy + dy * s;
            el.style.display = 'grid';
            el.style.setProperty('--c', p.isIt ? 'var(--accent)' : C.PLAYER_COLORS[p.colorIndex % 6].hex);
            el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
            el.firstChild.style.transform = `rotate(${Math.atan2(dy, dx).toFixed(3)}rad)`;
            const dist = me ? Math.round(Math.hypot(p.x - me.x, p.z - me.z)) : '';
            el.lastChild.textContent = me ? `${dist}m` : '';
        });
    }
}
