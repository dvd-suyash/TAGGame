// Plays bot-only rounds on every map headlessly and reports how lively they are.
// Run: npm test   (or node scripts/sim-test.mjs [rounds])
import { MAPS, MAP_ORDER } from '../public/shared/maps.js';
import { Match } from '../public/shared/match.js';
import { getNav } from '../public/shared/nav.js';
import { DT } from '../public/shared/constants.js';

const rounds = Number(process.argv[2]) || 2;
const levels = ['easy', 'normal', 'hard'];
let problems = 0;

for (const mapId of MAP_ORDER) {
    const map = MAPS[mapId];
    const nav = getNav(map);
    for (const level of levels) {
        const stats = { tags: 0, stuck: 0, falls: 0, ms: 0, idle: 0, botSeconds: 0, minTags: Infinity, itSpread: 0 };
        for (let r = 0; r < rounds; r++) {
            let tags = 0;
            const roster = Array.from({ length: 4 }, (_, i) => ({ id: `b${i}`, name: `Bot ${i + 1}`, isBot: true, level }));
            const match = new Match({
                mapId,
                roster,
                seed: 1000 + r * 31 + level.length,
                onEvent: ev => { if (ev.type === 'tag') tags++; }
            });
            const last = new Map();
            const t0 = performance.now();
            let guard = 0;
            while (match.phase !== 'ended' && guard++ < 20000) {
                match.update(DT);
                if (match.phase !== 'live') continue;
                for (const p of match.players) {
                    const b = p.brain;
                    const prev = last.get(p.id) || { unstick: 0 };
                    if (b.unstick > 0 && prev.unstick <= 0) stats.stuck++;
                    prev.unstick = b.unstick;
                    last.set(p.id, prev);
                    const speed = Math.hypot(p.c.vx, p.c.vz);
                    const active = b.mode !== 'wander' && p.c.stun <= 0;
                    if (active) {
                        stats.botSeconds += DT;
                        if (speed < 0.5) stats.idle += DT;
                    }
                    if (p.c.y < -10) stats.falls++;
                }
            }
            stats.ms += performance.now() - t0;
            stats.tags += tags;
            stats.minTags = Math.min(stats.minTags, tags);
            const times = match.results.standings.map(s => s.itTime);
            stats.itSpread += Math.max(...times) - Math.min(...times);
        }
        const idlePct = (100 * stats.idle / Math.max(stats.botSeconds, 1)).toFixed(1);
        const msPerSec = (stats.ms / rounds / 78).toFixed(2);
        const flag = stats.minTags < 2 || Number(idlePct) > 12 ? '  <-- check' : '';
        if (flag) problems++;
        console.log(`${map.name.padEnd(13)} ${level.padEnd(6)} tags/round=${(stats.tags / rounds).toFixed(1).padStart(5)} min=${String(stats.minTags).padStart(2)} unstick=${String(stats.stuck).padStart(3)} activeIdle=${idlePct.padStart(5)}% cpu=${msPerSec}ms/s nav=${nav.nodes.length}n/${nav.buildMs}ms${flag}`);
    }
}
console.log(problems ? `\n${problems} combos look dull or stuck` : '\nbots look healthy on every map');
