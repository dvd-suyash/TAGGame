# TAG 3D

Tag in a small 3D arena, playable on phones and laptops in the browser. Play solo against bots, or host a room and have friends join from their phones on the same Wi-Fi.

Whoever is IT when the buzzer goes loses. Standings rank everyone by total time spent as IT: least time wins.

## Run it

```bash
npm install
npm start
```

Open `http://localhost:3000`. The server also prints a LAN address (for example `http://192.168.1.22:3000`). Phones on the same Wi-Fi can open that address, or scan the QR code in a room's lobby.

`npm run dev` restarts the server when its files change. Set `PORT` to use another port.

## Controls

| | Laptop | Phone | Gamepad |
|---|---|---|---|
| Move | WASD or arrow keys | Drag on the left side of the screen | Left stick or d-pad |
| Jump (hold for higher) | Space, K or Z | Jump button | A / Cross |
| Dash | Shift, J or X | Dash button | B, X, RB or RT |
| Pause | Esc | Pause button | |

The camera always faces north, so up on the stick is always up the screen.

## Rules

- 3-2-1 countdown, then one player starts as IT and has to wait 1.5 s before chasing.
- IT runs 10% faster than everyone else, so chases on open ground end in a tag.
- A tagged player becomes IT and is frozen for 0.9 s, which gives the tagger a head start and stops instant tag-backs.
- Dash is a short burst with a 2 s cooldown. Jump pads launch you high, water slows you down, and the Split Bunker bridges move.
- Rounds last 45 s, 75 s or 2 min (chosen in solo settings or by the room host).

## Arenas

Classic (sunset rooftops), Maze (snow), Courtyard (Mughal garden), Cathedral (steps and pews) and Split Bunker (moving bridges).

## Online rooms

- **Host a room** creates a 4-letter code. Others join with the code, the invite link or the QR code.
- The host picks the arena, room size (2-6), bot skill and round length. Bots fill the empty spots.
- Someone who joins mid-round watches and plays from the next round. If a player leaves mid-round, a bot takes over their runner. If the host leaves, another player becomes host.

How it works: the server runs the rules and the bots at 60 Hz and sends compact binary snapshots 30 times a second. Each browser runs its own runner locally, so controls respond instantly, and draws everyone else 100 ms in the past so they move smoothly. Tags are claimed by the IT player's browser and checked by the server against where the target actually was, allowing for lag.

## Tests

```bash
npm test          # physics checks, then bot-only rounds on every arena and skill level
npm run test:net  # starts a server and plays rooms through real Socket.IO clients
```

## Project layout

```
server.js            Express + Socket.IO: rooms, server-side bots, snapshots, tag checks, LAN QR
public/shared/       Code the server and browser share: constants, arenas, collision world,
                     character physics, nav graph, bot brains, match rules
public/js/render/    three.js: stage and lighting, arena meshes and themes, characters, particles
public/js/game/      Input (keys, touch, gamepad), follow camera, solo session, online session
public/js/ui/        HUD and menus
public/js/main.js    Starts everything and switches between home, solo, lobby and results
public/vendor/       three.js bundled for the browser (rebuild with npm run vendor)
scripts/             Tests, the three.js bundler and the icon generator
```

## Limits

- **Players can cheat.** Each browser reports its own position. The server keeps positions inside the arena and rate-limits updates, but doesn't check how fast anyone moves, so a modified browser could teleport. Fine among friends, not for public matchmaking.
- Rooms live in server memory: restarting the server ends every room.
- Internet play needs a Node host that keeps WebSocket connections open (a VPS, Render, Railway or Fly.io). Serverless platforms such as Vercel functions can't run this Socket.IO server.
- Tested in desktop Chrome and in Chrome's phone emulation, not yet on real phones. iPhones can't go fullscreen from a web page, so Safari's bars stay visible.
