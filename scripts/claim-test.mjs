// Lag-compensated tag claims: a tag the IT player saw land must count even when the
// round trip is long (India to a US server is ~260 ms), and stale claims must not.
// Run: node scripts/claim-test.mjs
import * as C from '../public/shared/constants.js';
import { Match } from '../public/shared/match.js';

let failed = 0;
const check = (ok, label) => {
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}`);
    if (!ok) failed++;
};

// Find a spot with 8 m of open, flat ground in some direction.
function openLane(match) {
    const w = match.world;
    for (const sp of match.map.spawns) {
        for (let a = 0; a < 16; a++) {
            const dx = Math.cos((a / 16) * Math.PI * 2);
            const dz = Math.sin((a / 16) * Math.PI * 2);
            const [x, y, z] = sp;
            const end = [x + dx * 8, z + dz * 8];
            const clear = !w.segmentBlocked(x, y + 0.3, z, end[0], y + 0.3, end[1])
                && !w.segmentBlocked(x, y + 1, z, end[0], y + 1, end[1]);
            if (clear) return { x, y, z, dx, dz };
        }
    }
    throw new Error('no open lane on this map');
}

// tagger stands at `seen` distance behind where it saw the target; returns whether the claim tagged
function run(ageSeconds, useSeenAt) {
    const match = new Match({
        mapId: 'map1',
        roster: [{ id: 'it', name: 'It' }, { id: 'run', name: 'Run' }],
        seed: 7,
        roundSeconds: 60,
        startItId: 'it'
    });
    const L = openLane(match);
    const at = d => ({ x: L.x + L.dx * d, y: L.y, z: L.z + L.dz * d, vx: 0, vy: 0, vz: 0, yaw: 0, flags: C.FLAG_GROUNDED, gid: -1 });
    // warm up past the countdown, start hold and cooldown with both far apart
    const warm = C.COUNTDOWN_SECONDS + C.START_HOLD_SECONDS + 0.5;
    for (let t = 0; t < warm; t += C.DT) {
        match.setPlayerState('it', at(0));
        match.setPlayerState('run', at(6));
        match.step(C.DT);
    }
    // the runner passes within reach of where the tagger will be (2.5 m), then runs on at 7 m/s;
    // the tagger's own position reaches the server only later, as it does over a slow link
    let seenAt = null;
    const steps = Math.round(ageSeconds / C.DT);
    for (let k = 0; k <= steps; k++) {
        if (k === 0) seenAt = match.clock;
        match.setPlayerState('it', at(0));
        match.setPlayerState('run', at(3.3 + k * C.DT * 7));
        match.step(C.DT);
    }
    match.setPlayerState('it', at(2.5));
    const tagged = useSeenAt ? match.claimTag('it', 'run', seenAt) : match.claimTag('it', 'run');
    return tagged;
}

check(run(0.2, true), 'a tag seen 0.2 s ago counts');
check(run(0.36, true), 'a tag seen 0.36 s ago counts (about what a 260 ms round trip produces)');
check(run(0.45, true), 'a tag seen 0.45 s ago counts (260 ms round trip plus send interval and frame time)');
check(run(0.6, true), 'a tag seen 0.6 s ago counts (a 500 ms round trip)');
check(!run(1.2, true), 'a tag "seen" 1.2 s ago is refused');
check(run(0.2, false), 'an old client without a timestamp still gets the short window');

console.log(failed ? `\n${failed} claim check(s) failed` : '\nall claim checks passed');
process.exit(failed ? 1 : 0);
