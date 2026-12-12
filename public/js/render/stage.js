// Renderer, scene, camera and lights, plus automatic resolution scaling so phones hold their frame rate.
import * as THREE from 'three';
import { skyTexture, setMaxAnisotropy } from './themes.js';

export const LOW_POWER = matchMedia('(pointer: coarse)').matches || (navigator.hardwareConcurrency || 8) <= 4;

export class Stage {
    constructor(canvas) {
        this.canvas = canvas;
        this.renderer = new THREE.WebGLRenderer({
            canvas,
            antialias: !LOW_POWER,
            powerPreference: 'high-performance',
            stencil: false
        });
        this.maxRatio = Math.min(window.devicePixelRatio || 1, LOW_POWER ? 1.75 : 2);
        this.minRatio = LOW_POWER ? 0.8 : 1;
        this.ratio = this.maxRatio;
        this.renderer.setPixelRatio(this.ratio);
        this.renderer.toneMapping = THREE.NeutralToneMapping;
        this.renderer.toneMappingExposure = 1.0;
        this.renderer.shadowMap.enabled = true;
        this.renderer.shadowMap.type = THREE.PCFShadowMap;
        this.renderer.shadowMap.autoUpdate = false;
        setMaxAnisotropy(this.renderer.capabilities.getMaxAnisotropy());

        this.scene = new THREE.Scene();
        // narrow lens from further back: less edge distortion, more of a diorama look
        this.camera = new THREE.PerspectiveCamera(30, 1, 0.5, 320);

        this.hemi = new THREE.HemisphereLight('#ffffff', '#444444', 2);
        this.sun = new THREE.DirectionalLight('#ffffff', 2.5);
        this.sun.castShadow = true;
        const size = LOW_POWER ? 1024 : 2048;
        this.sun.shadow.mapSize.set(size, size);
        this.sun.shadow.bias = -0.0006;
        this.sun.shadow.normalBias = 0.04;
        this.sun.shadow.radius = LOW_POWER ? 1 : 2.5;
        this.scene.add(this.hemi, this.sun, this.sun.target);

        this.width = 1;
        this.height = 1;
        this.frameTimes = [];
        this.lastFrame = 0;
        this.settled = 0;
        this.resize();
        new ResizeObserver(() => this.resize()).observe(canvas.parentElement || document.body);
        window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 250));
    }

    resize() {
        const el = this.canvas.parentElement || document.body;
        const w = Math.max(1, el.clientWidth);
        const h = Math.max(1, el.clientHeight);
        if (w === this.width && h === this.height) return;
        this.width = w;
        this.height = h;
        this.renderer.setSize(w, h, false);
        this.camera.aspect = w / h;
        this.camera.updateProjectionMatrix();
    }

    get aspect() {
        return this.width / this.height;
    }

    applyTheme(theme, bounds) {
        if (this.scene.background && this.scene.background.dispose) this.scene.background.dispose();
        this.scene.background = skyTexture(theme);
        this.scene.fog = new THREE.Fog(theme.fog[0], theme.fog[1], theme.fog[2]);
        this.fogBase = [theme.fog[1], theme.fog[2]];
        this.hemi.color.set(theme.hemi[0]);
        this.hemi.groundColor.set(theme.hemi[1]);
        this.hemi.intensity = theme.hemi[2];
        this.sun.color.set(theme.sun[0]);
        this.sun.intensity = theme.sun[1];
        const [sx, sy, sz] = theme.sun[2];
        const cx = (bounds.minX + bounds.maxX) / 2;
        const cz = (bounds.minZ + bounds.maxZ) / 2;
        this.sun.position.set(cx + sx, sy, cz + sz);
        this.sun.target.position.set(cx, 0, cz);
        this.sun.target.updateMatrixWorld();
        const half = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + 6;
        const cam = this.sun.shadow.camera;
        cam.left = -half;
        cam.right = half;
        cam.top = half;
        cam.bottom = -half;
        cam.near = 1;
        cam.far = 140;
        cam.updateProjectionMatrix();
    }

    // Static geometry casts shadows once; call after the arena is built.
    bakeShadows() {
        this.renderer.shadowMap.needsUpdate = true;
    }

    render(now) {
        this.adapt(now);
        this.renderer.render(this.scene, this.camera);
    }

    // Lower the render resolution when frames run long, raise it again after a calm stretch.
    adapt(now) {
        if (this.lastFrame) {
            const dt = now - this.lastFrame;
            if (dt < 250) this.frameTimes.push(dt);
        }
        this.lastFrame = now;
        if (this.frameTimes.length < 90) return;
        const sorted = [...this.frameTimes].sort((a, b) => a - b);
        const typical = sorted[Math.floor(sorted.length * 0.5)];
        this.frameTimes.length = 0;
        if (typical > 21 && this.ratio > this.minRatio) {
            this.ratio = Math.max(this.minRatio, this.ratio - 0.25);
            this.renderer.setPixelRatio(this.ratio);
            this.settled = -3;
        } else if (typical < 17.5 && this.ratio < this.maxRatio) {
            this.settled++;
            if (this.settled >= 4) {
                this.ratio = Math.min(this.maxRatio, this.ratio + 0.25);
                this.renderer.setPixelRatio(this.ratio);
                this.settled = 0;
            }
        }
    }

    // World point to CSS pixels; returns null when behind the camera.
    project(v, out) {
        const p = out.copy(v).project(this.camera);
        if (p.z > 1) return null;
        p.x = (p.x * 0.5 + 0.5) * this.width;
        p.y = (-p.y * 0.5 + 0.5) * this.height;
        return p;
    }
}
