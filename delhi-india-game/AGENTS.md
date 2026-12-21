# AGENTS.md — NCR-to-Kasauli 3D / WebXR Driving Simulator

## Framework & Runtime Rules
- **XR Blocks + Vanilla TypeScript** (`xrblocks`, `three`, `d3`, `@googlemaps/js-api-loader`). **Do NOT add React or `.tsx` files.**
- Simulation entry point: `src/index.ts` -> mounts `DriveSimulation` extending `xb.Script` (`src/game/DriveSimulation.ts`).
- Dev & production server: `npm run dev` / `npm start` runs `node server.ts` on `0.0.0.0:3000` (Express + Vite middleware in dev, `dist/` static in production).

## Coordinate System & Physics Conventions
- **World axes (`Three.js` right-handed Y-up)**:
  - `-Z` = Northbound toward Chandigarh / Kasauli / Narkanda.
  - `+X` = East.
  - `+Y` = Elevation ASL (`0` = Gurugram origin `225 m` ASL; scales upward through Shivalik foothills to Kasauli `1,560 m` ASL).
- **Fixed / clamped delta-time**: Physics steps clamp `rawDt` (`Math.min(rawDt, 0.05)`) in `src/game/DriveSimulation.ts` and `src/sim/vehiclePhysics.ts` to prevent tab-switch spikes or terrain tunneling.
- **No `backdrop-filter`** anywhere in `src/index.css` to keep software WebGL and XR rendering smooth.

## Key Module Map
- `server.ts` — Express + Vite server, `/api/weather/live`, `/api/maps/shivalik-topo`, `/api/maps/route-corridor`, `/api/maps/static-nh5`, `/api/ai/copilot`.
- `src/world/routeGraph.ts` — Multi-segment NCR → KMP → NE-5/NH-152D → Chandigarh → NH-5 Dharampur → Kumarhatti → Tata Myst → Narkanda road network, drivable cloverleaf/trumpet interchanges, and GPS interpolation.
- `src/world/unifiedRouteMap.ts` — Resolves Pan-North city requests (Gurugram, Delhi, Chandigarh, Kasauli, Shimla, Narkanda, Rampur, Amritsar, Dehradun) onto the one detailed `RouteNetwork`, so selecting Shimla no longer disposes the Kasauli world and rebuilds four coarse legs.
- `src/graphics/adaptiveGovernor.ts` — Boot hardware probe (unmasked WebGL renderer, logical cores, device memory) plus an EMA + damped-PID frame governor that scales device pixel ratio, terrain detail, shader octaves and foliage budgets across three GPU tiers. The Expedition HUD's Quality tab exposes Auto PID / Tier 1–3 and a live FPS pill.
- `src/world/weatherState.ts` — Geofenced micro-climate resolver (`Haryana Plains`, `Chandigarh Foothills`, `Kasauli Hills 500m → 40m fog`), sky dome themes, and Google polyline decoder.
- `src/world/environment.ts` & `src/world/materials.ts` — Biome-zoned foliage (0 pines below 800 m; Kikar/Neem in Haryana; Banyan/Peepal/Ashoka in Chandigarh; Chir Pine/Deodar >= 800 m), volumetric fog/mist/rain/heat-shimmer, and reflective wet-asphalt shaders.
- `src/sim/` — `vehiclePhysics.ts`, `headlightRig.ts` (terrain-stabilized wide low/high beam), `turnNotifications.ts`, `gpsEventEmitter.ts` (800m/200m Web Speech exit guidance), `telemetryCommitments.ts` (Ristretto255 Pedersen replay commitments, X448 + HKDF-SHA256 + ChaCha20-Poly1305 envelopes).
- `src/ui/` — `gameHud.ts`, `hudLogic.ts`, `elevationProfile.ts` (D3 0–465 km chart highlighting Dharampur incline), `upcomingMinimap.ts`, `googleMapPanel.ts`, `garageDrawer.ts` (showroom + route selector), `motorsportTelemetryHud.ts` (friction circle, 4-wheel slip, thermal, altitude/grade, SSD), `telemetryLogic.ts`, `lucideIcons.ts`.
- `src/world/junctionContinuity.ts` — C² quintic-Hermite junction frames and clothoid curvature ramps for the Pan-North mesh.
- `src/audio/soundEngine.ts` — Procedural Web Audio engine, spatial biome ambience, rain/mist/wind crossfades, and FM radio.

## Module Blueprints
- Repository-level, code-complete design docs live in [`../docs/modules/`](../docs/modules/README.md): Bishop corridors, terrain/GLSL, PID governor, HJB/LWR, TDCH/POMDP/Morse and offline sync/HUD. Read the matching blueprint before changing a subsystem.
- Shared vector primitives live in `src/lib/math/vec3.ts`; graphics modules must not import each other for basic math.

## HUD Shortcuts
- `` ` `` toggles the Motorsport Telemetry HUD; `⇧G` opens the Garage & Route showroom drawer.

## Verification Commands
- `npx --yes tsx --test src/**/*.test.ts` — Unit tests for physics, geofenced weather, GPS alerts, elevation profile, HUD logic, telemetry commitments and junction continuity.
- `npm run lint` (`tsc --noEmit`) — Strict TypeScript check.
- `npm run build` (`vite build`) — Production bundle check.
- `node scripts/visual-audit.mjs` against `npm run dev` — Playwright screenshots at 1440×900 and 390×844 into `docs/visual-audit/`.

## Deployment
- Vercel project: `ncr-to-kasauli` (org `garvitshimla12-6399s-projects`), linked via `delhi-india-game/.vercel/project.json`.
- Deploy: `cd delhi-india-game; vercel --prod`.
- Serverless entry: `api/index.ts` exports `createApp()` from `server.ts`; `vercel.json` rewrites all traffic to it and bundles `dist/**`.
- Environment variable names live in `.env.example`; set real values locally in `.env` and on Vercel with `vercel env add <NAME>`. Never commit secrets.
- Commit every milestone to Git before deploying so the Vercel build always matches a known-good revision.
