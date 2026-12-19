# North India Highway Drive

A browser-based 3D driving experience across North India: Gurugram, Delhi,
Chandigarh, Amritsar, Jaipur, Shimla, Manali, Rishikesh, Nainital, Leh and more,
built with XR Blocks, Three.js and vanilla TypeScript.

## Features

- Cockpit HUD with analog + digital clusters, brake-thermal gauges, stereo and
  voice controls, wipers and turn indicators.
- Four selectable vehicles (touring SUV, hatchback, mountain 4x4, adventure
  bike), each with its own interior profile.
- Pan-North India route planner over 26 cities with real coordinates and
  surveyed elevations, plus an integrated one-network map and elevation profile.
- Real OSM/OSRM road geometry and Open-Meteo elevations when the backend is
  running, with a fully offline planner fallback.
- Golden-hour Himalayan lighting, haze-layered ridge panoramas, biome-zoned
  vegetation and terrain derived from the real North India elevation field.

## Run locally

The app needs its Express backend (routing, weather, AI) so use the app server,
not a static preview:

```bash
cd delhi-india-game
npm install
npm run dev        # http://localhost:3000
```

`npm run preview` also runs the app server; `npm run preview:static` is the
plain Vite static preview (no API routes).

## Environment

Copy `delhi-india-game/.env.example` to `delhi-india-game/.env` and fill in the
keys you have. `.env*` is gitignored - never commit real secrets.

- `GEMINI_API_KEY`, `OPENAI_API_KEY`, `MISTRAL_API_KEY`, `OPENROUTER_API_KEY`
- `VITE_GOOGLE_MAPS_API_KEY` (optional; OpenStreetMap fallback is used without it)
- `OSRM_BASE_URL` (optional; defaults to the public OSRM server)

## Deployment

The Vercel project is `ncr-to-kasauli` (linked in `delhi-india-game/.vercel/`).

```bash
cd delhi-india-game
vercel --prod
```

Every future change is committed to Git and deployed to that same Vercel
project, so the app stays on one URL instead of per-drive builds.

## Verification

```bash
cd delhi-india-game
npm run lint       # tsc --noEmit
npm test           # node test runner over src/**/*.test.ts
npm run build      # production bundle
```
