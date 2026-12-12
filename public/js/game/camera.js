// Follow camera with a fixed heading (it always looks north), so "up" on the stick or W
// is always up the screen. It frames more width on wide screens, leans ahead of the
// runner and keeps jumps from bobbing the view.
import * as THREE from 'three';

const PITCH = 0.95; // radians below the horizon (~54 degrees)

export class FollowCamera {
    constructor(stage) {
        this.stage = stage;
        this.target = new THREE.Vector3();
        this.ground = 0;
        this.shakeAmount = 0;
        this.zoom = 1;
        this.dist = 16;
        this.ready = false;
        this.tmp = new THREE.Vector3();
        this.screenPos = new THREE.Vector3();
    }

    distanceFor(aspect, wide = 1) {
        const cam = this.stage.camera;
        const tanV = Math.tan(THREE.MathUtils.degToRad(cam.fov) / 2);
        const width = Math.min(23, Math.max(11, aspect * 13)) * wide;
        return Math.min(46, Math.max(14, (width / 2) / (tanV * aspect)));
    }

    // Arena bounds (map.bounds) the view should stay inside, or null for none.
    setBounds(bounds) {
        this.bounds = bounds;
    }

    // Where to aim for a focus at (x, z): keep the visible ground inside the arena (plus a
    // little edge) instead of showing the void past the walls, but never so far that the
    // focus slides under the HUD (top) or the thumbs (bottom). Safe margins are CSS px.
    confine(x, z) {
        const b = this.bounds;
        if (!b) return [x, z];
        const tanHalf = Math.tan(THREE.MathUtils.degToRad(this.stage.camera.fov) / 2);
        const h = Math.sin(PITCH) * this.dist;
        const back = Math.cos(PITCH) * this.dist;
        // a screen row (ny: -1 bottom .. 1 top): its ray's angle below the horizon, and how far
        // from the aim point that ray meets the ground
        const ray = ny => PITCH - Math.atan(ny * tanHalf);
        const reach = ny => h / Math.tan(ray(ny)) - back;
        const H = this.stage.height;
        const north = reach(1);
        const south = -reach(-1);
        const side = tanHalf * this.stage.aspect * this.dist;
        const pad = 2.5;
        const fit = (v, lo, hi) => (lo > hi ? (lo + hi) / 2 : Math.min(hi, Math.max(lo, v)));
        let tx = fit(x, b.minX - pad + side, b.maxX + pad - side);
        let tz = fit(z, b.minZ - pad + north, b.maxZ + pad - south);
        // the name tag (drawn above a point 1.85 m over the feet) must stay below the timer
        // and role banner
        const top = Math.max(0.1, 1 - 2 * 104 / H);
        const safeNorth = Math.max(0, reach(top) - 2.5 / Math.tan(ray(top)));
        const safeSouth = -reach(-Math.max(0.1, 1 - 2 * 100 / H));
        const safeSide = side * Math.max(0.1, 1 - 2 * 80 / this.stage.width);
        tx = Math.min(x + safeSide, Math.max(x - safeSide, tx));
        tz = Math.min(z + safeNorth, Math.max(z - safeSouth, tz));
        return [tx, tz];
    }

    snap(x, y, z) {
        this.dist = this.distanceFor(this.stage.aspect) * this.zoom;
        const [cx, cz] = this.confine(x, z);
        this.target.set(cx, y, cz);
        this.ground = y;
        this.ready = true;
        this.apply(0);
    }

    shake(amount) {
        this.shakeAmount = Math.min(0.6, this.shakeAmount + amount);
    }

    // focus: { x, y, z, vx, vz, grounded }
    update(dt, focus, wide = 1) {
        if (!focus) return;
        if (!this.ready) this.snap(focus.x, focus.y, focus.z);
        const lead = 0.3;
        const [tx, tz] = this.confine(focus.x + (focus.vx || 0) * lead, focus.z + (focus.vz || 0) * lead);
        const k = 1 - Math.exp(-dt * 5.5);
        this.target.x += (tx - this.target.x) * k;
        this.target.z += (tz - this.target.z) * k;
        // follow height quickly when standing, slowly mid-air (no bob on every hop)
        if (focus.grounded || Math.abs(focus.y - this.ground) > 2) this.ground += (focus.y - this.ground) * (1 - Math.exp(-dt * 4));
        this.target.y = this.ground;
        const want = this.distanceFor(this.stage.aspect, wide) * this.zoom;
        this.dist += (want - this.dist) * (1 - Math.exp(-dt * 2.5));
        this.apply(dt);
    }

    apply(dt) {
        const cam = this.stage.camera;
        const up = Math.sin(PITCH) * this.dist;
        const back = Math.cos(PITCH) * this.dist;
        cam.position.set(this.target.x, this.target.y + 0.8 + up, this.target.z + back);
        if (this.shakeAmount > 0.001) {
            const s = this.shakeAmount;
            cam.position.x += (Math.random() - 0.5) * s;
            cam.position.y += (Math.random() - 0.5) * s;
            this.shakeAmount *= Math.exp(-dt * 9);
        }
        cam.lookAt(this.target.x, this.target.y + 0.8, this.target.z);
        // themes tune fog for a camera ~18 m away; slide it back as the camera pulls out
        const fog = this.stage.scene.fog;
        if (fog && this.stage.fogBase) {
            const extra = Math.max(0, this.dist - 18);
            fog.near = this.stage.fogBase[0] + extra;
            fog.far = this.stage.fogBase[1] + extra;
        }
    }

    // Where on screen (CSS px) a world point lands, for off-screen arrows. Reuses one vector.
    toScreen(x, y, z) {
        return this.stage.project(this.tmp.set(x, y, z), this.screenPos);
    }
}
