// Keyboard, touch and gamepad, merged into one move vector plus jump and dash.
// The camera always faces north, so screen-up is world -z for every device.

const MOVE_KEYS = {
    KeyW: [0, -1], ArrowUp: [0, -1],
    KeyS: [0, 1], ArrowDown: [0, 1],
    KeyA: [-1, 0], ArrowLeft: [-1, 0],
    KeyD: [1, 0], ArrowRight: [1, 0]
};
const JUMP_KEYS = new Set(['Space', 'KeyK', 'KeyZ']);
const DASH_KEYS = new Set(['ShiftLeft', 'ShiftRight', 'KeyJ', 'KeyX']);

const STICK_RADIUS = 58;
const DEAD = 0.14;
const FULL = 0.7;

export class Input {
    constructor() {
        this.keys = new Set();
        this.jumpEdge = false;
        this.dashEdge = false;
        this.enabled = true;
        this.usedTouch = false;
        this.stick = { id: -1, ox: 0, oy: 0, mx: 0, mz: 0 };
        this.touchJump = false;
        this.padJump = false;
        this.padDash = false;
        this.out = { mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false };
        this.listeners = [];

        const typing = e => e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA' || e.target.isContentEditable);
        this.on(window, 'keydown', e => {
            if (typing(e) || !this.enabled) return;
            if (MOVE_KEYS[e.code] || JUMP_KEYS.has(e.code) || DASH_KEYS.has(e.code)) e.preventDefault();
            if (e.repeat) return;
            this.keys.add(e.code);
            if (JUMP_KEYS.has(e.code)) this.jumpEdge = true;
            if (DASH_KEYS.has(e.code)) this.dashEdge = true;
        });
        this.on(window, 'keyup', e => this.keys.delete(e.code));
        this.on(window, 'blur', () => this.releaseAll());
        this.on(document, 'visibilitychange', () => { if (document.hidden) this.releaseAll(); });
    }

    on(target, type, fn, opts) {
        target.addEventListener(type, fn, opts);
        this.listeners.push(() => target.removeEventListener(type, fn, opts));
    }

    releaseAll() {
        this.keys.clear();
        this.stick.id = -1;
        this.stick.mx = 0;
        this.stick.mz = 0;
        this.touchJump = false;
        if (this.knob) this.hideStick();
    }

    // zone: element where a thumb anywhere starts the floating stick.
    attachTouch({ zone, stickEl, knobEl, jumpBtn, dashBtn, onFirstTouch }) {
        this.knob = knobEl;
        this.stickEl = stickEl;
        const s = this.stick;
        const markTouch = () => {
            if (!this.usedTouch) {
                this.usedTouch = true;
                if (onFirstTouch) onFirstTouch();
            }
        };
        this.on(zone, 'pointerdown', e => {
            if (e.pointerType === 'mouse' || s.id !== -1 || !this.enabled) return;
            markTouch();
            s.id = e.pointerId;
            s.ox = e.clientX;
            s.oy = e.clientY;
            zone.setPointerCapture?.(e.pointerId);
            stickEl.style.transform = `translate3d(${s.ox}px, ${s.oy}px, 0)`;
            stickEl.classList.add('is-on');
            knobEl.style.transform = 'translate3d(0,0,0)';
            e.preventDefault();
        });
        this.on(zone, 'pointermove', e => {
            if (e.pointerId !== s.id) return;
            let dx = e.clientX - s.ox;
            let dy = e.clientY - s.oy;
            const len = Math.hypot(dx, dy);
            // drag past the rim and the base follows the thumb
            if (len > STICK_RADIUS * 1.25) {
                const pull = len - STICK_RADIUS * 1.25;
                s.ox += (dx / len) * pull;
                s.oy += (dy / len) * pull;
                dx = e.clientX - s.ox;
                dy = e.clientY - s.oy;
                stickEl.style.transform = `translate3d(${s.ox}px, ${s.oy}px, 0)`;
            }
            const m = Math.min(1, Math.hypot(dx, dy) / STICK_RADIUS);
            const k = m < DEAD ? 0 : Math.min(1, (m - DEAD) / (FULL - DEAD));
            const ang = Math.atan2(dy, dx);
            s.mx = Math.cos(ang) * k;
            s.mz = Math.sin(ang) * k;
            const kx = Math.cos(ang) * Math.min(1, m) * STICK_RADIUS;
            const ky = Math.sin(ang) * Math.min(1, m) * STICK_RADIUS;
            knobEl.style.transform = `translate3d(${kx}px, ${ky}px, 0)`;
        });
        const end = e => {
            if (e.pointerId !== s.id) return;
            s.id = -1;
            s.mx = 0;
            s.mz = 0;
            this.hideStick();
        };
        this.on(zone, 'pointerup', end);
        this.on(zone, 'pointercancel', end);

        const press = (btn, down, up) => {
            this.on(btn, 'pointerdown', e => {
                if (!this.enabled) return;
                markTouch();
                btn.setPointerCapture?.(e.pointerId);
                btn.classList.add('is-down');
                down();
                e.preventDefault();
            });
            const release = () => {
                btn.classList.remove('is-down');
                up();
            };
            this.on(btn, 'pointerup', release);
            this.on(btn, 'pointercancel', release);
            this.on(btn, 'lostpointercapture', release);
        };
        press(jumpBtn, () => { this.touchJump = true; this.jumpEdge = true; }, () => { this.touchJump = false; });
        press(dashBtn, () => { this.dashEdge = true; }, () => {});
    }

    hideStick() {
        if (this.stickEl) this.stickEl.classList.remove('is-on');
    }

    pollGamepad() {
        const pads = navigator.getGamepads ? navigator.getGamepads() : [];
        for (const gp of pads) {
            if (!gp || !gp.connected) continue;
            let x = gp.axes[0] || 0;
            let y = gp.axes[1] || 0;
            if (gp.buttons[14]?.pressed) x = -1;
            if (gp.buttons[15]?.pressed) x = 1;
            if (gp.buttons[12]?.pressed) y = -1;
            if (gp.buttons[13]?.pressed) y = 1;
            const m = Math.hypot(x, y);
            const k = m < 0.2 ? 0 : Math.min(1, (m - 0.2) / 0.6);
            const jump = !!gp.buttons[0]?.pressed;
            const dash = [1, 2, 5, 7].some(i => gp.buttons[i]?.pressed);
            if (jump && !this.padJump) this.jumpEdge = true;
            if (dash && !this.padDash) this.dashEdge = true;
            this.padJump = jump;
            this.padDash = dash;
            if (k > 0) return [(x / m) * k, (y / m) * k];
            return [0, 0];
        }
        return [0, 0];
    }

    // Continuous state; call once per frame.
    sample() {
        let mx = 0;
        let mz = 0;
        for (const code of this.keys) {
            const v = MOVE_KEYS[code];
            if (v) { mx += v[0]; mz += v[1]; }
        }
        const kl = Math.hypot(mx, mz);
        if (kl > 1) { mx /= kl; mz /= kl; }
        const [gx, gz] = this.pollGamepad();
        mx += this.stick.mx + gx;
        mz += this.stick.mz + gz;
        const l = Math.hypot(mx, mz);
        if (l > 1) { mx /= l; mz /= l; }
        const o = this.out;
        o.mx = this.enabled ? mx : 0;
        o.mz = this.enabled ? mz : 0;
        o.jump = this.enabled && ([...JUMP_KEYS].some(k => this.keys.has(k)) || this.touchJump || this.padJump);
        return o;
    }

    // For one simulation tick: includes the jump/dash presses since the last tick.
    tick() {
        const o = this.out;
        o.jumpPressed = this.enabled && this.jumpEdge;
        o.dashPressed = this.enabled && this.dashEdge;
        this.jumpEdge = false;
        this.dashEdge = false;
        return o;
    }

    clearPresses() {
        this.jumpEdge = false;
        this.dashEdge = false;
    }

    vibrate(ms) {
        if (this.usedTouch && navigator.vibrate) navigator.vibrate(ms);
    }
}
