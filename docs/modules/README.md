# Module Blueprints

Six self-contained, code-complete blueprints for the systems that make up the
NCR → Kasauli expedition driving simulator. Each document follows the same
contract so a module can be read, ported or reviewed in isolation:

1. **Purpose & Gameplay/System Problem Solved**
2. **Architecture & Data Flow Diagram**
3. **Public TypeScript Interfaces & Governing Equations**
4. **Core Reference Implementation Code** (production TypeScript and GLSL)
5. **Failure Modes, Fallbacks & Test Invariants** (exact Vitest assertions)

## Index

| # | Blueprint | Primary source modules |
| --- | --- | --- |
| 01 | [Bishop Splines & Road Corridors](./01-bishop-splines-and-corridors.md) | `src/graphics/bishopRoadMesh.ts`, `src/world/bishopRoadMesh.ts`, `src/world/junctionContinuity.ts`, `src/world/routeGraph.ts`, `src/world/panNorthIndiaRoute.ts` |
| 02 | [Procedural Terrain & GLSL Shaders](./02-procedural-terrain-and-glsl-shaders.md) | `src/graphics/ridgedErosionTerrain.ts`, `src/graphics/atmosphericSkyShader.ts`, `src/graphics/monsoonAsphaltShader.ts`, `src/graphics/poissonFoliageInstancer.ts` |
| 03 | [Adaptive PID GPU Governor](./03-adaptive-pid-gpu-governor.md) | `src/graphics/adaptiveGovernor.ts` |
| 04 | [HJB Optimal Control & LWR Traffic](./04-hjb-optimal-control-and-lwr-traffic.md) | `src/lib/math/hjbControl.ts`, `src/lib/math/lwrTraffic.ts` |
| 05 | [TDCH Routing, POMDP & Morse](./05-tdch-routing-pomdp-and-morse.md) | `src/lib/math/tdchRouter.ts`, `src/lib/math/pomdpFilter.ts`, `src/lib/math/morseCompression.ts` |
| 06 | [Offline Expedition Sync & HUD](./06-offline-expedition-sync-and-hud.md) | `src/lib/sync/expeditionStore.ts`, `src/ui/expeditionHud.ts`, `src/ui/expeditionHud.css` |

## Conventions

- **World frame:** Three.js right-handed, Y-up. `-Z` is northbound toward
  Chandigarh / Kasauli / Narkanda, `+X` is east, `+Y` is elevation above the
  Gurugram origin (225 m ASL). All modules consume and emit this one frame.
- **Determinism:** every stochastic system is driven by an explicit seeded PRNG
  (`mulberry32`, `splitmix64`). No module calls `Math.random()`.
- **Purity:** CPU reference functions are DOM-free and side-effect free so they
  can be tested under `node --test`; Three.js objects are only constructed in
  the thin `create*` adapters.
- **No React:** the project is vanilla TypeScript + XR Blocks. "shadcn-inspired"
  in blueprint 06 means design tokens and DOM patterns, never `.tsx` files.
- **Tests:** the shipped suite uses `node:test` + `node:assert/strict`
  (`npm test`). The Vitest assertions in section 5 are the executable contract
  for porting a module to a Vitest harness; they are semantically identical.
