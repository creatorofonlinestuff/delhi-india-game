# AGENTS.md — NCR to Kasauli 3D Driving Simulation

The active web application project lives in [`delhi-india-game/`](./delhi-india-game/).
See [`delhi-india-game/AGENTS.md`](./delhi-india-game/AGENTS.md) for the complete architecture map, coordinate conventions, physics constants, and strict engineering rules.

## Module Blueprints

Code-complete design documents live in [`docs/modules/`](./docs/modules/README.md).
Read the matching blueprint before changing a subsystem:

- [`01-bishop-splines-and-corridors.md`](./docs/modules/01-bishop-splines-and-corridors.md) — rotation-minimising frames, clothoid banking, tunnels, corridor clearance, canonical city stitching.
- [`02-procedural-terrain-and-glsl-shaders.md`](./docs/modules/02-procedural-terrain-and-glsl-shaders.md) — ridged fBm, stream-power erosion, Rayleigh-Mie sky, monsoon asphalt, Poisson foliage.
- [`03-adaptive-pid-gpu-governor.md`](./docs/modules/03-adaptive-pid-gpu-governor.md) — hardware probe and 3-tier EMA + PID render scaler.
- [`04-hjb-optimal-control-and-lwr-traffic.md`](./docs/modules/04-hjb-optimal-control-and-lwr-traffic.md) — HJB speed/brake-thermal policy and Godunov LWR traffic with toll queues.
- [`05-tdch-routing-pomdp-and-morse.md`](./docs/modules/05-tdch-routing-pomdp-and-morse.md) — time-dependent Pareto CH, 128-particle POMDP belief, Morse-Smale + Elias-Fano compression.
- [`06-offline-expedition-sync-and-hud.md`](./docs/modules/06-offline-expedition-sync-and-hud.md) — IndexedDB + localStorage Delta-CRDT saves and the responsive expedition HUD.

Shared 3-vector primitives now live in
`delhi-india-game/src/lib/math/vec3.ts`; graphics modules must not depend on each
other for basic math.
