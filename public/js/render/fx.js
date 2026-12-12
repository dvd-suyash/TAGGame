// Particles and rings: dust when landing, a burst on a tag, splashes, pad boings.
// One instanced mesh for all particles; they shrink away instead of fading (no sorting).
import * as THREE from 'three';

const MAX = 360;

export class Effects {
    constructor(scene) {
        this.scene = scene;
        this.mesh = new THREE.InstancedMesh(
            new THREE.IcosahedronGeometry(1, 0),
            new THREE.MeshBasicMaterial({ color: '#ffffff' }),
            MAX
        );
        this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.mesh.setColorAt(0, new THREE.Color('#ffffff'));
        this.mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
        this.mesh.count = 0;
        this.mesh.frustumCulled = false;
        scene.add(this.mesh);
        this.parts = [];
        this.matrix = new THREE.Matrix4();
        this.color = new THREE.Color();

        this.rings = [];
        const ringGeo = new THREE.RingGeometry(0.8, 1, 40).rotateX(-Math.PI / 2);
        for (let i = 0; i < 10; i++) {
            const m = new THREE.Mesh(ringGeo, new THREE.MeshBasicMaterial({
                color: '#ffffff', transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide
            }));
            m.visible = false;
            m.renderOrder = 3;
            scene.add(m);
            this.rings.push({ mesh: m, life: 0, max: 1, size: 1 });
        }
    }

    spawn(x, y, z, vx, vy, vz, size, life, color, gravity = 9, drag = 2) {
        if (this.parts.length >= MAX) this.parts.shift();
        this.parts.push({ x, y, z, vx, vy, vz, size, life, max: life, color: new THREE.Color(color), gravity, drag });
    }

    burst(x, y, z, color, count = 18, speed = 5, size = 0.12, life = 0.7) {
        for (let i = 0; i < count; i++) {
            const a = Math.random() * Math.PI * 2;
            const up = Math.random() * 0.9 + 0.2;
            const s = speed * (0.4 + Math.random() * 0.6);
            this.spawn(x, y, z, Math.cos(a) * s, up * s, Math.sin(a) * s, size * (0.6 + Math.random() * 0.8), life * (0.6 + Math.random() * 0.5), color, 12, 1.5);
        }
    }

    dust(x, y, z, amount = 1, color = '#e9e2d6') {
        const n = Math.round(6 + amount * 6);
        for (let i = 0; i < n; i++) {
            const a = (i / n) * Math.PI * 2 + Math.random() * 0.4;
            const s = 1.4 + Math.random() * 1.6 * amount;
            this.spawn(x + Math.cos(a) * 0.3, y + 0.08, z + Math.sin(a) * 0.3, Math.cos(a) * s, 0.4 + Math.random() * 0.8, Math.sin(a) * s, 0.09 + Math.random() * 0.07, 0.45, color, 1, 5);
        }
    }

    trail(x, y, z, color) {
        this.spawn(x + (Math.random() - 0.5) * 0.3, y + 0.3 + Math.random() * 0.8, z + (Math.random() - 0.5) * 0.3, 0, 0.3, 0, 0.13, 0.3, color, 0, 0);
    }

    splash(x, y, z) {
        for (let i = 0; i < 14; i++) {
            const a = Math.random() * Math.PI * 2;
            const s = 1 + Math.random() * 2;
            this.spawn(x, y + 0.2, z, Math.cos(a) * s, 3 + Math.random() * 3, Math.sin(a) * s, 0.08 + Math.random() * 0.05, 0.6, '#bfeff5', 14, 0.5);
        }
        this.ring(x, y + 0.3, z, '#dff8fb', 1.6, 0.5);
    }

    ring(x, y, z, color, size = 2.5, life = 0.5) {
        const r = this.rings.find(q => q.life <= 0) || this.rings[0];
        r.mesh.position.set(x, y, z);
        r.mesh.material.color.set(color);
        r.mesh.visible = true;
        r.life = life;
        r.max = life;
        r.size = size;
    }

    update(dt) {
        let n = 0;
        for (let i = this.parts.length - 1; i >= 0; i--) {
            const p = this.parts[i];
            p.life -= dt;
            if (p.life <= 0) {
                this.parts.splice(i, 1);
                continue;
            }
            const k = Math.exp(-p.drag * dt);
            p.vx *= k;
            p.vz *= k;
            p.vy = p.vy * k - p.gravity * dt;
            p.x += p.vx * dt;
            p.y += p.vy * dt;
            p.z += p.vz * dt;
            const s = p.size * Math.min(1, (p.life / p.max) * 2.2);
            this.matrix.makeScale(s, s, s).setPosition(p.x, p.y, p.z);
            this.mesh.setMatrixAt(n, this.matrix);
            this.mesh.setColorAt(n, p.color);
            n++;
        }
        this.mesh.count = n;
        if (n) {
            this.mesh.instanceMatrix.needsUpdate = true;
            this.mesh.instanceColor.needsUpdate = true;
        }
        for (const r of this.rings) {
            if (r.life <= 0) continue;
            r.life -= dt;
            const t = 1 - Math.max(0, r.life) / r.max;
            const s = 0.3 + r.size * (1 - (1 - t) * (1 - t));
            r.mesh.scale.set(s, 1, s);
            r.mesh.material.opacity = 0.85 * (1 - t);
            if (r.life <= 0) r.mesh.visible = false;
        }
    }

    clear() {
        this.parts.length = 0;
        this.mesh.count = 0;
        for (const r of this.rings) {
            r.life = 0;
            r.mesh.visible = false;
        }
    }
}
