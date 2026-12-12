// The five arenas, rebuilt for 3D from the 2D maps' themes.
// Coordinates: x = right (east), z = toward the camera (south), y = up. Metres.
// The camera looks north (toward -z), so tall things sit at the back.
//
// Solid types:
//   box  { min:[x,y,z], max:[x,y,z] }            axis-aligned block
//   cyl  { x, z, r, y0, y1 }                     vertical cylinder (pillars, trees)
//   ramp { min, max, yLow, yHigh, dir }          wedge rising toward dir: 'x+','x-','z+','z-'
// Any solid may carry `motion` ({ axis, amp, period, phase }) to become a moving platform,
// `fade` (render: fades when it hides the local player) and `noNav` (bots never plan on it).

const box = (cx, cz, w, d, top, o = {}) => ({
    type: 'box',
    min: [cx - w / 2, o.bottom ?? 0, cz - d / 2],
    max: [cx + w / 2, top, cz + d / 2],
    style: o.style || 'block',
    motion: o.motion,
    fade: o.fade,
    noNav: o.noNav
});

const cyl = (x, z, r, top, o = {}) => ({
    type: 'cyl',
    x, z, r,
    y0: o.bottom ?? 0,
    y1: top,
    style: o.style || 'pillar',
    fade: o.fade,
    noNav: o.noNav
});

const ramp = (x0, z0, x1, z1, yLow, yHigh, dir, o = {}) => ({
    type: 'ramp',
    min: [Math.min(x0, x1), o.bottom ?? Math.min(0, yLow), Math.min(z0, z1)],
    max: [Math.max(x0, x1), yHigh, Math.max(z0, z1)],
    yLow, yHigh, dir,
    style: o.style || 'ramp'
});

const pad = (x, z, y, power, o = {}) => ({
    x, z, y, power,
    r: o.r ?? 0.85,
    dir: o.dir ?? [0, 0],
    boost: o.boost ?? 0
});

const water = (x0, z0, x1, z1, y) => ({ min: [x0, z0], max: [x1, z1], y });

// A straight run of steps along an axis. Each riser is below STEP_HEIGHT so players walk up.
function stairs({ fromX, fromZ, axis, sign, count, run, width, rise, base = 0, style = 'stairs' }) {
    const out = [];
    for (let i = 0; i < count; i++) {
        const top = base + rise * (i + 1);
        if (axis === 'x') {
            const x0 = fromX + sign * run * i;
            const x1 = x0 + sign * run;
            out.push(box((x0 + x1) / 2, fromZ, run, width, top, { bottom: base, style }));
        } else {
            const z0 = fromZ + sign * run * i;
            const z1 = z0 + sign * run;
            out.push(box(fromX, (z0 + z1) / 2, width, run, top, { bottom: base, style }));
        }
    }
    return out;
}

function arena(def) {
    const [w, d] = def.size;
    const hw = w / 2;
    const hd = d / 2;
    const t = 2;
    const h = 24;
    // Invisible boundary walls so nobody leaves the arena, whatever the decor suggests.
    const walls = [
        box(0, -hd - t / 2, w + t * 2, t, h, { bottom: -6, style: 'invisible', noNav: true }),
        box(0, hd + t / 2, w + t * 2, t, h, { bottom: -6, style: 'invisible', noNav: true }),
        box(-hw - t / 2, 0, t, d + t * 2, h, { bottom: -6, style: 'invisible', noNav: true }),
        box(hw + t / 2, 0, t, d + t * 2, h, { bottom: -6, style: 'invisible', noNav: true })
    ];
    return {
        pads: [],
        water: [],
        decor: [],
        ...def,
        bounds: { minX: -hw, maxX: hw, minZ: -hd, maxZ: hd },
        solids: [...def.solids, ...walls]
    };
}

// ---------------------------------------------------------------------------
// 1. Classic: sunset rooftops. A central deck with ramps, two taller buildings at
//    the back (ramp, stairs, jump pads), chimneys to circle and AC units to hop.
const classic = arena({
    id: 'map1',
    name: 'Classic',
    tagline: 'Sunset rooftops',
    description: 'Open rooftops with a central deck, two tall blocks and chimneys to circle.',
    theme: 'sunset',
    size: [44, 30],
    solids: [
        box(0, 0, 44, 30, 0, { bottom: -1, style: 'floor' }),
        // central deck + ramps + top block
        box(0, 1, 10, 6, 1.4, { style: 'deck' }),
        ramp(-9, -0.5, -5, 2.5, 0, 1.4, 'x+', { style: 'ramp' }),
        ramp(5, -0.5, 9, 2.5, 0, 1.4, 'x-', { style: 'ramp' }),
        box(0, 0.5, 3, 2, 2.8, { bottom: 1.4, style: 'trim' }),
        // back-left building A with a ramp from the south
        box(-14, -10, 10, 7, 2.6, { style: 'building' }),
        ramp(-17, -6.5, -13.5, -2.5, 0, 2.6, 'z-', { style: 'ramp' }),
        box(-16.5, -11.5, 2.2, 1.6, 3.5, { bottom: 2.6, style: 'metal' }),
        cyl(-11, -12, 0.55, 4.4, { bottom: 2.6, style: 'brick' }),
        // back-right building B with stairs from the west and a water tower
        box(14, -10, 10, 7, 2.0, { style: 'building' }),
        ...stairs({ fromX: 4, fromZ: -9.5, axis: 'x', sign: 1, count: 5, run: 1, width: 3, rise: 0.4 }),
        cyl(12.6, -11.4, 0.16, 4.6, { bottom: 2.0, style: 'metal' }),
        cyl(15.4, -11.4, 0.16, 4.6, { bottom: 2.0, style: 'metal' }),
        cyl(12.6, -8.6, 0.16, 4.6, { bottom: 2.0, style: 'metal' }),
        cyl(15.4, -8.6, 0.16, 4.6, { bottom: 2.0, style: 'metal' }),
        cyl(14, -10, 2.0, 6.6, { bottom: 4.6, style: 'tank', fade: true }),
        // front: chimneys (circle them), AC units and vents (hop them)
        cyl(-8, 8, 0.75, 2.6, { style: 'brick' }),
        box(9, 9, 1.4, 1.4, 2.6, { style: 'brick' }),
        box(-15.5, 7, 2.8, 1.8, 1.0, { style: 'metal' }),
        box(15, 5.5, 2.8, 1.8, 1.0, { style: 'metal' }),
        box(2, 10.5, 2.4, 1.6, 1.0, { style: 'metal' }),
        cyl(-3, 8, 0.5, 0.7, { style: 'metal' }),
        cyl(18, 11, 0.5, 0.7, { style: 'metal' }),
        box(-14.5, 1.5, 4, 3, 0.4, { style: 'glass' }),
        box(17.5, 12.2, 2, 2, 1.2, { style: 'crate' }),
        box(20, 12.4, 1.6, 1.6, 1.2, { style: 'crate' }),
        cyl(0, -11.5, 0.22, 5.0, { style: 'metal' }),
        box(0, -13.6, 6, 1, 0.9, { style: 'trim' })
    ],
    pads: [
        pad(-7.2, -10, 0, 15),
        pad(13, -4.6, 0, 14)
    ],
    decor: [
        { kind: 'tankRoof', x: 14, z: -10, y: 6.6, r: 2.0 },
        { kind: 'dish', x: 0, z: -11.5, y: 5.0 },
        { kind: 'billboard', x: 0, z: -19, y: 0 }
    ],
    spawns: [
        [-18, 0, 11], [18.5, 0, 8.5], [-5, 0, -8], [5.5, 0, -4], [0, 1.4, 2.5], [11, 0, 13]
    ]
});

// ---------------------------------------------------------------------------
// 2. Maze: snowy hedge maze. Two rings of tall walls with offset gaps, low walls to
//    hop, a frozen fountain to circle and two launch pads to escape over the walls.
const WALL = 2.4;
const LOW = 0.9;
const hedge = (cx, cz, w, d) => box(cx, cz, w, d, WALL, { style: 'hedge', noNav: true });
const low = (cx, cz, w, d) => box(cx, cz, w, d, LOW, { style: 'lowwall', noNav: true });

const maze = arena({
    id: 'map2',
    name: 'Maze',
    tagline: 'Snow maze',
    description: 'Two rings of hedges with offset gaps, low walls to hop and pads to vault out.',
    theme: 'snow',
    size: [40, 30],
    solids: [
        box(0, 0, 40, 30, 0, { bottom: -1, style: 'floor' }),
        // outer ring: north wall with two gaps
        hedge(-10.95, -9.5, 4.9, 0.8), hedge(0, -9.5, 11, 0.8), hedge(10.95, -9.5, 4.9, 0.8),
        // outer ring: south wall with a centre gap and two low sections
        hedge(-11.2, 9.5, 4.4, 0.8), low(-7, 9.5, 4, 0.8), hedge(-3.3, 9.5, 3.4, 0.8),
        hedge(3.3, 9.5, 3.4, 0.8), low(7, 9.5, 4, 0.8), hedge(11.2, 9.5, 4.4, 0.8),
        // outer ring: west / east walls with a centre gap
        hedge(-13, -5.75, 0.8, 8.3), hedge(-13, 5.75, 0.8, 8.3),
        hedge(13, -5.75, 0.8, 8.3), hedge(13, 5.75, 0.8, 8.3),
        // inner ring: north gap in the middle, south gaps to the sides, low centre on the flanks
        hedge(-4.5, -4.5, 5.8, 0.8), hedge(4.5, -4.5, 5.8, 0.8),
        hedge(-6.5, 4.5, 1.8, 0.8), hedge(0, 4.5, 6, 0.8), hedge(6.5, 4.5, 1.8, 0.8),
        hedge(-7, -3.2, 0.8, 3.4), low(-7, 0, 0.8, 3), hedge(-7, 3.2, 0.8, 3.4),
        hedge(7, -3.2, 0.8, 3.4), low(7, 0, 0.8, 3), hedge(7, 3.2, 0.8, 3.4),
        // plaza: frozen fountain
        cyl(0, 0, 1.7, 0.7, { style: 'ice' }),
        cyl(0, 0, 0.45, 2.6, { bottom: 0.7, style: 'ice' }),
        // middle corridor obstacles
        cyl(10, -7, 0.6, 3.6, { style: 'tree' }),
        cyl(-10, 7, 0.6, 3.6, { style: 'tree' }),
        cyl(10, 7, 0.55, 1.7, { style: 'snowman' }),
        cyl(-10, -7, 0.55, 1.7, { style: 'snowman' }),
        // outer corridor: lookouts at the back corners, trees and logs elsewhere
        box(-17, -12.5, 4.4, 4, 1.4, { style: 'wood' }),
        box(17, -12.5, 4.4, 4, 1.4, { style: 'wood' }),
        cyl(-17, 12.5, 0.65, 3.8, { style: 'tree' }),
        cyl(17, 12.5, 0.65, 3.8, { style: 'tree' }),
        cyl(-17, -4, 0.6, 3.6, { style: 'tree' }),
        cyl(17, 4, 0.6, 3.6, { style: 'tree' }),
        cyl(-17, 5.5, 0.6, 3.6, { style: 'tree' }),
        cyl(17, -5.5, 0.6, 3.6, { style: 'tree' }),
        box(-16.5, 0, 3, 0.9, 0.6, { style: 'log' }),
        box(16.5, 0, 3, 0.9, 0.6, { style: 'log' }),
        cyl(0, -12.5, 1.4, 0.4, { style: 'snow' }),
        cyl(-7, 12.5, 1.2, 0.4, { style: 'snow' }),
        cyl(7, 12.5, 1.2, 0.4, { style: 'snow' })
    ],
    pads: [
        pad(-4.2, 0, 0, 15.5),
        pad(4.2, 0, 0, 15.5)
    ],
    decor: [],
    spawns: [
        [-17.5, 0, 2.5], [17.5, 0, -2.5], [0, 0, 12.5], [-3.5, 0, -12.5], [-10, 0, 0], [10, 0, 0]
    ]
});

// ---------------------------------------------------------------------------
// 3. Courtyard: Mughal char-bagh. Water channels (slow you down) cross at a raised
//    chabutra with a pavilion; a two-level arcade along the back; cypress rows.
const courtyard = arena({
    id: 'map3',
    name: 'Courtyard',
    tagline: 'Mughal garden',
    description: 'Water channels slow you down. Run the arcade roof or circle the pavilion.',
    theme: 'courtyard',
    size: [44, 32],
    solids: [
        box(0, 0, 44, 32, -0.4, { bottom: -1.4, style: 'channelbed' }),
        box(-11.6, -8.6, 20.8, 14.8, 0, { bottom: -0.4, style: 'floor' }),
        box(11.6, -8.6, 20.8, 14.8, 0, { bottom: -0.4, style: 'floor' }),
        box(-11.6, 8.6, 20.8, 14.8, 0, { bottom: -0.4, style: 'floor' }),
        box(11.6, 8.6, 20.8, 14.8, 0, { bottom: -0.4, style: 'floor' }),
        // chabutra (raised platform) with steps beside each channel
        box(0, 0, 9, 9, 0.84, { bottom: -0.4, style: 'plinth' }),
        box(-2.7, 4.95, 2.2, 0.9, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(2.7, 4.95, 2.2, 0.9, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(-2.7, -4.95, 2.2, 0.9, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(2.7, -4.95, 2.2, 0.9, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(4.95, -2.7, 0.9, 2.2, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(4.95, 2.7, 0.9, 2.2, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(-4.95, -2.7, 0.9, 2.2, 0.42, { bottom: -0.4, style: 'plinth' }),
        box(-4.95, 2.7, 0.9, 2.2, 0.42, { bottom: -0.4, style: 'plinth' }),
        // chhatri (pavilion)
        cyl(-2.7, -2.7, 0.32, 4.2, { bottom: 0.84, style: 'marble' }),
        cyl(2.7, -2.7, 0.32, 4.2, { bottom: 0.84, style: 'marble' }),
        cyl(-2.7, 2.7, 0.32, 4.2, { bottom: 0.84, style: 'marble' }),
        cyl(2.7, 2.7, 0.32, 4.2, { bottom: 0.84, style: 'marble' }),
        box(0, 0, 6.8, 6.8, 4.7, { bottom: 4.2, style: 'marble', fade: true, noNav: true }),
        cyl(0, 0, 1.1, 1.24, { bottom: 0.84, style: 'marble' }),
        // arcade gallery along the back: walk on it or run underneath
        box(0, -13.9, 32, 4.2, 2.6, { bottom: 2.2, style: 'sandstone', fade: true }),
        ...[-15.4, -11, -6.6, -2.6, 2.6, 6.6, 11, 15.4].map(x => cyl(x, -12.2, 0.34, 2.2, { style: 'sandstone' })),
        ...[-15.4, -11, -6.6, -2.6, 2.6, 6.6, 11, 15.4].map(x => cyl(x, -15.6, 0.34, 2.2, { style: 'sandstone' })),
        // stairs climb toward the gallery from each end (lowest step farthest out)
        ...stairs({ fromX: -21.4, fromZ: -14.2, axis: 'x', sign: 1, count: 6, run: 0.9, width: 3.6, rise: 0.43, style: 'sandstone' }),
        ...stairs({ fromX: 21.4, fromZ: -14.2, axis: 'x', sign: -1, count: 6, run: 0.9, width: 3.6, rise: 0.43, style: 'sandstone' }),
        // sides: planters and cypress rows
        box(-16, -6, 3.2, 1.6, 0.7, { style: 'planter' }),
        box(-16, 6, 3.2, 1.6, 0.7, { style: 'planter' }),
        box(16, -6, 3.2, 1.6, 0.7, { style: 'planter' }),
        box(16, 6, 3.2, 1.6, 0.7, { style: 'planter' }),
        ...[-8, -2.5, 2.5, 8].flatMap(z => [
            cyl(-19.5, z, 0.55, 3.6, { style: 'cypress' }),
            cyl(19.5, z, 0.55, 3.6, { style: 'cypress' })
        ]),
        // front fountains
        cyl(-10, 10, 1.8, 0.6, { style: 'marble' }),
        cyl(-10, 10, 0.3, 1.6, { bottom: 0.6, style: 'marble' }),
        cyl(10, 10, 1.8, 0.6, { style: 'marble' }),
        cyl(10, 10, 0.3, 1.6, { bottom: 0.6, style: 'marble' })
    ],
    water: [
        water(-1.2, -16, 1.2, 16, -0.4),
        water(-22, -1.2, 22, 1.2, -0.4)
    ],
    pads: [
        pad(-8.8, -9, 0, 14.5),
        pad(8.8, -9, 0, 14.5)
    ],
    decor: [
        { kind: 'dome', x: 0, z: 0, y: 4.7, r: 2.6 },
        { kind: 'fountainWater', x: -10, z: 10, y: 0.6, r: 1.6 },
        { kind: 'fountainWater', x: 10, z: 10, y: 0.6, r: 1.6 },
        { kind: 'fountainWater', x: 0, z: 0, y: 1.24, r: 0.95 }
    ],
    spawns: [
        [-12, 0, 12], [12, 0, 12], [-8, 0, -6], [8, 0, -6], [0, 0.84, 3.2], [-18, 0, 4.5]
    ]
});

// ---------------------------------------------------------------------------
// 4. Cathedral: stepped altar at the back, column rows to loop, pews to hop, and
//    side balconies reached by ramps or launch pads.
const columnZs = [-9, -4, 1, 6, 11];
const pewZs = [-4.5, -1.5, 1.5, 4.5, 7.5];
const cathedral = arena({
    id: 'map4',
    name: 'Cathedral',
    tagline: 'Cathedral steps',
    description: 'Climb the altar steps, loop the columns, vault the pews, take the balconies.',
    theme: 'cathedral',
    size: [40, 34],
    solids: [
        box(0, 0, 40, 34, 0, { bottom: -1, style: 'floor' }),
        ...columnZs.flatMap(z => [
            cyl(-7.5, z, 0.75, 4.2, { style: 'column' }),
            cyl(7.5, z, 0.75, 4.2, { style: 'column' })
        ]),
        // altar tiers
        box(0, -9.5, 13.2, 3, 0.8, { style: 'stone' }),
        box(0, -7.5, 4, 1, 0.4, { style: 'stone' }),
        box(0, -12.5, 11.2, 3, 1.6, { style: 'stone' }),
        box(0, -10.5, 4, 1, 1.2, { bottom: 0.8, style: 'stone' }),
        box(0, -15.5, 9.2, 3, 2.4, { style: 'stone' }),
        box(0, -13.5, 4, 1, 2.0, { bottom: 1.6, style: 'stone' }),
        box(0, -16, 3, 1.1, 3.3, { bottom: 2.4, style: 'gold' }),
        // pews
        ...pewZs.flatMap(z => [
            box(-3.4, z, 4, 0.7, 0.62, { style: 'wood' }),
            box(3.4, z, 4, 0.7, 0.62, { style: 'wood' })
        ]),
        // balconies on pillars, with ramps from the south
        box(-17.5, -6, 5, 16, 3.0, { bottom: 2.6, style: 'stone', fade: true }),
        box(17.5, -6, 5, 16, 3.0, { bottom: 2.6, style: 'stone', fade: true }),
        ...[-13.5, -9, -4.5, 1.5].flatMap(z => [
            cyl(-15.4, z, 0.3, 2.6, { style: 'column' }),
            cyl(15.4, z, 0.3, 2.6, { style: 'column' })
        ]),
        ramp(-19.8, 2, -15.2, 7.2, 0, 3.0, 'z-', { style: 'stone' }),
        ramp(15.2, 2, 19.8, 7.2, 0, 3.0, 'z-', { style: 'stone' }),
        // entrance: font, candle stands, confessionals
        cyl(0, 12, 1.4, 0.9, { style: 'marble' }),
        cyl(-4, 13.5, 0.28, 1.8, { style: 'gold' }),
        cyl(4, 13.5, 0.28, 1.8, { style: 'gold' }),
        box(-17.5, 11, 3, 2.4, 2.4, { style: 'wood' }),
        box(17.5, 11, 3, 2.4, 2.4, { style: 'wood' })
    ],
    pads: [
        pad(-11.5, -10, 0, 15, { dir: [-1, 0], boost: 5.5 }),
        pad(11.5, -10, 0, 15, { dir: [1, 0], boost: 5.5 })
    ],
    decor: [
        { kind: 'candles', x: 0, z: -16, y: 3.3 },
        { kind: 'flame', x: -4, z: 13.5, y: 1.8 },
        { kind: 'flame', x: 4, z: 13.5, y: 1.8 }
    ],
    spawns: [
        [-11, 0, 12], [11, 0, 12], [-12, 0, -2], [12, 0, -2], [0, 0, 3], [0, 0.8, -9.5]
    ]
});

// ---------------------------------------------------------------------------
// 5. Split Bunker: two steel halves over a trench. Three bridges slide back and
//    forth across the gap; ramps at both ends lead down into the trench.
const mover = (cz, period, phase) => box(0, cz, 5, 3.2, 0, {
    bottom: -0.5,
    style: 'mover',
    noNav: true,
    motion: { axis: 'x', amp: 3.6, period, phase }
});
const bunker = arena({
    id: 'map5',
    name: 'Split Bunker',
    tagline: 'Moving bridges',
    description: 'Ride the sliding bridges across the trench, or take the long way through it.',
    theme: 'bunker',
    size: [46, 30],
    solids: [
        box(-14.5, 0, 17, 30, 0, { bottom: -4, style: 'floor' }),
        box(14.5, 0, 17, 30, 0, { bottom: -4, style: 'floor' }),
        box(0, 0, 12, 30, -3, { bottom: -4, style: 'trench' }),
        ramp(-6, 10.5, -1.2, 14.6, -3, 0, 'x-', { bottom: -3, style: 'ramp' }),
        ramp(1.2, 10.5, 6, 14.6, -3, 0, 'x+', { bottom: -3, style: 'ramp' }),
        ramp(-6, -14.6, -1.2, -10.5, -3, 0, 'x-', { bottom: -3, style: 'ramp' }),
        ramp(1.2, -14.6, 6, -10.5, -3, 0, 'x+', { bottom: -3, style: 'ramp' }),
        // west half
        box(-18.5, -9.5, 8, 7, 2.2, { style: 'bunker' }),
        ramp(-14.5, -11.5, -10, -8, 0, 2.2, 'x-', { style: 'ramp' }),
        box(-9.5, -2.5, 2, 2, 1.2, { style: 'crate' }),
        box(-12.5, 2.5, 2.4, 2.4, 1.0, { style: 'crate' }),
        box(-18, 3, 2, 2, 1.4, { style: 'crate' }),
        box(-20.8, 3, 1.6, 1.6, 2.6, { style: 'crate' }),
        box(-10, 9, 4, 1, 0.7, { style: 'sandbag' }),
        box(-18.5, 10.5, 5, 4, 1.4, { style: 'metal' }),
        // east half (point-mirrored)
        box(18.5, 9.5, 8, 7, 2.2, { style: 'bunker' }),
        ramp(10, 8, 14.5, 11.5, 0, 2.2, 'x+', { style: 'ramp' }),
        box(9.5, 2.5, 2, 2, 1.2, { style: 'crate' }),
        box(12.5, -2.5, 2.4, 2.4, 1.0, { style: 'crate' }),
        box(18, -3, 2, 2, 1.4, { style: 'crate' }),
        box(20.8, -3, 1.6, 1.6, 2.6, { style: 'crate' }),
        box(10, -9, 4, 1, 0.7, { style: 'sandbag' }),
        box(18.5, -10.5, 5, 4, 1.4, { style: 'metal' }),
        // sliding bridges
        mover(-6.5, 5.2, 0),
        mover(0, 4.2, Math.PI / 2),
        mover(6.5, 6.0, Math.PI)
    ],
    pads: [
        pad(-16, -3.5, 0, 14.5),
        pad(16, 3.5, 0, 14.5)
    ],
    decor: [],
    spawns: [
        [-12, 0, -4.5], [12, 0, 4.5], [-15, 0, 7], [15, 0, -7], [-9, 0, 12.5], [9, 0, -12.5]
    ]
});

export const MAPS = { map1: classic, map2: maze, map3: courtyard, map4: cathedral, map5: bunker };
export const MAP_ORDER = ['map1', 'map2', 'map3', 'map4', 'map5'];

export function getMap(id) {
    return MAPS[id] || MAPS.map1;
}

export function normalizeMapId(id) {
    return MAPS[id] ? id : 'map1';
}
