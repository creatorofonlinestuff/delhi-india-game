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
- `src/world/weatherState.ts` — Geofenced micro-climate resolver (`Haryana Plains`, `Chandigarh Foothills`, `Kasauli Hills 500m → 40m fog`), sky dome themes, and Google polyline decoder.
- `src/world/environment.ts` & `src/world/materials.ts` — Biome-zoned foliage (0 pines below 800 m; Kikar/Neem in Haryana; Banyan/Peepal/Ashoka in Chandigarh; Chir Pine/Deodar >= 800 m), volumetric fog/mist/rain/heat-shimmer, and reflective wet-asphalt shaders.
- `src/sim/` — `vehiclePhysics.ts`, `headlightRig.ts` (terrain-stabilized wide low/high beam), `turnNotifications.ts`, `gpsEventEmitter.ts` (800m/200m Web Speech exit guidance).
- `src/ui/` — `gameHud.ts`, `hudLogic.ts`, `elevationProfile.ts` (D3 0–465 km chart highlighting Dharampur incline), `upcomingMinimap.ts`, `googleMapPanel.ts`.
- `src/audio/soundEngine.ts` — Procedural Web Audio engine, spatial biome ambience, rain/mist/wind crossfades, and FM radio.

## Verification Commands
- `npx --yes tsx --test src/**/*.test.ts` — Unit tests for physics, geofenced weather, GPS alerts, elevation profile, and HUD logic.
- `npm run lint` (`tsc --noEmit`) — Strict TypeScript check.
- `npm run build` (`vite build`) — Production bundle check.

## Deployment
- Vercel project: `ncr-to-kasauli` (org `garvitshimla12-6399s-projects`), linked via `delhi-india-game/.vercel/project.json`.
- Deploy: `cd delhi-india-game; vercel --prod`.
- Serverless entry: `api/index.ts` exports `createApp()` from `server.ts`; `vercel.json` rewrites all traffic to it and bundles `dist/**`.
- Environment variable names live in `.env.example`; set real values locally in `.env` and on Vercel with `vercel env add <NAME>`. Never commit secrets.
- Commit every milestone to Git before deploying so the Vercel build always matches a known-good revision.
