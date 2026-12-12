// Shared tuning for the server and the browser. Units are metres and seconds.
// Anything that changes how the game plays lives here so both sides agree.

export const TICK_RATE = 60;
export const DT = 1 / TICK_RATE;

// Character body (a vertical cylinder; y is the feet).
export const PLAYER_RADIUS = 0.42;
export const PLAYER_HEIGHT = 1.3;
export const STEP_HEIGHT = 0.45;          // ledges this high are walked up, not jumped
export const SUPPORT_RADIUS = PLAYER_RADIUS * 0.72;

// Movement feel.
export const MOVE_SPEED = 7.2;
export const IT_SPEED_MULT = 1.1;         // the chaser is 10% faster, so open-ground chases end
export const GROUND_ACCEL = 70;
export const GROUND_DECEL = 55;
export const TURN_ACCEL_BONUS = 1.6;      // reversing direction on the ground is snappier
export const AIR_ACCEL = 30;
export const AIR_DECEL = 7;
export const GRAVITY = 30;                // while rising
export const FALL_GRAVITY = 42;           // while falling: snappier arcs
export const MAX_FALL_SPEED = 32;
export const JUMP_VELOCITY = 10.8;        // ~1.95 m apex
export const JUMP_CUT = 0.45;             // release early for a short hop
export const COYOTE_TIME = 0.12;
export const JUMP_BUFFER = 0.13;
export const GROUND_SNAP = 0.46;         // stick to stairs and ramps when walking down

export const DASH_SPEED = 17;
export const DASH_TIME = 0.16;
export const DASH_COOLDOWN = 2.0;
export const WATER_SPEED_MULT = 0.62;

// Rules.
export const ROUND_SECONDS = 75;
export const COUNTDOWN_SECONDS = 3;
export const START_HOLD_SECONDS = 1.5;    // the first IT counts to one-and-a-half before chasing
export const TAG_RANGE = 1.2;             // centre-to-centre, horizontal
export const TAG_HEIGHT = 1.35;           // feet-to-feet, vertical
export const TAG_COOLDOWN = 0.6;
export const STUN_TIME = 0.9;             // new IT is dizzy: no instant tag-backs
export const CLAIM_TOLERANCE = 0.3;       // extra reach allowed for lag-compensated tag claims
export const CLAIM_WINDOW = 0.35;         // seconds of target history a claim without a timestamp may match
export const CLAIM_MAX_REWIND = 0.8;      // a claim may say it saw the target up to this long ago
export const CLAIM_SLACK = 0.12;          // +- seconds around that moment, for snapshot timing jitter

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 6;
export const DEFAULT_PLAYERS = 4;

export const BOT_LEVELS = ['easy', 'normal', 'hard'];

// Six readable body colours. None is red/orange: that colour belongs to IT.
export const PLAYER_COLORS = [
    { id: 'teal', hex: '#2ed3c6', name: 'Teal' },
    { id: 'sun', hex: '#ffd04d', name: 'Sun' },
    { id: 'lilac', hex: '#a98bff', name: 'Lilac' },
    { id: 'lime', hex: '#86dd5f', name: 'Lime' },
    { id: 'sky', hex: '#5ab4ff', name: 'Sky' },
    { id: 'cream', hex: '#f3ead8', name: 'Cream' }
];
export const IT_COLOR = '#ff4d29';

// Snapshot layout: header then FIELDS floats per player.
export const SNAP_HEADER = 3;             // clock, liveTime, timeLeft
export const SNAP_FIELDS = 11;            // x y z vx vy vz yaw flags groundMover slot itTime
export const FLAG_GROUNDED = 1;
export const FLAG_DASHING = 2;
export const FLAG_IT = 4;
export const FLAG_STUNNED = 8;
export const FLAG_WATER = 16;
