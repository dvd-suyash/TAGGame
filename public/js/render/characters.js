// The runners: toon-shaded beans with eyes and feet, squash and stretch, a flame crown for
// IT, dizzy stars when stunned, a ground shadow, and a see-through silhouette behind walls.
import * as THREE from 'three';
import { PLAYER_COLORS, IT_COLOR, MOVE_SPEED } from '../../shared/constants.js';
import { texture, toonGradient } from './themes.js';

let G = null;
function geometries() {
    if (G) return G;
    G = {
        body: new THREE.CapsuleGeometry(0.42, 0.46, 6, 18),
        eye: new THREE.SphereGeometry(0.1, 12, 8),
        pupil: new THREE.SphereGeometry(0.052, 8, 6),
        foot: new THREE.CapsuleGeometry(0.095, 0.12, 3, 8).rotateX(Math.PI / 2),
        flame: new THREE.ConeGeometry(0.08, 0.32, 6),
        star: new THREE.OctahedronGeometry(0.08),
        blob: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)
    };
    return G;
}

const OUTLINE = new THREE.MeshBasicMaterial({ color: '#1c1626', side: THREE.BackSide });
const WHITE = new THREE.MeshBasicMaterial({ color: '#ffffff' });
const DARK = new THREE.MeshBasicMaterial({ color: '#1c1626' });
const FLAME_OUT = new THREE.MeshBasicMaterial({ color: '#ffb22e' });
const FLAME_IN = new THREE.MeshBasicMaterial({ color: '#ff4d29' });
const STAR = new THREE.MeshBasicMaterial({ color: '#ffe066' });
const IT = new THREE.Color(IT_COLOR);

const angleLerp = (a, b, k) => {
    let d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * k;
};

class CharacterView {
    constructor(scene, info, labels, isMe) {
        const g = geometries();
        this.id = info.id;
        this.scene = scene;
        this.isMe = isMe;
        this.base = new THREE.Color(PLAYER_COLORS[info.colorIndex % PLAYER_COLORS.length].hex);

        this.root = new THREE.Group();
        this.body = new THREE.Group();
        this.root.add(this.body);

        this.mat = new THREE.MeshToonMaterial({ color: this.base.clone(), gradientMap: toonGradient() });
        const bean = new THREE.Mesh(g.body, this.mat);
        bean.position.y = 0.65;
        const outline = new THREE.Mesh(g.body, OUTLINE);
        outline.position.y = 0.65;
        outline.scale.setScalar(1.07);
        this.body.add(bean, outline);

        this.eyes = new THREE.Group();
        // high on the front of the head so they read from the raised camera
        this.eyes.position.set(0, 1.05, 0.3);
        for (const side of [-1, 1]) {
            const white = new THREE.Mesh(g.eye, WHITE);
            white.position.set(side * 0.15, 0, 0);
            white.scale.set(1, 1.25, 0.7);
            const pupil = new THREE.Mesh(g.pupil, DARK);
            pupil.position.set(side * 0.15, -0.01, 0.07);
            this.eyes.add(white, pupil);
        }
        this.body.add(this.eyes);

        this.feet = [-1, 1].map(side => {
            const f = new THREE.Mesh(g.foot, DARK);
            f.position.set(side * 0.17, 0.07, 0.04);
            this.root.add(f);
            return f;
        });

        this.crown = new THREE.Group();
        this.crown.position.y = 1.36;
        this.flames = [];
        for (let i = 0; i < 5; i++) {
            const a = (i / 5) * Math.PI * 2;
            const f = new THREE.Mesh(g.flame, i % 2 ? FLAME_IN : FLAME_OUT);
            f.position.set(Math.cos(a) * 0.2, 0.12, Math.sin(a) * 0.2);
            this.crown.add(f);
            this.flames.push(f);
        }
        const tall = new THREE.Mesh(g.flame, FLAME_OUT);
        tall.scale.set(1.3, 1.7, 1.3);
        tall.position.y = 0.2;
        this.crown.add(tall);
        this.flames.push(tall);
        this.crown.visible = false;
        this.body.add(this.crown);

        this.stars = new THREE.Group();
        this.stars.position.y = 1.55;
        for (let i = 0; i < 3; i++) {
            const s = new THREE.Mesh(g.star, STAR);
            const a = (i / 3) * Math.PI * 2;
            s.position.set(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36);
            this.stars.add(s);
        }
        this.stars.visible = false;
        this.root.add(this.stars);

        // Drawn only where something is in front of the bean (GreaterDepth): an x-ray outline.
        this.silMat = new THREE.MeshBasicMaterial({
            color: this.base.clone(),
            transparent: true,
            opacity: isMe ? 0.6 : 0.42,
            depthWrite: false,
            depthFunc: THREE.GreaterDepth,
            fog: false
        });
        this.sil = new THREE.Mesh(g.body, this.silMat);
        this.sil.position.y = 0.65;
        this.sil.scale.setScalar(1.03);
        this.sil.renderOrder = 4;
        this.body.add(this.sil);

        const blobTex = texture('blob');
        this.shadow = new THREE.Mesh(g.blob, new THREE.MeshBasicMaterial({
            map: blobTex, color: '#000000', transparent: true, opacity: 0.4, depthWrite: false,
            polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
        }));
        this.shadow.renderOrder = 1;
        this.glow = new THREE.Mesh(g.blob, new THREE.MeshBasicMaterial({
            map: blobTex, color: IT_COLOR, transparent: true, opacity: 0, depthWrite: false,
            blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3
        }));
        this.glow.renderOrder = 2;
        scene.add(this.root, this.shadow, this.glow);

        this.label = document.createElement('div');
        this.label.className = 'nametag' + (isMe ? ' is-me' : '');
        this.label.textContent = isMe ? 'You' : info.name;
        this.label.style.setProperty('--c', PLAYER_COLORS[info.colorIndex % PLAYER_COLORS.length].hex);
        labels.appendChild(this.label);

        this.yaw = 0;
        this.phase = 0;
        this.sq = 1;
        this.sqv = 0;
        this.wasGrounded = true;
        this.prevVy = 0;
        this.blinkIn = 2 + Math.random() * 3;
        this.itMix = 0;
        this.first = true;
        this.screen = new THREE.Vector3();
    }

    update(p, dt, t, world, stage) {
        const speed = Math.hypot(p.vx, p.vz);
        if (this.first) {
            this.yaw = p.yaw;
            this.wasGrounded = p.grounded;
            this.first = false;
        }
        // jump and landing squash (works the same for remote players, from their state)
        if (this.wasGrounded && !p.grounded && p.vy > 4) this.sqv += 4.2;
        if (!this.wasGrounded && p.grounded) this.sqv -= Math.min(7, 1.6 + Math.max(0, -this.prevVy) * 0.32);
        this.wasGrounded = p.grounded;
        this.prevVy = p.vy;
        const acc = -190 * (this.sq - 1) - 14 * this.sqv;
        this.sqv += acc * dt;
        this.sq = Math.min(1.45, Math.max(0.6, this.sq + this.sqv * dt));

        this.yaw = angleLerp(this.yaw, p.yaw, 1 - Math.exp(-dt * 16));
        this.root.position.set(p.x, p.y + (p.inWater ? -0.12 : 0), p.z);
        this.root.rotation.y = this.yaw;

        const run = p.grounded && speed > 0.6 ? Math.min(1, speed / MOVE_SPEED) : 0;
        this.phase += dt * (5 + speed * 1.7);
        const sw = Math.sin(this.phase);
        const stretch = p.dashing ? 1.25 : 1;
        this.body.scale.set(1 / Math.sqrt(this.sq), this.sq, stretch / Math.sqrt(this.sq));
        this.body.position.y = Math.abs(sw) * 0.06 * run;
        this.body.rotation.x = Math.min(1.3, speed / MOVE_SPEED) * 0.15 + (p.dashing ? 0.3 : 0);
        this.feet[0].position.z = 0.04 + sw * 0.17 * run;
        this.feet[1].position.z = 0.04 - sw * 0.17 * run;
        this.feet[0].position.y = 0.07 + Math.max(0, sw) * 0.09 * run + (p.grounded ? 0 : 0.05);
        this.feet[1].position.y = 0.07 + Math.max(0, -sw) * 0.09 * run + (p.grounded ? 0 : 0.05);

        // blink
        this.blinkIn -= dt;
        let eyeY = 1;
        if (this.blinkIn < 0) {
            eyeY = 0.12;
            if (this.blinkIn < -0.11) this.blinkIn = 2.5 + Math.random() * 3.5;
        }
        if (p.stunned) eyeY = 0.35;
        this.eyes.scale.y = eyeY;

        // IT look: body turns IT orange, glows, wears the flame crown
        this.itMix += ((p.isIt ? 1 : 0) - this.itMix) * (1 - Math.exp(-dt * 10));
        this.mat.color.copy(this.base).lerp(IT, this.itMix);
        this.mat.emissive.copy(IT).multiplyScalar(this.itMix * (0.22 + 0.1 * Math.sin(t * 9)));
        this.silMat.color.copy(this.base).lerp(IT, this.itMix);
        this.crown.visible = this.itMix > 0.5;
        if (this.crown.visible) {
            this.flames.forEach((f, i) => {
                const k = 0.8 + 0.35 * Math.abs(Math.sin(t * 11 + i * 1.7));
                f.scale.y = (i === 5 ? 1.7 : 1) * k;
            });
            this.crown.rotation.y = t * 1.5;
        }
        this.stars.visible = p.stunned;
        if (p.stunned) this.stars.rotation.y = t * 7;

        // ground shadow and IT glow sit on whatever is below
        const gy = world.groundBelow(p.x, p.z, p.y + 0.05);
        if (Number.isFinite(gy)) {
            const h = Math.max(0, p.y - gy);
            const s = Math.max(0.45, 1.15 - h * 0.12);
            this.shadow.visible = true;
            this.shadow.position.set(p.x, gy + 0.03, p.z);
            this.shadow.scale.set(s, 1, s);
            this.shadow.material.opacity = Math.max(0.12, 0.42 - h * 0.06);
            this.glow.visible = this.itMix > 0.05;
            this.glow.position.set(p.x, gy + 0.035, p.z);
            const gs = 2.6 + Math.sin(t * 6) * 0.25;
            this.glow.scale.set(gs, 1, gs);
            this.glow.material.opacity = 0.55 * this.itMix;
        } else {
            this.shadow.visible = false;
            this.glow.visible = false;
        }

        // name tag
        const sp = stage.project(this.screen.set(p.x, p.y + 1.85, p.z), this.screen);
        if (sp) {
            this.label.style.transform = `translate3d(${sp.x.toFixed(1)}px, ${sp.y.toFixed(1)}px, 0) translate(-50%, -100%)`;
            this.label.style.visibility = 'visible';
        } else {
            this.label.style.visibility = 'hidden';
        }
        this.label.classList.toggle('is-it', p.isIt);
    }

    dispose() {
        this.scene.remove(this.root, this.shadow, this.glow);
        this.mat.dispose();
        this.silMat.dispose();
        this.shadow.material.dispose();
        this.glow.material.dispose();
        this.label.remove();
    }
}

export class Characters {
    constructor(stage, labelsEl) {
        this.stage = stage;
        this.labels = labelsEl;
        this.views = new Map();
    }

    // Keep one view per player id.
    sync(players, meId) {
        const ids = new Set(players.map(p => p.id));
        for (const [id, v] of this.views) {
            if (!ids.has(id)) {
                v.dispose();
                this.views.delete(id);
            }
        }
        for (const p of players) {
            if (!this.views.has(p.id)) this.views.set(p.id, new CharacterView(this.stage.scene, p, this.labels, p.id === meId));
        }
    }

    update(players, dt, t, world) {
        for (const p of players) {
            const v = this.views.get(p.id);
            if (v) v.update(p, dt, t, world, this.stage);
        }
    }

    clear() {
        for (const v of this.views.values()) v.dispose();
        this.views.clear();
    }
}
