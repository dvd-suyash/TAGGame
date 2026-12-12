// Kinematic character controller shared by players (in their browser), bots (on the
// server, or in the browser for solo play) and the bots' path planner.
import * as C from './constants.js';
import { clamp, rampHeight, bottomOf, circleOverlaps, solidTopAt } from './world.js';

export const EV_JUMP = 1;
export const EV_LAND = 2;
export const EV_DASH = 4;
export const EV_PAD = 8;
export const EV_SPLASH = 16;
export const EV_FELL = 32;

export const NO_INPUT = Object.freeze({ mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false });

export function createCharacter(x = 0, y = 0, z = 0, yaw = 0) {
    return {
        x, y, z,
        vx: 0, vy: 0, vz: 0,
        yaw,
        grounded: true,
        groundId: -1,
        coyote: 0,
        jumpBuffer: 0,
        jumping: false,
        dashTime: 0,
        dashCooldown: 0,
        dashX: 0,
        dashZ: 1,
        stun: 0,
        inWater: false,
        airTime: 0,
        impact: 0,
        padId: -1
    };
}

export function placeCharacter(c, x, y, z, yaw = c.yaw) {
    c.x = x; c.y = y; c.z = z;
    c.vx = 0; c.vy = 0; c.vz = 0;
    c.yaw = yaw;
    c.grounded = true;
    c.groundId = -1;
    c.coyote = 0;
    c.jumpBuffer = 0;
    c.jumping = false;
    c.dashTime = 0;
    c.airTime = 0;
}

function angleApproach(current, target, maxStep) {
    let d = target - current;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    if (Math.abs(d) <= maxStep) return target;
    return current + Math.sign(d) * maxStep;
}

function resolveWalls(world, c) {
    const r = C.PLAYER_RADIUS;
    const feet = c.y;
    const head = c.y + C.PLAYER_HEIGHT;
    for (let iter = 0; iter < 4; iter++) {
        let moved = false;
        const list = world.near(c.x, c.z, r + 0.05);
        for (let i = 0; i < list.length; i++) {
            const s = list[i];
            if (bottomOf(s) >= head) continue;
            if (s.type === 'cyl') {
                if (s.y1 <= feet + C.STEP_HEIGHT) continue;
                const dx = c.x - s.x;
                const dz = c.z - s.z;
                const rr = r + s.r;
                const d2 = dx * dx + dz * dz;
                if (d2 >= rr * rr) continue;
                let nx = 1;
                let nz = 0;
                let d = 0;
                if (d2 > 1e-10) { d = Math.sqrt(d2); nx = dx / d; nz = dz / d; }
                const push = rr - d;
                c.x += nx * push;
                c.z += nz * push;
                const vn = c.vx * nx + c.vz * nz;
                if (vn < 0) { c.vx -= vn * nx; c.vz -= vn * nz; }
                moved = true;
                continue;
            }
            if (c.x + r <= s.min[0] || c.x - r >= s.max[0] || c.z + r <= s.min[2] || c.z - r >= s.max[2]) continue;
            const px = clamp(c.x, s.min[0], s.max[0]);
            const pz = clamp(c.z, s.min[2], s.max[2]);
            const top = s.type === 'ramp' ? rampHeight(s, px, pz) : s.max[1];
            if (top <= feet + C.STEP_HEIGHT) continue;
            const dx = c.x - px;
            const dz = c.z - pz;
            const d2 = dx * dx + dz * dz;
            if (d2 >= r * r) continue;
            let nx;
            let nz;
            let push;
            if (d2 > 1e-10) {
                const d = Math.sqrt(d2);
                nx = dx / d; nz = dz / d; push = r - d;
            } else {
                const l = c.x - s.min[0];
                const rt = s.max[0] - c.x;
                const b = c.z - s.min[2];
                const f = s.max[2] - c.z;
                const m = Math.min(l, rt, b, f);
                if (m === l) { nx = -1; nz = 0; push = l + r; }
                else if (m === rt) { nx = 1; nz = 0; push = rt + r; }
                else if (m === b) { nx = 0; nz = -1; push = b + r; }
                else { nx = 0; nz = 1; push = f + r; }
            }
            c.x += nx * push;
            c.z += nz * push;
            const vn = c.vx * nx + c.vz * nz;
            if (vn < 0) { c.vx -= vn * nx; c.vz -= vn * nz; }
            moved = true;
        }
        if (!moved) break;
    }
}

// Returns true when the character is standing on something after this substep.
function resolveVertical(world, c, snapDist) {
    const sup = world.support(c.x, c.z, c.y);
    if (sup.id >= 0) {
        if (c.y < sup.h) {
            c.y = sup.h;
            if (c.vy <= 0) {
                c.impact = Math.min(c.impact, c.vy);
                c.vy = 0;
                c.groundId = sup.id;
                return true;
            }
        } else if (c.vy <= 0 && c.y - sup.h <= snapDist) {
            c.impact = Math.min(c.impact, c.vy);
            c.y = sup.h;
            c.vy = 0;
            c.groundId = sup.id;
            return true;
        }
    }
    if (c.vy > 0) {
        const head = c.y + C.PLAYER_HEIGHT;
        for (const s of world.near(c.x, c.z, C.SUPPORT_RADIUS)) {
            const bottom = bottomOf(s);
            if (bottom < c.y + C.STEP_HEIGHT || bottom > head) continue;
            if (!circleOverlaps(s, c.x, c.z, C.SUPPORT_RADIUS)) continue;
            c.y = bottom - C.PLAYER_HEIGHT;
            c.vy = 0;
            c.jumping = false;
            break;
        }
    }
    return false;
}

// Advance one character by dt (use DT). Returns a bitmask of EV_* events.
export function stepCharacter(world, c, input, dt, speedMult = 1) {
    let events = 0;
    const wasGrounded = c.grounded;
    const wasInWater = c.inWater;

    c.jumpBuffer = Math.max(0, c.jumpBuffer - dt);
    c.dashCooldown = Math.max(0, c.dashCooldown - dt);
    c.stun = Math.max(0, c.stun - dt);
    const stunned = c.stun > 0;
    const inp = stunned ? NO_INPUT : input;

    // Ride the moving platform we stand on.
    let ground = c.grounded && c.groundId >= 0 ? world.solids[c.groundId] : null;
    if (ground && ground.motion) {
        c.x += ground.dx;
        c.y += ground.dy;
        c.z += ground.dz;
    } else {
        ground = null;
    }

    if (inp.jumpPressed) c.jumpBuffer = C.JUMP_BUFFER;

    if (inp.dashPressed && c.dashCooldown <= 0 && c.dashTime <= 0) {
        let dx = inp.mx;
        let dz = inp.mz;
        const m = Math.hypot(dx, dz);
        if (m > 0.2) { dx /= m; dz /= m; } else { dx = Math.sin(c.yaw); dz = Math.cos(c.yaw); }
        c.dashX = dx;
        c.dashZ = dz;
        c.dashTime = C.DASH_TIME;
        c.dashCooldown = C.DASH_COOLDOWN;
        events |= EV_DASH;
    }

    if (c.dashTime > 0) {
        c.dashTime -= dt;
        c.vx = c.dashX * C.DASH_SPEED;
        c.vz = c.dashZ * C.DASH_SPEED;
    } else {
        let mx = inp.mx;
        let mz = inp.mz;
        let mag = Math.hypot(mx, mz);
        if (mag > 1) { mx /= mag; mz /= mag; mag = 1; }
        const speed = C.MOVE_SPEED * speedMult * (c.inWater ? C.WATER_SPEED_MULT : 1);
        const tx = mx * speed;
        const tz = mz * speed;
        let accel;
        if (c.grounded) {
            accel = mag > 0.01 ? C.GROUND_ACCEL : C.GROUND_DECEL;
            if (mag > 0.01 && c.vx * tx + c.vz * tz < 0) accel *= C.TURN_ACCEL_BONUS;
        } else {
            accel = mag > 0.01 ? C.AIR_ACCEL : C.AIR_DECEL;
        }
        const ddx = tx - c.vx;
        const ddz = tz - c.vz;
        const dist = Math.hypot(ddx, ddz);
        const maxStep = accel * dt;
        if (dist <= maxStep) { c.vx = tx; c.vz = tz; }
        else { c.vx += (ddx / dist) * maxStep; c.vz += (ddz / dist) * maxStep; }
    }

    if (c.jumpBuffer > 0 && (c.grounded || c.coyote > 0) && !stunned) {
        c.vy = C.JUMP_VELOCITY;
        if (ground) {
            // keep the platform's momentum so a jump lands where you aimed
            c.vx += ground.dx / dt;
            c.vz += ground.dz / dt;
        }
        c.grounded = false;
        c.groundId = -1;
        c.coyote = 0;
        c.jumpBuffer = 0;
        c.jumping = true;
        events |= EV_JUMP;
    }
    if (c.jumping && !inp.jump && c.vy > 0) {
        c.vy *= C.JUMP_CUT;
        c.jumping = false;
    }
    if (c.vy <= 0) c.jumping = false;

    if (c.dashTime > 0 && !c.grounded) {
        c.vy = 0;
    } else {
        c.vy -= (c.vy > 0 ? C.GRAVITY : C.FALL_GRAVITY) * dt;
        if (c.vy < -C.MAX_FALL_SPEED) c.vy = -C.MAX_FALL_SPEED;
    }

    const moveX = c.vx * dt;
    const moveY = c.vy * dt;
    const moveZ = c.vz * dt;
    const steps = Math.min(10, Math.max(1, Math.ceil(Math.max(Math.abs(moveX), Math.abs(moveY), Math.abs(moveZ)) / 0.2)));
    const snap = wasGrounded && !c.jumping && c.vy <= 0 ? C.GROUND_SNAP : 0;
    let grounded = false;
    c.impact = 0;
    for (let i = 0; i < steps; i++) {
        c.x += moveX / steps;
        c.z += moveZ / steps;
        resolveWalls(world, c);
        c.y += moveY / steps;
        grounded = resolveVertical(world, c, snap);
    }
    c.grounded = grounded;
    if (!grounded) c.groundId = -1;

    const b = world.bounds;
    const r = C.PLAYER_RADIUS;
    if (c.x < b.minX + r) { c.x = b.minX + r; if (c.vx < 0) c.vx = 0; }
    if (c.x > b.maxX - r) { c.x = b.maxX - r; if (c.vx > 0) c.vx = 0; }
    if (c.z < b.minZ + r) { c.z = b.minZ + r; if (c.vz < 0) c.vz = 0; }
    if (c.z > b.maxZ - r) { c.z = b.maxZ - r; if (c.vz > 0) c.vz = 0; }

    if (c.grounded) {
        for (const p of world.pads) {
            const dx = c.x - p.x;
            const dz = c.z - p.z;
            if (dx * dx + dz * dz <= p.r * p.r && Math.abs(c.y - p.y) < 0.2) {
                c.vy = p.power;
                if (p.boost) {
                    c.vx = p.dir[0] * p.boost + c.vx * 0.3;
                    c.vz = p.dir[1] * p.boost + c.vz * 0.3;
                }
                c.grounded = false;
                c.groundId = -1;
                c.jumping = false;
                c.coyote = 0;
                c.padId = p.id;
                events |= EV_PAD;
                break;
            }
        }
    }

    if (c.grounded) {
        if (!wasGrounded) events |= EV_LAND;
        c.coyote = C.COYOTE_TIME;
        c.airTime = 0;
    } else {
        c.coyote = Math.max(0, c.coyote - dt);
        c.airTime += dt;
    }

    c.inWater = c.grounded && world.waterAt(c.x, c.z, c.y);
    if (c.inWater && !wasInWater) events |= EV_SPLASH;

    const hs = c.vx * c.vx + c.vz * c.vz;
    if (hs > 0.36) c.yaw = angleApproach(c.yaw, Math.atan2(c.vx, c.vz), 16 * dt);

    if (c.y < -25) events |= EV_FELL;
    return events;
}

// Copy the network-visible part of a character.
export function copyKinematics(dst, src) {
    dst.x = src.x; dst.y = src.y; dst.z = src.z;
    dst.vx = src.vx; dst.vy = src.vy; dst.vz = src.vz;
    dst.yaw = src.yaw;
    dst.grounded = src.grounded;
    dst.groundId = src.groundId;
    dst.dashTime = src.dashTime;
    dst.inWater = src.inWater;
    return dst;
}

export { solidTopAt };
