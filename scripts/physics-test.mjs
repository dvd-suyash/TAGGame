// Headless checks for the shared character controller and arena data.
// Run: node scripts/physics-test.mjs
import { MAPS } from '../public/shared/maps.js';
import { World } from '../public/shared/world.js';
import { createCharacter, stepCharacter, placeCharacter, EV_PAD, EV_JUMP } from '../public/shared/physics.js';
import { DT, PLAYER_RADIUS } from '../public/shared/constants.js';

let failures = 0;
const check = (name, ok, detail = '') => {
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
    if (!ok) failures++;
};
const fmt = c => `(${c.x.toFixed(2)}, ${c.y.toFixed(2)}, ${c.z.toFixed(2)}) g=${c.grounded}`;

function run(world, c, seconds, inputFn) {
    let events = 0;
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) {
        const t = i * DT;
        events |= stepCharacter(world, c, inputFn(t, c), DT);
    }
    return events;
}
const hold = (mx, mz, extra = {}) => () => ({ mx, mz, jump: false, jumpPressed: false, dashPressed: false, ...extra });

// 1. every spawn stands on something and is not inside a wall
for (const map of Object.values(MAPS)) {
    const world = new World(map);
    map.spawns.forEach(([x, y, z], i) => {
        const sup = world.support(x, z, y);
        const blocked = world.blocked(x, z, y);
        check(`${map.name} spawn ${i} valid`, Math.abs(sup.h - y) < 0.01 && !blocked, `support=${sup.h.toFixed(2)} blocked=${blocked}`);
    });
}

// 2. drop onto the floor
{
    const world = new World(MAPS.map1);
    const c = createCharacter(-18, 5, 11);
    c.grounded = false;
    run(world, c, 1.5, hold(0, 0));
    check('drop lands on floor', Math.abs(c.y) < 0.01 && c.grounded, fmt(c));
}

// 3. walk up the Classic west ramp onto the deck
{
    const world = new World(MAPS.map1);
    const c = createCharacter(-11, 0, 2.1);
    run(world, c, 1.3, hold(1, 0));
    check('ramp up to deck (1.4)', Math.abs(c.y - 1.4) < 0.02 && c.x > -5, fmt(c));
    // and back down the other side
    run(world, c, 1.6, hold(1, 0));
    check('ramp down east side', Math.abs(c.y) < 0.02 && c.x > 9, fmt(c));
}

// 4. stairs up to building B (2.0)
{
    const world = new World(MAPS.map1);
    const c = createCharacter(2, 0, -9.5);
    run(world, c, 1.4, hold(1, 0));
    check('stairs up to building B', Math.abs(c.y - 2.0) < 0.02 && c.x > 9, fmt(c));
}

// 5. jump onto a 1.4 m lookout
{
    const world = new World(MAPS.map2);
    const c = createCharacter(-17, 0, -8.6);
    let pressed = false;
    run(world, c, 1.2, (t) => {
        const jp = !pressed && t > 0.05;
        if (jp) pressed = true;
        return { mx: 0, mz: -1, jump: t < 0.5, jumpPressed: jp, dashPressed: false };
    });
    check('jump onto 1.4 lookout', Math.abs(c.y - 1.4) < 0.02, fmt(c));
}

// 6. tall hedge blocks
{
    const world = new World(MAPS.map2);
    const c = createCharacter(0, 0, -7.5);
    run(world, c, 1.0, hold(0, -1));
    check('hedge blocks walking', Math.abs(c.z - (-9.1 + PLAYER_RADIUS)) < 0.02 && c.y < 0.01, fmt(c));
    // and cannot be jumped
    let pressed = false;
    run(world, c, 1.0, (t) => {
        const jp = !pressed; pressed = true;
        return { mx: 0, mz: -1, jump: true, jumpPressed: jp, dashPressed: false };
    });
    check('hedge cannot be jumped', c.z > -9.1 && c.y < 0.01, fmt(c));
}

// 7. low wall can be hopped
{
    const world = new World(MAPS.map2);
    const c = createCharacter(-7, 0, 7.5);
    let pressed = false;
    run(world, c, 1.2, (t) => {
        const jp = !pressed && t > 0.1; if (jp) pressed = true;
        return { mx: 0, mz: 1, jump: t < 0.6, jumpPressed: jp, dashPressed: false };
    });
    check('low wall hop', c.z > 10.2, fmt(c));
}

// 8. jump pad onto building A
{
    const world = new World(MAPS.map1);
    const c = createCharacter(-7.2, 0, -10);
    let launched = false;
    const ev = run(world, c, 2.0, (t, ch) => {
        if (!ch.grounded) launched = true;
        const steer = t > 0.05 && !(launched && ch.grounded);
        return { mx: steer ? -1 : 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false };
    });
    check('pad launches', (ev & EV_PAD) !== 0);
    check('pad lands on building A (2.6)', Math.abs(c.y - 2.6) < 0.02, fmt(c));
}

// 9. running jump distance on flat ground
{
    const world = new World(MAPS.map1);
    const c = createCharacter(-20, 0, 13.5);
    run(world, c, 0.6, hold(1, 0));
    const x0 = c.x;
    let pressed = false;
    let x1 = null;
    let wasAir = false;
    run(world, c, 1.2, (t, ch) => {
        if (!ch.grounded) wasAir = true;
        if (wasAir && ch.grounded && x1 === null) x1 = ch.x;
        const jp = !pressed; pressed = true;
        return { mx: 1, mz: 0, jump: true, jumpPressed: jp, dashPressed: false };
    });
    const dist = (x1 ?? c.x) - x0;
    check('running jump distance 4-6 m', dist > 4 && dist < 6, `${dist.toFixed(2)} m`);
}

// 10. dash covers distance and has a cooldown
{
    const world = new World(MAPS.map1);
    const c = createCharacter(-20, 0, 13.5);
    let n = 0;
    run(world, c, 0.5, () => ({ mx: 1, mz: 0, jump: false, jumpPressed: false, dashPressed: n++ === 0 }));
    check('dash moves ~4+ m in 0.5 s', c.x > -20 + 4.4, fmt(c));
    check('dash cooldown running', c.dashCooldown > 1.0, c.dashCooldown.toFixed(2));
}

// 11. moving bridge carries a rider
{
    const world = new World(MAPS.map5);
    const m = world.movers[1];
    world.setMotionTime(0);
    world.settleMovers();
    const cx = (m.min[0] + m.max[0]) / 2;
    const cz = (m.min[2] + m.max[2]) / 2;
    const c = createCharacter(cx, 0.0, cz);
    let t = 0;
    for (let i = 0; i < 30; i++) {
        t += DT;
        world.setMotionTime(t);
        stepCharacter(world, c, { mx: 0, mz: 0, jump: false, jumpPressed: false, dashPressed: false }, DT);
    }
    const ncx = (m.min[0] + m.max[0]) / 2;
    check('rider moves with bridge', Math.abs((c.x - cx) - (ncx - cx)) < 0.05 && c.y > -0.05, `rider dx=${(c.x - cx).toFixed(2)} bridge dx=${(ncx - cx).toFixed(2)} y=${c.y.toFixed(2)}`);
}

// 12. trench ramps lead down and back up
{
    const world = new World(MAPS.map5);
    const c = createCharacter(-8, 0, 12.5);
    run(world, c, 1.0, hold(1, 0));
    check('walk down into trench', Math.abs(c.y + 3) < 0.05, fmt(c));
    run(world, c, 2.4, hold(1, 0));
    check('walk up out of trench', Math.abs(c.y) < 0.05 && c.x > 6, fmt(c));
}

// 13. water slows you down
{
    const world = new World(MAPS.map3);
    const c = createCharacter(0, -0.4, 10);
    run(world, c, 0.6, hold(0, 1));
    check('in water flag', c.inWater, fmt(c));
    const speed = Math.hypot(c.vx, c.vz);
    check('water speed ~4.5', speed > 4 && speed < 5, speed.toFixed(2));
}

// 14. gallery stairs and the walk underneath
{
    const world = new World(MAPS.map3);
    const c = createCharacter(-21, 0, -14.2);
    run(world, c, 1.6, hold(1, 0));
    check('climb gallery stairs', Math.abs(c.y - 2.6) < 0.03 && c.x > -16, fmt(c));
    const u = createCharacter(-13, 0, -13.9);
    run(world, u, 1.5, hold(1, 0));
    check('walk under gallery', Math.abs(u.y) < 0.02 && u.x > -6, fmt(u));
}

// 15. pillar blocks, tag line of sight through wall is blocked
{
    const world = new World(MAPS.map2);
    const blocked = world.segmentBlocked(0, 0.65, -8.6, 0, 0.65, -10.4);
    const open = world.segmentBlocked(-7, 0.65, -8.6, -7, 0.65, -10.4);
    check('LOS blocked through hedge', blocked);
    check('LOS open through gap', !open);
}

console.log(failures ? `\n${failures} failing` : '\nall physics checks passed');
process.exit(failures ? 1 : 0);
