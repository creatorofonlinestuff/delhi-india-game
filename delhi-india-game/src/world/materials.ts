import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { HillVisibilityMode, LiveWeatherOverride, TimeOfDayMode, WeatherMode } from '../sim/vehiclePhysics';
import {
  AtmosphereSolution,
  solveAtmosphereState,
} from './atmosphereSolver';
import {
  AtmosphericSkyUniforms,
  attachDappledPineShadowShader,
  attachHeightFogShader,
  attachTerrainDetailAndFogShader,
  createAtmosphericSkyMaterial,
  createHeightFogUniforms,
  createRealisticWaterMaterial,
  DappleShadowUniforms,
  HeightFogUniforms,
} from './skyDomeShader';
import { GeofencedMicroClimate } from './weatherState';

export type RoadSurfaceVariant = 'expressway' | 'gt_road' | 'urban' | 'hill' | 'loop_ramp' | 'exit_slip';

export interface MaterialLibrary {
  asphaltExpressway: THREE.MeshStandardMaterial;
  asphaltGtRoad: THREE.MeshStandardMaterial;
  asphaltUrban: THREE.MeshStandardMaterial;
  asphaltHill: THREE.MeshStandardMaterial;
  asphaltLoopRamp: THREE.MeshStandardMaterial;
  asphaltExitSlip: THREE.MeshStandardMaterial;
  concreteViaduct: THREE.MeshStandardMaterial;
  njBarrier: THREE.MeshStandardMaterial;
  bwBarrierMat: THREE.MeshStandardMaterial;
  ybBarrierMat: THREE.MeshStandardMaterial;
  pierBumperMat: THREE.MeshStandardMaterial;
  steelGuardrail: THREE.MeshStandardMaterial;
  acousticBarrierMat: THREE.MeshStandardMaterial;
  whitePedestrianRailMat: THREE.MeshStandardMaterial;
  yellowBlackHoopRailMat: THREE.MeshStandardMaterial;
  silverPipeRailMat: THREE.MeshStandardMaterial;
  greenAntiGlareMat: THREE.MeshStandardMaterial;
  flyoverGreenWhitePanelMat: THREE.MeshStandardMaterial;
  chdGreenFenceMat: THREE.MeshStandardMaterial;
  chdCorrugatedFenceMat: THREE.MeshStandardMaterial;
  chdBrickWallMat: THREE.MeshStandardMaterial;
  roadworkOrangeMat: THREE.MeshStandardMaterial;
  shoulderCurb: THREE.MeshStandardMaterial;
  chandigarhSandstone: THREE.MeshStandardMaterial;
  chdBrickPathMat: THREE.MeshStandardMaterial;
  stoneRetainingMat: THREE.MeshStandardMaterial;
  speedBreaker: THREE.MeshStandardMaterial;
  terrainPlains: THREE.MeshStandardMaterial;
  terrainHills: THREE.MeshStandardMaterial;
  snowPeak: THREE.MeshStandardMaterial;
  whiteFacade: THREE.MeshStandardMaterial;
  buildingGlassMat: THREE.MeshStandardMaterial;
  buildingApartmentMat: THREE.MeshStandardMaterial;
  buildingChandigarhMat: THREE.MeshStandardMaterial;
  buildingCommercialMat: THREE.MeshStandardMaterial;
  darkGlass: THREE.MeshPhysicalMaterial;
  brushedSteel: THREE.MeshPhysicalMaterial;
  warmTimber: THREE.MeshStandardMaterial;
  stoneWall: THREE.MeshStandardMaterial;
  terracottaRoof: THREE.MeshStandardMaterial;
  dhabaGlow: THREE.MeshStandardMaterial;
  streamWater: THREE.ShaderMaterial;
  streamUniforms: { uTime: { value: number } };
  pineFoliageMat: THREE.MeshStandardMaterial;
  deodarFoliageMat: THREE.MeshStandardMaterial;
  pineTrunkMat: THREE.MeshStandardMaterial;
  chdWhitewashedTrunkMat: THREE.MeshStandardMaterial;
  broadleafFoliageMat: THREE.MeshStandardMaterial;
  pinkBlossomFoliageMat: THREE.MeshStandardMaterial;
  eucalyptusFoliageMat: THREE.MeshStandardMaterial;
  eucalyptusTrunkMat: THREE.MeshStandardMaterial;
  kikarFoliageMat: THREE.MeshStandardMaterial;
  medianPlanterMat: THREE.MeshStandardMaterial;
  bougainvilleaBloomMat: THREE.MeshStandardMaterial;
  shivalikShrubMat: THREE.MeshStandardMaterial;
  orchardFoliageMat: THREE.MeshStandardMaterial;
  cypressTopiaryMat: THREE.MeshStandardMaterial;
  signalYellowMat: THREE.MeshStandardMaterial;
  lampLedCoolMat: THREE.MeshStandardMaterial;
  lampWhiteConeMat: THREE.MeshBasicMaterial;
  lampSodiumWarmMat: THREE.MeshStandardMaterial;
  lampAmberConeMat: THREE.MeshBasicMaterial;
  lampChdWarmMat: THREE.MeshStandardMaterial;
  catEyeYellow: THREE.MeshStandardMaterial;
  chevronMat: THREE.MeshStandardMaterial;
  contactShadowMat: THREE.MeshBasicMaterial;
  skyDomeMat: THREE.ShaderMaterial;
  skyDomeUniforms: AtmosphericSkyUniforms;
  heightFogUniforms: HeightFogUniforms;
  dappleUniforms: DappleShadowUniforms;
  nightSignEmissives: THREE.MeshStandardMaterial[];
  registerNightSign: (mat: THREE.MeshStandardMaterial, tex: THREE.Texture) => THREE.MeshStandardMaterial;
  dispose: () => void;
}

export interface LightingResult {
  exposure: number;
  headlightsOn: boolean;
  atmosphere: AtmosphereSolution;
}

function makeNoiseBumpTexture(size = 256, contrast = 42): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.floor(128 + (rand() - 0.5) * contrast * 2);
    img.data[i] = v;
    img.data[i + 1] = v;
    img.data[i + 2] = v;
    img.data[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

/**
 * Generates a linear tangent-space normal map from a procedural grayscale heightfield (Sobel filter).
 */
function makeNormalTextureFromHeight(
  size: number,
  strength: number,
  sampleHeight: (x: number, y: number) => number,
  repeatX = 1,
  repeatY = 1
): THREE.CanvasTexture {
  const heights = new Float32Array(size * size);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      heights[y * size + x] = sampleHeight(x / size, y / size);
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);

  const at = (ix: number, iy: number) => {
    const wx = ((ix % size) + size) % size;
    const wy = ((iy % size) + size) % size;
    return heights[wy * size + wx];
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const tl = at(x - 1, y - 1);
      const t = at(x, y - 1);
      const tr = at(x + 1, y - 1);
      const l = at(x - 1, y);
      const r = at(x + 1, y);
      const bl = at(x - 1, y + 1);
      const b = at(x, y + 1);
      const br = at(x + 1, y + 1);

      const dX = (tr + 2 * r + br - (tl + 2 * l + bl)) * strength;
      const dY = (bl + 2 * b + br - (tl + 2 * t + tr)) * strength;
      const nz = 1.0;
      const len = Math.hypot(-dX, -dY, nz) || 1;
      const nx = -dX / len;
      const ny = -dY / len;
      const iz = nz / len;

      const idx = (y * size + x) * 4;
      img.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      img.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      img.data[idx + 2] = Math.round((iz * 0.5 + 0.5) * 255);
      img.data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  // Linear NoColorSpace for tangent-space normal maps per Three.js guidelines
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  return tex;
}

/**
 * Organic North-Indian alluvial plains terrain (Haryana / Punjab satellite look):
 * irregular crop polygons, mustard blooms, alluvial soil belts, and hedgerow borders.
 */
export function makeOrganicFarmlandTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#6c6f52';
  ctx.fillRect(0, 0, size, size);

  let seed = 9021;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tones = [
    '#5e7a42',
    '#74884c',
    '#858e52',
    '#a39c4d',
    '#c7b53b',
    '#587044',
    '#49663b',
    '#7d704c',
  ];

  for (let i = 0; i < 190; i++) {
    const px = rand() * size;
    const py = rand() * size;
    const rx = 44 + rand() * 115;
    const ry = 36 + rand() * 98;
    const rot = (rand() - 0.5) * 0.65;
    const col = tones[Math.floor(rand() * tones.length)];
    const sides = 5 + Math.floor(rand() * 3);
    const verts: Array<[number, number]> = [];
    for (let v = 0; v < sides; v++) {
      const a = (v / sides) * Math.PI * 2 + (rand() - 0.5) * 0.35;
      const radScale = 0.72 + rand() * 0.45;
      verts.push([Math.cos(a) * rx * radScale, Math.sin(a) * ry * radScale]);
    }
    const drawFurrows = rand() > 0.35;
    const patchAlpha = 0.72 + rand() * 0.24;

    for (const ox of [-size, 0, size]) {
      for (const oy of [-size, 0, size]) {
        if (px + ox < -220 || px + ox > size + 220) continue;
        if (py + oy < -220 || py + oy > size + 220) continue;
        ctx.save();
        ctx.translate(px + ox, py + oy);
        ctx.rotate(rot);
        ctx.beginPath();
        verts.forEach(([vx, vy], idx) => {
          if (idx === 0) ctx.moveTo(vx, vy);
          else ctx.lineTo(vx, vy);
        });
        ctx.closePath();
        ctx.fillStyle = col;
        ctx.globalAlpha = patchAlpha;
        ctx.fill();

        if (drawFurrows) {
          ctx.save();
          ctx.clip();
          ctx.strokeStyle = 'rgba(28, 42, 18, 0.16)';
          ctx.lineWidth = 1.5;
          for (let fy = -ry * 1.1; fy <= ry * 1.1; fy += 9) {
            ctx.beginPath();
            ctx.moveTo(-rx * 1.2, fy);
            ctx.lineTo(rx * 1.2, fy);
            ctx.stroke();
          }
          ctx.restore();
        }

        ctx.strokeStyle = 'rgba(34, 52, 24, 0.42)';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  for (let i = 0; i < 900; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 6 + rand() * 24;
    ctx.fillStyle =
      rand() > 0.45 ? 'rgba(32, 48, 22, 0.14)' : 'rgba(138, 130, 82, 0.12)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 14000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle =
      rand() > 0.5 ? 'rgba(20, 32, 16, 0.16)' : 'rgba(175, 178, 120, 0.12)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(60, 108);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Shivalik mountain rock strata, slate shale, pine-needle floor & mossy cliff grain
 */
export function makeShivalikMountainTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  // Rich dewy moss-and-slate Himalayan forest floor base (matches lush Himachal hills)
  ctx.fillStyle = '#536f45';
  ctx.fillRect(0, 0, size, size);

  let seed = 4409;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Shivalik sandstone/shale strata seams blended with emerald moss pockets
  for (let y = -120; y < size + 120; y += 12) {
    const shade = Math.floor(86 + rand() * 52);
    ctx.strokeStyle =
      rand() > 0.35
        ? `rgba(${shade - 18}, ${shade + 14}, ${shade - 24}, 0.34)`
        : `rgba(${shade}, ${shade - 2}, ${shade - 12}, 0.32)`;
    ctx.lineWidth = 4 + rand() * 8;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(
      size * 0.33,
      y + (rand() - 0.5) * 32,
      size * 0.66,
      y + (rand() - 0.5) * 32,
      size,
      y + (rand() - 0.5) * 18
    );
    ctx.stroke();
  }

  for (let i = 0; i < 1650; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 8 + rand() * 34;
    ctx.fillStyle =
      rand() > 0.28
        ? 'rgba(54, 82, 44, 0.30)'
        : 'rgba(96, 88, 70, 0.24)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  for (let i = 0; i < 22000; i++) {
    const x = rand() * size;
    const y = rand() * size;
    ctx.fillStyle =
      rand() > 0.42 ? 'rgba(26, 48, 24, 0.24)' : 'rgba(122, 132, 92, 0.20)';
    ctx.fillRect(x, y, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(36, 36);
  tex.anisotropy = anisotropy;
  return tex;
}

function makeBuildingFacadeTexture(
  kind: 'glass' | 'apartment' | 'chandigarh' | 'commercial',
  anisotropy: number
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  let seed = kind === 'glass' ? 11 : kind === 'apartment' ? 22 : kind === 'chandigarh' ? 33 : 44;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  if (kind === 'glass') {
    const grad = ctx.createLinearGradient(0, 0, 0, size);
    grad.addColorStop(0, '#476985');
    grad.addColorStop(0.45, '#2b4560');
    grad.addColorStop(1, '#18283a');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, size, size);

    const sheen = ctx.createLinearGradient(0, 0, size, size);
    sheen.addColorStop(0, 'rgba(219, 234, 254, 0.22)');
    sheen.addColorStop(0.5, 'rgba(148, 163, 184, 0.06)');
    sheen.addColorStop(1, 'rgba(226, 232, 240, 0.16)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, 0, size, size);

    const cols = 12;
    const rows = 18;
    const cw = size / cols;
    const ch = size / rows;
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, r * ch, size, 6);
      ctx.fillStyle = '#64748b';
      ctx.fillRect(0, r * ch + 6, size, 1.5);
      for (let c = 0; c < cols; c++) {
        const v = rand();
        ctx.fillStyle =
          v > 0.88
            ? 'rgba(254, 243, 199, 0.34)'
            : v > 0.55
              ? 'rgba(147, 197, 253, 0.22)'
              : 'rgba(15, 23, 42, 0.28)';
        ctx.fillRect(c * cw + 2, r * ch + 8, cw - 4, ch - 9);
      }
    }
    ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
    for (let c = 0; c <= cols; c++) {
      ctx.fillRect(c * cw - 1, 0, 2, size);
    }
  } else if (kind === 'apartment') {
    ctx.fillStyle = '#dcd6cc';
    ctx.fillRect(0, 0, size, size);
    const cols = 8;
    const rows = 14;
    const cw = size / cols;
    const ch = size / rows;
    for (let r = 0; r < rows; r++) {
      ctx.fillStyle = '#e7e5e4';
      ctx.fillRect(0, r * ch, size, 6);
      for (let c = 0; c < cols; c++) {
        const x = c * cw + 6;
        const y = r * ch + 8;
        const w = cw - 12;
        const h = ch - 11;
        ctx.fillStyle = rand() > 0.82 ? '#fef3c7' : '#263140';
        ctx.fillRect(x, y, w, h);
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
        ctx.fillRect(x - 2, y + h * 0.58, w + 4, 4);
      }
    }
  } else if (kind === 'chandigarh') {
    ctx.fillStyle = '#b4b8bd';
    ctx.fillRect(0, 0, size, size);
    for (let i = 0; i < 4000; i++) {
      ctx.fillStyle = rand() > 0.5 ? 'rgba(60,65,72,0.12)' : 'rgba(240,242,245,0.1)';
      ctx.fillRect(rand() * size, rand() * size, 3, 2);
    }
    const cols = 8;
    const rows = 8;
    const cw = size / cols;
    const ch = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const x = c * cw + 6;
        const y = r * ch + 8;
        ctx.fillStyle = '#27303f';
        ctx.fillRect(x, y, cw - 12, ch - 14);
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(x + cw * 0.36, y, 4, ch - 14);
        ctx.fillStyle = '#9a4a36';
        ctx.fillRect(x - 2, y + ch - 16, cw - 8, 5);
      }
    }
  } else {
    ctx.fillStyle = '#d6cfc4';
    ctx.fillRect(0, 0, size, size);
    const cols = 6;
    const rows = 8;
    const cw = size / cols;
    const ch = size / rows;
    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const isGround = r === rows - 1;
        ctx.fillStyle = isGround
          ? '#334155'
          : rand() > 0.6
            ? '#38bdf8'
            : '#1e293b';
        ctx.fillRect(c * cw + 8, r * ch + 10, cw - 16, ch - 16);
      }
      if (r === rows - 2) {
        ctx.fillStyle = '#b91c1c';
        ctx.fillRect(0, (r + 1) * ch - 6, size, 10);
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function makePineBoughTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1f4424';
  ctx.fillRect(0, 0, size, size);
  let seed = 3141;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const dx = (rand() - 0.5) * 14;
    const dy = 4 + rand() * 12;
    ctx.strokeStyle = rand() > 0.45 ? '#2f5f32' : '#143118';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + dx, y + dy);
    ctx.stroke();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * 512x512 alpha-cutout feathery Himalayan Chir Pine (Pinus roxburghii) bough texture:
 * branching twigs + tufted olive-emerald needle clusters with natural sky cutouts.
 */
function makeChirPineFoliageCutoutTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 5507;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Secondary woody twigs radiating outward from base/center
  ctx.strokeStyle = '#5c3c28';
  ctx.lineWidth = 6;
  ctx.lineCap = 'round';
  const branchAngles = [-0.85, -0.42, 0, 0.42, 0.85];
  const tuftCenters: Array<{ x: number; y: number; r: number }> = [];

  for (const ang of branchAngles) {
    const bx = size * 0.5 + Math.sin(ang) * 135;
    const by = size * 0.72 - Math.cos(ang) * 185;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.9);
    ctx.quadraticCurveTo(
      size * 0.5 + Math.sin(ang) * 65,
      size * 0.65,
      bx,
      by
    );
    ctx.stroke();

    tuftCenters.push({ x: bx, y: by, r: 92 });
    tuftCenters.push({
      x: (size * 0.5 + bx) * 0.5 + (rand() - 0.5) * 44,
      y: (size * 0.78 + by) * 0.5,
      r: 82,
    });
  }
  tuftCenters.push({ x: size * 0.5, y: size * 0.34, r: 108 });
  tuftCenters.push({ x: size * 0.3, y: size * 0.48, r: 82 });
  tuftCenters.push({ x: size * 0.7, y: size * 0.48, r: 82 });

  const needlePalette = ['#1d4f28', '#276632', '#357e3a', '#489444', '#163d1e', '#5ca84c', '#6fb856'];
  for (const tuft of tuftCenters) {
    // Dense feathery Chir/Deodar needle fan sprays with fresh dewy emerald tips
    for (let i = 0; i < 480; i++) {
      const a = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.72) * tuft.r;
      const sx = tuft.x + Math.cos(a) * dist * 0.55;
      const sy = tuft.y + Math.sin(a) * dist * 0.55;
      const len = 18 + rand() * 40;
      const needleAng = a + (rand() - 0.5) * 0.55;
      ctx.strokeStyle = needlePalette[Math.floor(rand() * needlePalette.length)];
      ctx.lineWidth = 1.6 + rand() * 1.9;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(needleAng) * len, sy + Math.sin(needleAng) * len);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * 512x512 alpha-cutout Himalayan Deodar Cedar (Cedrus deodara) bough texture:
 * horizontal drooping tiers of deep blue-green cedar needles with crisp sky cutouts.
 */
function makeDeodarCutoutTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 6613;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  ctx.strokeStyle = '#483124';
  ctx.lineWidth = 7;
  ctx.lineCap = 'round';
  const tierY = [size * 0.28, size * 0.5, size * 0.72];
  const tuftCenters: Array<{ x: number; y: number; rx: number; ry: number }> = [];

  for (let t = 0; t < tierY.length; t++) {
    const ty = tierY[t];
    const span = 120 + t * 44;
    ctx.beginPath();
    ctx.moveTo(size * 0.5, ty - 14);
    ctx.quadraticCurveTo(size * 0.5 - span * 0.55, ty - 4, size * 0.5 - span, ty + 24);
    ctx.moveTo(size * 0.5, ty - 14);
    ctx.quadraticCurveTo(size * 0.5 + span * 0.55, ty - 4, size * 0.5 + span, ty + 24);
    ctx.stroke();

    tuftCenters.push({ x: size * 0.5, y: ty - 6, rx: 95 + t * 24, ry: 44 });
    tuftCenters.push({ x: size * 0.5 - span * 0.62, y: ty + 10, rx: 78, ry: 38 });
    tuftCenters.push({ x: size * 0.5 + span * 0.62, y: ty + 10, rx: 78, ry: 38 });
  }

  const deodarPalette = ['#15382a', '#1b4735', '#235941', '#2c6b4d', '#377a58', '#112c21'];
  for (const tuft of tuftCenters) {
    for (let i = 0; i < 420; i++) {
      const a = rand() * Math.PI * 2;
      const dist = Math.pow(rand(), 0.68);
      const sx = tuft.x + Math.cos(a) * dist * tuft.rx * 0.68;
      const sy = tuft.y + Math.sin(a) * dist * tuft.ry * 0.68;
      const len = 14 + rand() * 30;
      const needleAng = Math.PI * 0.5 + (rand() - 0.5) * 1.45;
      ctx.strokeStyle = deodarPalette[Math.floor(rand() * deodarPalette.length)];
      ctx.lineWidth = 1.5 + rand() * 1.7;
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(sx + Math.cos(needleAng) * len, sy + Math.sin(needleAng) * len);
      ctx.stroke();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Reddish-brown deeply fissured Pinus roxburghii (Chir pine) trunk bark texture
 */
function makePineBarkTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#5f3a27';
  ctx.fillRect(0, 0, size, size);

  let seed = 8831;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 180; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 4 + rand() * 10;
    const h = 24 + rand() * 58;
    ctx.fillStyle = rand() > 0.45 ? '#3a2216' : '#7b4d36';
    ctx.fillRect(x, y, w, h);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 4);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Black/white or Yellow/black striped NHAI/Chandigarh NJ concrete barrier & curb texture
 */
function makeStripedBarrierTexture(
  lightHex: string,
  darkHex: string,
  anisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const stripes = 8;
  const sw = w / stripes;
  for (let i = 0; i < stripes; i++) {
    ctx.fillStyle = i % 2 === 0 ? lightHex : darkHex;
    ctx.fillRect(i * sw, 0, sw + 1, h);
  }
  // Subtle concrete weathering speckles
  let seed = 919;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1600; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(0,0,0,0.08)' : 'rgba(255,255,255,0.07)';
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Chandigarh sector terracotta/brick interlocking footpath & cycle track paver texture
 */
function makeBrickPaverTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#9a4f3f';
  ctx.fillRect(0, 0, size, size);

  let seed = 4111;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const bw = 32;
  const bh = 16;
  for (let row = 0; row < size / bh; row++) {
    const offset = (row % 2) * (bw * 0.5);
    for (let col = -1; col <= size / bw; col++) {
      const shade = rand();
      ctx.fillStyle =
        shade > 0.65 ? '#a85a49' : shade > 0.3 ? '#934737' : '#7f3c2f';
      ctx.fillRect(col * bw + offset + 1, row * bh + 1, bw - 2, bh - 2);
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Himachal Dharampur / Tata Myst dry-stone retaining masonry wall texture
 */
export function makeDryStoneMasonryTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#47433b';
  ctx.fillRect(0, 0, size, size);

  let seed = 6173;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const tones = ['#7c7569', '#8b8374', '#6d675c', '#988b76', '#625e56', '#a39278'];
  const rows = 12;
  const rh = size / rows;
  for (let r = 0; r < rows; r++) {
    let x = -(rand() * 24);
    while (x < size) {
      const sw = 36 + rand() * 54;
      const sh = rh - 4 - rand() * 3;
      const y = r * rh + 2 + (rand() - 0.5) * 2;
      ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
      ctx.fillRect(x + 2, y, sw - 4, sh);
      ctx.strokeStyle = 'rgba(28, 25, 23, 0.55)';
      ctx.lineWidth = 2;
      ctx.strokeRect(x + 2, y, sw - 4, sh);
      x += sw;
    }
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(2, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Generates high-resolution 1024x1024 procedural asphalt textures tailored to each Indian road class:
 * - 'expressway': Dark Stone Matrix Asphalt (SMA), clean dual tire polish channels, crisp reflectors & rumble edges
 * - 'gt_road': Older NH-44 weathered bitumen with heavy truck wheel ruts, tar crack seams, & repair patches
 * - 'urban': Crisp Sector 17 / SPR urban boulevard with neat curb margins & high-contrast white dividers
 * - 'hill': Dark mountain chip-seal NH-5 / Kasauli asphalt with mossy/grit shoulders & solid/dashed yellow safety markings
 */
function makeRoadTexture(
  variant: RoadSurfaceVariant,
  anisotropy: number
): THREE.CanvasTexture {
  const w = 1024;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const baseColor =
    variant === 'expressway'
      ? '#1d2128'
      : variant === 'gt_road'
        ? '#31363e'
        : variant === 'urban'
          ? '#242932'
          : '#282d35';
  ctx.fillStyle = baseColor;
  ctx.fillRect(0, 0, w, h);

  let seed =
    variant === 'expressway'
      ? 101
      : variant === 'gt_road'
        ? 202
        : variant === 'urban'
          ? 303
          : 404;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Tire wear channels + subtle weathered repair patches & paved shoulder patina
  if (variant === 'expressway' || variant === 'urban') {
    ctx.fillStyle = 'rgba(9, 11, 15, 0.34)';
    for (const tx of [w * 0.17, w * 0.34, w * 0.66, w * 0.83]) {
      ctx.fillRect(tx - 28, 0, 56, h);
    }
    // Paved shoulder margin variation
    ctx.fillStyle = 'rgba(72, 76, 84, 0.22)';
    ctx.fillRect(0, 0, 36, h);
    ctx.fillRect(w - 36, 0, 36, h);
    // Localized asphalt repair patches so expressway/urban tarmac looks authentic, not flat
    const patchCount = variant === 'expressway' ? 8 : 6;
    for (let p = 0; p < patchCount; p++) {
      const px = 64 + rand() * (w - 140);
      const py = rand() * h;
      const pw = 30 + rand() * 72;
      const ph = 42 + rand() * 120;
      ctx.fillStyle =
        rand() > 0.45 ? 'rgba(16, 19, 24, 0.42)' : 'rgba(54, 59, 68, 0.26)';
      ctx.fillRect(px, py, pw, ph);
    }
    // Fine longitudinal tar joints
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.55)';
    ctx.lineWidth = 1.6;
    for (let c = 0; c < 6; c++) {
      let cx = 80 + rand() * (w - 160);
      let cy = rand() * h;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let s = 0; s < 4; s++) {
        cx += (rand() - 0.5) * 18;
        cy += 24 + rand() * 38;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  } else if (variant === 'gt_road') {
    // Deeper dual-truck tire polishing + dusty aggregate shoulders
    ctx.fillStyle = 'rgba(12, 14, 18, 0.42)';
    for (const tx of [w * 0.19, w * 0.34, w * 0.66, w * 0.81]) {
      ctx.fillRect(tx - 32, 0, 64, h);
    }
    // Dusty sandy shoulder gradient along GT Road edges
    const leftDust = ctx.createLinearGradient(0, 0, 72, 0);
    leftDust.addColorStop(0, 'rgba(138, 124, 96, 0.48)');
    leftDust.addColorStop(1, 'rgba(138, 124, 96, 0)');
    ctx.fillStyle = leftDust;
    ctx.fillRect(0, 0, 72, h);

    const rightDust = ctx.createLinearGradient(w - 72, 0, w, 0);
    rightDust.addColorStop(0, 'rgba(138, 124, 96, 0)');
    rightDust.addColorStop(1, 'rgba(138, 124, 96, 0.48)');
    ctx.fillStyle = rightDust;
    ctx.fillRect(w - 72, 0, 72, h);

    // Bitumen repair patches
    for (let p = 0; p < 12; p++) {
      const px = 70 + rand() * (w - 140);
      const py = rand() * h;
      const pw = 36 + rand() * 88;
      const ph = 45 + rand() * 140;
      ctx.fillStyle =
        rand() > 0.5 ? 'rgba(20, 23, 29, 0.55)' : 'rgba(56, 61, 70, 0.38)';
      ctx.fillRect(px, py, pw, ph);
    }

    // Irregular black tar-sealed hairline cracks
    ctx.strokeStyle = 'rgba(8, 10, 13, 0.82)';
    ctx.lineWidth = 2.4;
    for (let c = 0; c < 18; c++) {
      let cx = 60 + rand() * (w - 120);
      let cy = rand() * h;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let s = 0; s < 5; s++) {
        cx += (rand() - 0.5) * 44;
        cy += 18 + rand() * 36;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }
  } else {
    // Mountain highway wear tracks, patchy bitumen repairs & damp rock-grit edge patina
    ctx.fillStyle = 'rgba(10, 12, 16, 0.34)';
    ctx.fillRect(w * 0.27 - 36, 0, 72, h);
    ctx.fillRect(w * 0.73 - 36, 0, 72, h);

    // Patchy mountain bitumen repair overlays (matches real NH-5 / Kasauli climb)
    for (let p = 0; p < 10; p++) {
      const px = 85 + rand() * (w - 170);
      const py = rand() * h;
      const pw = 42 + rand() * 96;
      const ph = 48 + rand() * 140;
      ctx.fillStyle =
        rand() > 0.45 ? 'rgba(18, 21, 27, 0.52)' : 'rgba(60, 65, 74, 0.34)';
      ctx.fillRect(px, py, pw, ph);
    }

    // Damp emerald moss & mountain grit edge patina along NH-5 / Kasauli hill shoulders
    const leftMoss = ctx.createLinearGradient(0, 0, 74, 0);
    leftMoss.addColorStop(0, 'rgba(54, 96, 48, 0.58)');
    leftMoss.addColorStop(1, 'rgba(54, 96, 48, 0)');
    ctx.fillStyle = leftMoss;
    ctx.fillRect(0, 0, 74, h);

    const rightMoss = ctx.createLinearGradient(w - 74, 0, w, 0);
    rightMoss.addColorStop(0, 'rgba(54, 96, 48, 0)');
    rightMoss.addColorStop(1, 'rgba(54, 96, 48, 0.58)');
    ctx.fillStyle = rightMoss;
    ctx.fillRect(w - 74, 0, 74, h);
  }

  // Fine high-resolution stone aggregate grain
  const grainCount = variant === 'gt_road' || variant === 'hill' ? 32000 : 24000;
  for (let i = 0; i < grainCount; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const gBase = variant === 'gt_road' ? 40 : variant === 'hill' ? 36 : 24;
    const g = Math.floor(gBase + rand() * 44);
    ctx.fillStyle = `rgb(${g},${g + 2},${g + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }

  // Reflective white shoulder edge lines (and grooved rumble ticks on expressways)
  ctx.fillStyle = variant === 'gt_road' || variant === 'hill' ? '#e2e8f0' : '#f8fafc';
  ctx.fillRect(34, 0, 14, h);
  ctx.fillRect(w - 48, 0, 14, h);

  if (variant === 'expressway' || variant === 'gt_road') {
    // Milled thermoplastic shoulder rumble strips
    ctx.fillStyle =
      variant === 'expressway'
        ? 'rgba(248, 250, 252, 0.44)'
        : 'rgba(226, 232, 240, 0.32)';
    for (let y = 0; y < h; y += 32) {
      ctx.fillRect(14, y, 16, 14);
      ctx.fillRect(w - 30, y, 16, 14);
    }
  }

  if (variant !== 'hill') {
    // Divided carriageway median strips + lane dashed dividers
    ctx.fillStyle = variant === 'gt_road' ? '#d97706' : '#f59e0b';
    ctx.fillRect(w / 2 - 28, 0, 10, h);
    ctx.fillRect(w / 2 + 18, 0, 10, h);

    ctx.fillStyle = variant === 'gt_road' ? '#e5e7eb' : '#f8fafc';
    for (let y = 24; y < h; y += 170) {
      ctx.fillRect(w * 0.19 - 5, y, 10, 90);
      ctx.fillRect(w * 0.34 - 5, y, 10, 90);
      ctx.fillRect(w * 0.66 - 5, y, 10, 90);
      ctx.fillRect(w * 0.81 - 5, y, 10, 90);
    }
  } else {
    // Authentic Himalayan double-white no-overtaking centerlines with slight weathering
    ctx.fillStyle = '#ebeff5';
    ctx.fillRect(w / 2 - 18, 0, 11, h);
    ctx.fillRect(w / 2 + 7, 0, 11, h);
    for (let i = 0; i < 420; i++) {
      ctx.fillStyle = 'rgba(40, 45, 53, 0.45)';
      ctx.fillRect(w / 2 - 20 + rand() * 40, rand() * h, 3, 4);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeRoadRoughnessTexture(
  variant: RoadSurfaceVariant,
  anisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const baseVal = variant === 'expressway' ? 205 : variant === 'urban' ? 212 : 224;
  ctx.fillStyle = `rgb(${baseVal},${baseVal},${baseVal})`;
  ctx.fillRect(0, 0, w, h);

  // Polished tire paths (darker = slightly lower roughness / subtle sun reflection)
  ctx.fillStyle = 'rgb(154,154,154)';
  if (variant === 'hill') {
    ctx.fillRect(w * 0.27 - 18, 0, 36, h);
    ctx.fillRect(w * 0.73 - 18, 0, 36, h);
  } else {
    for (const tx of [w * 0.18, w * 0.34, w * 0.66, w * 0.82]) {
      ctx.fillRect(tx - 15, 0, 30, h);
    }
  }

  let seed = variant === 'hill' ? 611 : 419;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 8500; i++) {
    const g = Math.floor(145 + rand() * 105);
    ctx.fillStyle = `rgb(${g},${g},${g})`;
    ctx.fillRect(rand() * w, rand() * h, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.NoColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Dedicated procedural textures for cloverleaf loop ramps and collector/exit slip-ramps:
 * - 'loop_ramp': Grooved high-friction dark aggregate, amber inner-bank edge line, white outer edge + rumble ticks, curved forward guide arrows.
 * - 'exit_slip': Lighter scrubbed collector tarmac with dashed merge/diverge divider, diagonal gore chevron hatches, and white EXIT arrows.
 */
function makeRampSurfaceTexture(
  kind: 'loop_ramp' | 'exit_slip',
  anisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = kind === 'loop_ramp' ? '#191f28' : '#2a303a';
  ctx.fillRect(0, 0, w, h);

  // Subtle single-lane wheel track patina
  ctx.fillStyle = kind === 'loop_ramp' ? 'rgba(7, 10, 14, 0.42)' : 'rgba(14, 18, 24, 0.34)';
  ctx.fillRect(w * 0.31 - 24, 0, 48, h);
  ctx.fillRect(w * 0.69 - 24, 0, 48, h);

  // Anti-skid micro-grooved transverse bands on banked loops
  if (kind === 'loop_ramp') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.035)';
    for (let y = 0; y < h; y += 16) {
      ctx.fillRect(46, y, w - 92, 4);
    }
  } else {
    // Brushed lighter collector shoulder stripes + diagonal gore apron hatches along right verge
    ctx.fillStyle = 'rgba(203, 213, 225, 0.10)';
    ctx.fillRect(0, 0, 42, h);
    ctx.fillRect(w - 54, 0, 54, h);
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.68)';
    ctx.lineWidth = 8;
    for (let y = -48; y < h + 48; y += 44) {
      ctx.beginPath();
      ctx.moveTo(w - 50, y);
      ctx.lineTo(w - 14, y + 28);
      ctx.stroke();
    }
  }

  // Fine stone aggregate grain
  let seed = kind === 'loop_ramp' ? 505 : 707;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 16000; i++) {
    const x = rand() * w;
    const y = rand() * h;
    const g = Math.floor((kind === 'loop_ramp' ? 24 : 38) + rand() * 42);
    ctx.fillStyle = `rgb(${g},${g + 2},${g + 4})`;
    ctx.fillRect(x, y, 2, 2);
  }

  if (kind === 'loop_ramp') {
    // Solid amber/yellow inner-curve edge line & bold white outer shoulder line + rumble ticks
    ctx.fillStyle = '#f59e0b';
    ctx.fillRect(28, 0, 14, h);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(w - 42, 0, 14, h);
    ctx.fillStyle = 'rgba(248, 250, 252, 0.48)';
    for (let y = 0; y < h; y += 36) {
      ctx.fillRect(w - 22, y, 12, 16);
    }

    // Center curved directional flow chevrons
    ctx.fillStyle = 'rgba(248, 250, 252, 0.85)';
    for (const cy of [h * 0.25, h * 0.75]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5, cy - 52);
      ctx.lineTo(w * 0.62, cy + 8);
      ctx.lineTo(w * 0.54, cy + 8);
      ctx.lineTo(w * 0.54, cy + 56);
      ctx.lineTo(w * 0.46, cy + 56);
      ctx.lineTo(w * 0.46, cy + 8);
      ctx.lineTo(w * 0.38, cy + 8);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    // White edge lines + center dashed diverge/collector guide + crisp angled exit arrows
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(26, 0, 12, h);
    ctx.fillRect(w - 64, 0, 12, h);
    for (let y = 24; y < h; y += 128) {
      ctx.fillRect(w * 0.46 - 4, y, 8, 68);
    }

    ctx.fillStyle = 'rgba(248, 250, 252, 0.9)';
    for (const cy of [h * 0.3, h * 0.8]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.58, cy - 56);
      ctx.lineTo(w * 0.72, cy - 2);
      ctx.lineTo(w * 0.63, cy - 2);
      ctx.lineTo(w * 0.52, cy + 48);
      ctx.lineTo(w * 0.44, cy + 44);
      ctx.lineTo(w * 0.55, cy - 4);
      ctx.lineTo(w * 0.46, cy - 4);
      ctx.closePath();
      ctx.fill();
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeFramedAcousticBarrierTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Translucent tinted polycarbonate acoustic panels framed by crisp steel H-posts
  const cols = 4;
  const cw = w / cols;
  for (let c = 0; c < cols; c++) {
    const x = c * cw;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, 'rgba(92, 136, 168, 0.42)');
    grad.addColorStop(0.55, 'rgba(72, 114, 146, 0.36)');
    grad.addColorStop(1, 'rgba(116, 134, 152, 0.50)');
    ctx.fillStyle = grad;
    ctx.fillRect(x + 10, 12, cw - 20, h - 24);

    // Subtle glass reflection diagonal streak
    ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
    ctx.beginPath();
    ctx.moveTo(x + 20, 14);
    ctx.lineTo(x + cw * 0.44, 14);
    ctx.lineTo(x + cw * 0.24, h - 16);
    ctx.lineTo(x + 12, h - 16);
    ctx.closePath();
    ctx.fill();

    // Heavy painted steel H-post & horizontal rails
    ctx.fillStyle = '#334155';
    ctx.fillRect(x, 0, 12, h);
    ctx.fillRect(x + cw - 12, 0, 12, h);
    ctx.fillRect(x, 0, cw, 12);
    ctx.fillRect(x, h - 14, cw, 14);
    ctx.fillStyle = '#64748b';
    ctx.fillRect(x + 2, 0, 3, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(8, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

function makeGreenIronFenceTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Chandigarh deep heritage green vertical iron median grill fence
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 16, w, 10);
  ctx.fillRect(0, h - 18, w, 10);
  for (let x = 8; x < w; x += 24) {
    ctx.fillRect(x, 4, 7, h - 4);
    // Pointed finial tip
    ctx.beginPath();
    ctx.moveTo(x - 1, 8);
    ctx.lineTo(x + 3.5, 0);
    ctx.lineTo(x + 8, 8);
    ctx.closePath();
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(22, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

function makeWhitePedestrianRailTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 10, w, 14);
  ctx.fillRect(0, 56, w, 10);
  ctx.fillRect(0, h - 16, w, 14);
  for (let x = 10; x < w; x += 32) {
    ctx.fillRect(x, 8, 9, h - 8);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(20, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Architectural cast-concrete viaduct & flyover girder panels with coffered recesses,
 * formwork tie holes, rain runoff patina, and expansion joints (matching image_9a2450fa.png).
 */
function makeViaductConcreteTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#adb4bc';
  ctx.fillRect(0, 0, size, size);

  let seed = 7319;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Coffered precast concrete girder bays
  const cols = 4;
  const rows = 2;
  const cw = size / cols;
  const ch = size / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw;
      const y = r * ch;
      // Outer raised rib
      ctx.fillStyle = '#b9c0c8';
      ctx.fillRect(x, y, cw, ch);
      // Recessed coffer interior
      ctx.fillStyle = '#9aa2ab';
      ctx.fillRect(x + 12, y + 18, cw - 24, ch - 36);
      // Top bevel shadow inside coffer
      ctx.fillStyle = 'rgba(40, 48, 56, 0.28)';
      ctx.fillRect(x + 12, y + 18, cw - 24, 9);
      // Formwork tie holes
      ctx.fillStyle = 'rgba(42, 48, 56, 0.55)';
      for (const tx of [x + 26, x + cw - 26]) {
        for (const ty of [y + 38, y + ch - 38]) {
          ctx.beginPath();
          ctx.arc(tx, ty, 3, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Joint expansion seam
      ctx.fillStyle = 'rgba(30, 36, 44, 0.62)';
      ctx.fillRect(x, y, 3, ch);
    }
  }

  // Subtle vertical rainwater streaks & mineral weathering
  for (let i = 0; i < 42; i++) {
    const sx = rand() * size;
    const sw = 3 + rand() * 9;
    const grad = ctx.createLinearGradient(0, 0, 0, size * (0.4 + rand() * 0.6));
    grad.addColorStop(0, 'rgba(48, 55, 64, 0.24)');
    grad.addColorStop(1, 'rgba(48, 55, 64, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(sx, 0, sw, size);
  }
  for (let i = 0; i < 6500; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.06)' : 'rgba(20,25,30,0.07)';
    ctx.fillRect(rand() * size, rand() * size, 2, 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(6, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * High-detail alpha-cutout broadleaf / eucalyptus / acacia / bloom / topiary tree cluster texture.
 */
function makeBroadleafCutoutTexture(
  variant:
    | 'amaltas'
    | 'pink_blossom'
    | 'eucalyptus'
    | 'kikar'
    | 'bougainvillea'
    | 'orchard'
    | 'cypress',
  anisotropy: number
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed =
    variant === 'amaltas'
      ? 1901
      : variant === 'pink_blossom'
        ? 2407
        : variant === 'eucalyptus'
          ? 2902
          : variant === 'kikar'
            ? 3903
            : variant === 'bougainvillea'
              ? 4904
              : variant === 'orchard'
                ? 5905
                : 6906;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  // Subtle internal forked branches for realistic tree silhouette gaps
  ctx.strokeStyle = variant === 'eucalyptus' ? '#8c8578' : '#4a3525';
  ctx.lineWidth = variant === 'cypress' ? 5 : 7;
  ctx.lineCap = 'round';
  const branches = variant === 'cypress' ? [-0.15, 0, 0.15] : [-0.68, -0.24, 0.12, 0.62];
  for (const b of branches) {
    ctx.beginPath();
    ctx.moveTo(size * 0.5, size * 0.94);
    ctx.quadraticCurveTo(
      size * 0.5 + Math.sin(b) * 55,
      size * 0.62,
      size * 0.5 + Math.sin(b) * (variant === 'cypress' ? 42 : 145),
      variant === 'cypress' ? size * 0.14 : size * 0.36
    );
    ctx.stroke();
  }

  const palettes: Record<typeof variant, string[]> = {
    amaltas: ['#295322', '#35682b', '#447e34', '#56933f', '#1d3c18', '#689e48', '#d4a62a'],
    pink_blossom: [
      '#9b6873',
      '#b5828c',
      '#c99da4',
      '#755861',
      '#53613b',
      '#354c2b',
      '#485c32',
      '#ad7785',
    ],
    eucalyptus: ['#3b633c', '#4c7548', '#5e8859', '#70986a', '#2b4a2b'],
    kikar: ['#4d662e', '#5d7738', '#6f8942', '#3d5222', '#82994f'],
    bougainvillea: ['#be185d', '#db2777', '#e11d48', '#f43f5e', '#f59e0b', '#2f682f', '#3d7c39'],
    orchard: ['#33691e', '#4d7c0f', '#65a30d', '#3f6212', '#264d14', '#ef4444'],
    cypress: ['#16381c', '#1e4a24', '#285e2e', '#102914', '#337039'],
  };
  const colors = palettes[variant];
  const leafCount = variant === 'cypress' ? 3600 : 5200;

  for (let i = 0; i < leafCount; i++) {
    const u = rand();
    const v = rand();
    let cx = size * 0.5;
    let cy = size * 0.48;
    if (variant === 'cypress') {
      const yFrac = Math.pow(v, 0.9);
      const maxR = 26 + yFrac * 145;
      cx = size * 0.5 + (u - 0.5) * 2 * maxR;
      cy = 34 + yFrac * (size - 64);
    } else if (variant === 'kikar') {
      // Wide flat-topped umbrella silhouette
      const ang = u * Math.PI * 2;
      const rad = Math.pow(rand(), 0.55);
      cx = size * 0.5 + Math.cos(ang) * rad * 224;
      cy = size * 0.52 + Math.sin(ang) * rad * 102;
    } else if (variant === 'eucalyptus') {
      const ang = u * Math.PI * 2;
      const rad = Math.pow(rand(), 0.58);
      cx = size * 0.5 + Math.cos(ang) * rad * 146;
      cy = size * 0.48 + Math.sin(ang) * rad * 212;
    } else {
      const ang = u * Math.PI * 2;
      const rad = Math.pow(rand(), 0.6);
      cx = size * 0.5 + Math.cos(ang) * rad * 205;
      cy = size * 0.5 + Math.sin(ang) * rad * 185;
    }

    const col = colors[Math.floor(rand() * colors.length)];
    ctx.fillStyle = col;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(rand() * Math.PI * 2);
    const rx = variant === 'eucalyptus' ? 2 + rand() * 3 : 2 + rand() * 5;
    const ry = variant === 'eucalyptus' ? 6 + rand() * 6 : 2 + rand() * 3;
    ctx.beginPath();
    ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * 512x512 alpha-cutout wild Shivalik ferns, hill grass blades, and scrub bushes.
 */
function makeShivalikScrubCutoutTexture(anisotropy: number): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  let seed = 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  const shades = ['#255c28', '#347432', '#478b3e', '#5ca249', '#1c441e', '#76b655'];

  // Radiating fern fronds & grass blades from soil base
  for (let i = 0; i < 360; i++) {
    const startX = size * (0.28 + rand() * 0.44);
    const startY = size * 0.94;
    const angle = -Math.PI / 2 + (rand() - 0.5) * 1.65;
    const len = 110 + rand() * 245;
    const endX = startX + Math.cos(angle) * len;
    const endY = startY + Math.sin(angle) * len;
    ctx.strokeStyle = shades[Math.floor(rand() * shades.length)];
    ctx.lineWidth = 2.6 + rand() * 3.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(startX, startY);
    ctx.quadraticCurveTo(
      (startX + endX) * 0.5 + (rand() - 0.5) * 32,
      (startY + endY) * 0.5,
      endX,
      endY
    );
    ctx.stroke();

    // Small lateral fern leaflets
    if (i % 3 === 0) {
      ctx.fillStyle = shades[Math.floor(rand() * shades.length)];
      for (let f = 0.3; f <= 0.9; f += 0.2) {
        const lx = startX + (endX - startX) * f;
        const ly = startY + (endY - startY) * f;
        ctx.beginPath();
        ctx.ellipse(lx, ly, 7 + rand() * 6, 4 + rand() * 3, angle, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Yellow & black arched tubular pedestrian railings (matching UER II / SPR image_9a2450fa.png).
 */
function makeYellowBlackHoopRailTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 160;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  const bays = 4;
  const bw = w / bays;
  for (let b = 0; b < bays; b++) {
    const x0 = b * bw;
    // Outer black support stanchion + curb base
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x0 + 4, 24, 12, h - 24);
    ctx.fillRect(x0 + bw - 16, 24, 12, h - 24);

    // Arched safety yellow tubular hoop
    ctx.strokeStyle = '#eab308';
    ctx.lineWidth = 14;
    ctx.beginPath();
    ctx.moveTo(x0 + 18, h - 6);
    ctx.lineTo(x0 + 18, 44);
    ctx.arc(x0 + bw * 0.5, 44, bw * 0.5 - 18, Math.PI, 0, false);
    ctx.lineTo(x0 + bw - 18, h - 6);
    ctx.stroke();

    // Inner mid horizontal & vertical black crossbar
    ctx.fillStyle = '#111827';
    ctx.fillRect(x0 + 16, 78, bw - 32, 9);
    ctx.fillRect(x0 + bw * 0.5 - 4, 28, 8, h - 34);
    // Yellow reflective sleeve on base post
    ctx.fillStyle = '#facc15';
    ctx.fillRect(x0 + 4, 58, 12, 20);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(14, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Chandigarh Sector exposed red-brick perimeter wall topped by corrugated dark-green iron sheeting (image_1c7f413f.png).
 */
function makeChdCorrugatedBrickFenceTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Upper 54%: corrugated dark green steel ribs
  const splitY = Math.floor(h * 0.54);
  for (let x = 0; x < w; x += 16) {
    ctx.fillStyle = '#14532d';
    ctx.fillRect(x, 0, 8, splitY);
    ctx.fillStyle = '#166534';
    ctx.fillRect(x + 8, 0, 5, splitY);
    ctx.fillStyle = '#0f3d21';
    ctx.fillRect(x + 13, 0, 3, splitY);
  }
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, splitY - 6, w, 6);

  // Lower 46%: exposed Chandigarh terracotta red brick masonry with coping
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, splitY, w, 10);
  ctx.fillStyle = '#9a4332';
  ctx.fillRect(0, splitY + 10, w, h - splitY - 10);
  const bw = 32;
  const bh = 16;
  for (let row = 0; row < (h - splitY - 10) / bh; row++) {
    const y = splitY + 10 + row * bh;
    const off = (row % 2) * (bw * 0.5);
    for (let col = -1; col <= w / bw; col++) {
      ctx.fillStyle = (col + row) % 3 === 0 ? '#a84f3d' : '#8d3a2b';
      ctx.fillRect(col * bw + off + 1, y + 1, bw - 2, bh - 2);
    }
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(16, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Silver double-tube mountain guardrail fence (NH-5 hillside / culverts).
 */
function makeSilverPipeRailTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Top & mid galvanized steel pipes with shadow highlights
  for (const ry of [18, 62]) {
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(0, ry, w, 16);
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, ry + 2, w, 5);
  }
  // Vertical channel posts with yellow reflector band
  for (let x = 16; x < w; x += 64) {
    ctx.fillStyle = '#475569';
    ctx.fillRect(x, 14, 14, h - 14);
    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + 2, 34, 10, 18);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(18, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Corrugated galvanized W-beam steel crash barrier diffuse & tangent-space normal map.
 * Matches Indian NHAI / NE-5 / NH-152D / KMP shoulder steel crash barriers.
 */
function makeCorrugatedGuardrailTextures(anisotropy: number): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Horizontal W-beam specular & valley shading
  const beamGrad = ctx.createLinearGradient(0, 0, 0, h);
  beamGrad.addColorStop(0.0, '#94a3b8');
  beamGrad.addColorStop(0.18, '#e2e8f0');
  beamGrad.addColorStop(0.36, '#cbd5e1');
  beamGrad.addColorStop(0.5, '#64748b');
  beamGrad.addColorStop(0.64, '#cbd5e1');
  beamGrad.addColorStop(0.84, '#e2e8f0');
  beamGrad.addColorStop(1.0, '#64748b');
  ctx.fillStyle = beamGrad;
  ctx.fillRect(0, 0, w, h);

  // Splice plates + bolt heads + yellow/white reflective delineator tabs every bay
  let seed = 4321;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 3600; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';
    ctx.fillRect(rand() * w, rand() * h, 3, 1);
  }
  for (let x = 0; x < w; x += 256) {
    ctx.fillStyle = 'rgba(30, 41, 59, 0.35)';
    ctx.fillRect(x, 0, 10, h);
    ctx.fillStyle = '#475569';
    for (const by of [24, 64, 104]) {
      ctx.beginPath();
      ctx.arc(x + 14, by, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    // High-intensity reflective yellow/white tab on W-beam crest
    ctx.fillStyle = '#facc15';
    ctx.fillRect(x + 118, 52, 20, 24);
  }

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.ClampToEdgeWrapping;
  map.repeat.set(6, 1);
  map.anisotropy = anisotropy;

  const normalMap = makeNormalTextureFromHeight(
    128,
    1.8,
    (_u, v) => {
      // Double W-beam horizontal ridge profile
      return Math.sin(v * Math.PI * 4) * 0.48;
    },
    6,
    1
  );

  return { map, normalMap };
}

/**
 * Green anti-glare median paddle with two bright yellow reflective dots (NH-152D / NE-5).
 */
function makeGreenAntiGlarePaddleTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#15803d';
  ctx.fillRect(0, 0, w, h);

  // Molded vertical rib highlight & beveled borders
  ctx.fillStyle = '#16a34a';
  ctx.fillRect(10, 10, w - 20, 10);
  ctx.fillStyle = '#14532d';
  ctx.fillRect(0, 0, 8, h);
  ctx.fillRect(w - 8, 0, 8, h);
  ctx.fillRect(42, 22, 44, h - 44);
  ctx.fillStyle = '#15803d';
  ctx.fillRect(48, 28, 32, h - 56);

  // Dual high-visibility yellow reflector dots (matching image_384b1156.png)
  for (const ry of [62, 134]) {
    ctx.fillStyle = '#fde047';
    ctx.beginPath();
    ctx.arc(w / 2, ry, 13, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ca8a04';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Alternating forest-green and matte-white expressway flyover noise/anti-glare parapet panels
 * (matching NH-152D flyover image_98525ecc.png).
 */
function makeFlyoverGreenWhitePanelTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 512;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  const bays = 8;
  const bw = w / bays;
  for (let b = 0; b < bays; b++) {
    const x = b * bw;
    ctx.fillStyle = b % 2 === 0 ? '#15803d' : '#f1f5f9';
    ctx.fillRect(x + 4, 8, bw - 8, h - 16);
    // Steel post frame
    ctx.fillStyle = '#334155';
    ctx.fillRect(x, 0, 5, h);
    ctx.fillRect(x + bw - 5, 0, 5, h);
    ctx.fillRect(x, 0, bw, 8);
    ctx.fillRect(x, h - 10, bw, 10);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(8, 1);
  tex.anisotropy = anisotropy;
  return tex;
}

/**
 * Creates a transparent weathered asphalt stencil decal material (e.g. 'NH 248BB', 'NH 152D').
 */
export function createRoadStencilMaterial(label: string): THREE.MeshBasicMaterial {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, 512, 256);

  ctx.fillStyle = 'rgba(241, 245, 249, 0.88)';
  ctx.font = '900 72px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, 256, 128, 460);

  // Subtle asphalt wear speckles so paint looks baked into tarmac
  let seed = 707;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  ctx.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 480; i++) {
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(rand() * 512, rand() * 256, 2 + rand() * 4, 2 + rand() * 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3,
  });
}

// GLSL atmospheric sky dome and FBM cloud layer live in ./skyDomeShader.ts

function makeSpeedBreakerTexture(anisotropy: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#111827';
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#facc15';
  for (let x = -64; x < 320; x += 48) {
    ctx.beginPath();
    ctx.moveTo(x, 64);
    ctx.lineTo(x + 24, 64);
    ctx.lineTo(x + 48, 0);
    ctx.lineTo(x + 24, 0);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeChevronTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#facc15';
  ctx.fillRect(0, 0, 256, 128);
  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 10;
  ctx.strokeRect(5, 5, 246, 118);

  ctx.fillStyle = '#0f172a';
  for (const cx of [64, 154]) {
    ctx.beginPath();
    ctx.moveTo(cx, 22);
    ctx.lineTo(cx + 42, 64);
    ctx.lineTo(cx, 106);
    ctx.lineTo(cx - 26, 106);
    ctx.lineTo(cx + 16, 64);
    ctx.lineTo(cx - 26, 22);
    ctx.closePath();
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeLightConeFadeTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createLinearGradient(0, 0, 0, 128);
  // Top (v=1, apex at luminaire bulb) -> bright soft mist, fading smoothly to black (0) before base
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.18, 'rgba(235, 245, 255, 0.72)');
  grad.addColorStop(0.55, 'rgba(160, 185, 220, 0.22)');
  grad.addColorStop(0.9, 'rgba(0, 0, 0, 0.0)');
  grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 64, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function makeWhitewashedTrunkTexture(anisotropy: number): THREE.CanvasTexture {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Upper dark furrowed Indian neem/amaltas bark (top 64% of canvas -> upper trunk)
  ctx.fillStyle = '#4a3525';
  ctx.fillRect(0, 0, w, h * 0.66);
  let seed = 9182;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 420; i++) {
    ctx.fillStyle = rand() > 0.5 ? '#352418' : '#5e4533';
    ctx.fillRect(rand() * w, rand() * (h * 0.65), 2 + rand() * 3, 10 + rand() * 20);
  }

  // Thin municipal terracotta-red collar stripe between dark bark and limewash (Chandigarh Sector 21D)
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, h * 0.64, w, h * 0.045);

  // Lower whitewashed lime collar (bottom 32% of canvas -> tree base)
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, h * 0.685, w, h * 0.315);
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = rand() > 0.5 ? 'rgba(203, 213, 225, 0.35)' : 'rgba(255,255,255,0.4)';
    ctx.fillRect(rand() * w, h * 0.685 + rand() * (h * 0.31), 3, 4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

function makeContactShadowTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(64, 64, 12, 64, 64, 62);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.7)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.34)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 128, 128);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSignTexture(
  shield: string,
  title: string,
  subtitle: string,
  bgHex = '#0b4ea2',
  anisotropy = 4,
  destinations?: Array<{ arrow: string; place: string; km: string }>,
  exitTab?: string
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = destinations && destinations.length > 0 ? 320 : 256;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Crisp retro-reflective IRC/NHAI outer & inner white border
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.strokeRect(14, 14, canvas.width - 28, canvas.height - 28);

  // Route shield badge
  ctx.fillStyle = '#facc15';
  ctx.fillRect(36, 32, 220, 48);
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 23px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(shield.slice(0, 16), 146, 56, 204);

  // Optional NHAI yellow EXIT identifier tab on upper right
  if (exitTab) {
    ctx.fillStyle = '#facc15';
    ctx.fillRect(canvas.width - 252, 28, 216, 52);
    ctx.strokeStyle = '#0f172a';
    ctx.lineWidth = 3;
    ctx.strokeRect(canvas.width - 252, 28, 216, 52);
    ctx.fillStyle = '#0f172a';
    ctx.font = '900 26px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(exitTab.slice(0, 14), canvas.width - 144, 55, 200);
  }

  const fontFamily = "'Noto Sans Devanagari', 'Kohinoor Devanagari', 'Mangal', system-ui, sans-serif";

  if (destinations && destinations.length > 0) {
    ctx.fillStyle = '#e2e8f0';
    ctx.font = `bold 26px ${fontFamily}`;
    ctx.textAlign = 'left';
    const headerMaxW = exitTab ? canvas.width - 548 : canvas.width - 320;
    ctx.fillText(`${title}  ·  ${subtitle}`, 276, 56, headerMaxW);

    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.fillRect(36, 92, canvas.width - 72, 3);

    const rowH = Math.floor((canvas.height - 122) / destinations.length);
    destinations.forEach((d, idx) => {
      const cy = 112 + idx * rowH + rowH * 0.45;
      ctx.fillStyle = '#facc15';
      ctx.font = `bold 38px ${fontFamily}`;
      ctx.textAlign = 'left';
      ctx.fillText(d.arrow, 44, cy);

      ctx.fillStyle = '#ffffff';
      let pSize = 34;
      ctx.font = `bold ${pSize}px ${fontFamily}`;
      while (pSize > 22 && ctx.measureText(d.place).width > canvas.width - 330) {
        pSize -= 2;
        ctx.font = `bold ${pSize}px ${fontFamily}`;
      }
      ctx.fillText(d.place, 108, cy, canvas.width - 330);

      ctx.fillStyle = '#fde68a';
      ctx.font = `bold 32px ${fontFamily}`;
      ctx.textAlign = 'right';
      ctx.fillText(d.km, canvas.width - 48, cy, 165);
    });
  } else {
    ctx.fillStyle = '#ffffff';
    let titleSize = 46;
    ctx.font = `bold ${titleSize}px ${fontFamily}`;
    while (titleSize > 26 && ctx.measureText(title).width > canvas.width - 80) {
      titleSize -= 2;
      ctx.font = `bold ${titleSize}px ${fontFamily}`;
    }
    ctx.textAlign = 'left';
    ctx.fillText(title, 36, 134, canvas.width - 72);

    ctx.fillStyle = '#e2e8f0';
    let subSize = 28;
    ctx.font = `600 ${subSize}px ${fontFamily}`;
    while (subSize > 18 && ctx.measureText(subtitle).width > canvas.width - 80) {
      subSize -= 1;
      ctx.font = `600 ${subSize}px ${fontFamily}`;
    }
    ctx.fillText(subtitle, 36, 196, canvas.width - 72);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  return tex;
}

export function createMilestoneTexture(
  routeCode: string,
  kmFromStart: number,
  nextTown: string,
  nextKm: number,
  topBandHex = '#facc15'
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;

  // White body
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, 256, 384);

  // Authentic IRC National Highway yellow / Expressway green top crown
  ctx.fillStyle = topBandHex;
  ctx.fillRect(0, 0, 256, 128);

  ctx.strokeStyle = '#0f172a';
  ctx.lineWidth = 6;
  ctx.strokeRect(4, 4, 248, 376);

  ctx.fillStyle = topBandHex === '#facc15' ? '#0f172a' : '#ffffff';
  ctx.font = '900 42px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(routeCode.slice(0, 8), 128, 66, 220);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 28px sans-serif';
  ctx.fillText(nextTown.slice(0, 12), 128, 192, 224);

  ctx.font = '900 68px sans-serif';
  ctx.fillText(`${Math.max(1, Math.round(nextKm))}`, 128, 272, 210);

  ctx.fillStyle = '#475569';
  ctx.font = 'bold 22px sans-serif';
  ctx.fillText(`KM · GGN ${Math.round(kmFromStart)}`, 128, 344, 220);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function createSpeedLimitTexture(limitKmh: number): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(64, 64, 60, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#dc2626';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(64, 64, 52, 0, Math.PI * 2);
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 46px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(limitKmh), 64, 66);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export function setupEnvironmentAndMaterials(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  isSoftwareGl: boolean
): MaterialLibrary {
  const pmremGenerator = new THREE.PMREMGenerator(renderer);
  const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
  scene.environment = envTex;
  pmremGenerator.dispose();

  const anisotropy = isSoftwareGl
    ? 1
    : Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const bumpTex = makeNoiseBumpTexture(256, 36);
  const roadExpyTex = makeRoadTexture('expressway', anisotropy);
  const roadGtTex = makeRoadTexture('gt_road', anisotropy);
  const roadUrbanTex = makeRoadTexture('urban', anisotropy);
  const roadHillTex = makeRoadTexture('hill', anisotropy);
  const roadLoopRampTex = makeRampSurfaceTexture('loop_ramp', anisotropy);
  const roadExitSlipTex = makeRampSurfaceTexture('exit_slip', anisotropy);
  const roadExpyRoughTex = makeRoadRoughnessTexture('expressway', anisotropy);
  const roadGtRoughTex = makeRoadRoughnessTexture('gt_road', anisotropy);
  const roadUrbanRoughTex = makeRoadRoughnessTexture('urban', anisotropy);
  const roadHillRoughTex = makeRoadRoughnessTexture('hill', anisotropy);
  const framedAcousticTex = makeFramedAcousticBarrierTexture(anisotropy);
  const greenFenceTex = makeGreenIronFenceTexture(anisotropy);
  const whiteRailTex = makeWhitePedestrianRailTexture(anisotropy);
  const yellowBlackHoopTex = makeYellowBlackHoopRailTexture(anisotropy);
  const silverPipeRailTex = makeSilverPipeRailTexture(anisotropy);
  const { map: guardrailDiffTex, normalMap: guardrailNormTex } =
    makeCorrugatedGuardrailTextures(anisotropy);
  const greenAntiGlareTex = makeGreenAntiGlarePaddleTexture(anisotropy);
  const flyoverGreenWhiteTex = makeFlyoverGreenWhitePanelTexture(anisotropy);
  const chdCorrugatedFenceTex = makeChdCorrugatedBrickFenceTexture(anisotropy);
  const viaductConcreteTex = makeViaductConcreteTexture(anisotropy);

  // Fine micro-aggregate tangent-space normal map (zero regular sine-grid artifacts)
  const hash2d = (x: number, y: number) => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
    return n - Math.floor(n);
  };
  const roadNormalTex = makeNormalTextureFromHeight(
    256,
    0.48,
    (u, v) => {
      const gx = Math.floor(u * 256);
      const gy = Math.floor(v * 256);
      return (
        hash2d(gx, gy) * 0.65 +
        hash2d(Math.floor(gx * 0.5), Math.floor(gy * 0.5)) * 0.35
      );
    },
    3,
    4
  );
  const viaductNormalTex = makeNormalTextureFromHeight(
    256,
    0.85,
    (u, v) => {
      const gx = Math.floor(u * 256);
      const gy = Math.floor(v * 256);
      const cellU = (u * 4) % 1;
      const cellV = (v * 2) % 1;
      const inCoffer =
        cellU > 0.1 && cellU < 0.9 && cellV > 0.14 && cellV < 0.86 ? 0.25 : 0.72;
      return inCoffer + hash2d(gx, gy) * 0.18;
    },
    6,
    1
  );
  const shivalikNormalTex = makeNormalTextureFromHeight(
    256,
    1.55,
    (u, v) => {
      const gx = Math.floor(u * 256);
      const gy = Math.floor(v * 256);
      const strata =
        Math.sin(v * Math.PI * 14 + Math.sin(u * Math.PI * 4) * 1.1) * 0.32 +
        Math.cos(u * Math.PI * 10 - v * Math.PI * 8) * 0.16;
      return strata + hash2d(gx, gy) * 0.42;
    },
    32,
    32
  );

  const breakerTex = makeSpeedBreakerTexture(anisotropy);
  const farmlandTex = makeOrganicFarmlandTexture(anisotropy);
  const mountainTex = makeShivalikMountainTexture(anisotropy);
  const pineBoughTex = makePineBoughTexture(anisotropy);
  const chirCutoutTex = makeChirPineFoliageCutoutTexture(anisotropy);
  const deodarCutoutTex = makeDeodarCutoutTexture(anisotropy);
  const amaltasCutoutTex = makeBroadleafCutoutTexture('amaltas', anisotropy);
  const pinkBlossomCutoutTex = makeBroadleafCutoutTexture('pink_blossom', anisotropy);
  const eucalyptusCutoutTex = makeBroadleafCutoutTexture('eucalyptus', anisotropy);
  const kikarCutoutTex = makeBroadleafCutoutTexture('kikar', anisotropy);
  const bougainvilleaCutoutTex = makeBroadleafCutoutTexture('bougainvillea', anisotropy);
  const orchardCutoutTex = makeBroadleafCutoutTexture('orchard', anisotropy);
  const cypressCutoutTex = makeBroadleafCutoutTexture('cypress', anisotropy);
  const shivalikScrubCutoutTex = makeShivalikScrubCutoutTexture(anisotropy);
  const pineBarkTex = makePineBarkTexture(anisotropy);
  const chdWhitewashedBarkTex = makeWhitewashedTrunkTexture(anisotropy);
  const bwBarrierTex = makeStripedBarrierTexture('#f1f5f9', '#1e293b', anisotropy);
  const ybBarrierTex = makeStripedBarrierTexture('#facc15', '#111827', anisotropy);
  const orangeWorkTex = makeStripedBarrierTexture('#f97316', '#f8fafc', anisotropy);
  const brickPathTex = makeBrickPaverTexture(anisotropy);
  const dryStoneTex = makeDryStoneMasonryTexture(anisotropy);
  const glassTex = makeBuildingFacadeTexture('glass', anisotropy);
  const aptTex = makeBuildingFacadeTexture('apartment', anisotropy);
  const chdTex = makeBuildingFacadeTexture('chandigarh', anisotropy);
  const commTex = makeBuildingFacadeTexture('commercial', anisotropy);
  const chevronTex = makeChevronTexture();
  const lightConeFadeTex = makeLightConeFadeTexture();
  const shadowTex = makeContactShadowTexture();

  // Dynamic GLSL Atmospheric Sky Dome & Shared Vertical Height Fog Uniforms
  const { material: skyDomeMat, uniforms: skyDomeUniforms } = createAtmosphericSkyMaterial();
  const heightFogUniforms = createHeightFogUniforms();

  const asphaltExpressway = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadExpyTex,
    roughnessMap: roadExpyRoughTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.22, 0.22),
    roughness: 0.78,
    metalness: 0.06,
  });

  const asphaltGtRoad = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadGtTex,
    roughnessMap: roadGtRoughTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.35, 0.35),
    roughness: 0.9,
    metalness: 0.04,
  });

  const asphaltUrban = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadUrbanTex,
    roughnessMap: roadUrbanRoughTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughness: 0.82,
    metalness: 0.05,
  });

  const asphaltHill = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadHillTex,
    roughnessMap: roadHillRoughTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.32, 0.32),
    roughness: 0.86,
    metalness: 0.05,
  });

  const asphaltLoopRamp = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadLoopRampTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.28, 0.28),
    roughness: 0.8,
    metalness: 0.06,
  });

  const asphaltExitSlip = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: roadExitSlipTex,
    normalMap: roadNormalTex,
    normalScale: new THREE.Vector2(0.26, 0.26),
    roughness: 0.78,
    metalness: 0.06,
  });

  const concreteViaduct = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: viaductConcreteTex,
    normalMap: viaductNormalTex,
    normalScale: new THREE.Vector2(0.62, 0.62),
    roughness: 0.86,
    metalness: 0.05,
  });

  const njBarrier = new THREE.MeshStandardMaterial({
    color: 0xcbd5e1,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.82,
    metalness: 0.05,
  });

  const bwBarrierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: bwBarrierTex,
    bumpMap: bumpTex,
    bumpScale: 0.03,
    roughness: 0.72,
    metalness: 0.04,
  });

  const ybBarrierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ybBarrierTex,
    bumpMap: bumpTex,
    bumpScale: 0.03,
    roughness: 0.72,
    metalness: 0.04,
  });

  const pierBumperMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: ybBarrierTex,
    roughness: 0.62,
    metalness: 0.08,
  });

  const steelGuardrail = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: guardrailDiffTex,
    normalMap: guardrailNormTex,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.34,
    metalness: 0.74,
  });

  const acousticBarrierMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: framedAcousticTex,
    roughness: 0.28,
    metalness: 0.35,
    transparent: true,
    opacity: 0.78,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const whitePedestrianRailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: whiteRailTex,
    alphaTest: 0.4,
    transparent: false,
    roughness: 0.45,
    metalness: 0.25,
    side: THREE.DoubleSide,
  });

  const yellowBlackHoopRailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: yellowBlackHoopTex,
    alphaTest: 0.38,
    transparent: false,
    roughness: 0.42,
    metalness: 0.32,
    side: THREE.DoubleSide,
  });

  const silverPipeRailMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: silverPipeRailTex,
    alphaTest: 0.38,
    transparent: false,
    roughness: 0.34,
    metalness: 0.65,
    side: THREE.DoubleSide,
  });

  const greenAntiGlareMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: greenAntiGlareTex,
    roughness: 0.44,
    metalness: 0.14,
  });

  const flyoverGreenWhitePanelMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: flyoverGreenWhiteTex,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.56,
    metalness: 0.16,
    side: THREE.DoubleSide,
  });

  const chdGreenFenceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: greenFenceTex,
    alphaTest: 0.4,
    transparent: false,
    roughness: 0.52,
    metalness: 0.42,
    side: THREE.DoubleSide,
  });

  const chdCorrugatedFenceMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: chdCorrugatedFenceTex,
    bumpMap: bumpTex,
    bumpScale: 0.07,
    roughness: 0.72,
    metalness: 0.18,
  });

  const chdBrickWallMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: brickPathTex,
    bumpMap: bumpTex,
    bumpScale: 0.09,
    roughness: 0.88,
    metalness: 0.04,
  });

  const roadworkOrangeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: orangeWorkTex,
    roughness: 0.48,
    metalness: 0.1,
  });

  const shoulderCurb = new THREE.MeshStandardMaterial({
    color: 0xd1d5db,
    roughness: 0.72,
    metalness: 0.08,
  });

  const chandigarhSandstone = new THREE.MeshStandardMaterial({
    color: 0xb4533c,
    bumpMap: bumpTex,
    bumpScale: 0.08,
    roughness: 0.86,
    metalness: 0.04,
  });

  const chdBrickPathMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: brickPathTex,
    bumpMap: bumpTex,
    bumpScale: 0.06,
    roughness: 0.88,
    metalness: 0.02,
  });

  const stoneRetainingMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: dryStoneTex,
    bumpMap: bumpTex,
    bumpScale: 0.14,
    roughness: 0.92,
    metalness: 0.03,
  });

  const speedBreaker = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: breakerTex,
    roughness: 0.55,
    metalness: 0.1,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
  });

  const terrainPlains = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: farmlandTex,
    bumpMap: bumpTex,
    bumpScale: 0.18,
    roughness: 0.94,
    metalness: 0.02,
    vertexColors: true,
  });

  const terrainHills = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mountainTex,
    normalMap: shivalikNormalTex,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.68,
    metalness: 0.03,
    vertexColors: true,
  });

  const snowPeak = new THREE.MeshStandardMaterial({
    color: 0x6f8596,
    roughness: 0.88,
    metalness: 0.04,
    transparent: true,
    opacity: 0.92,
  });

  const whiteFacade = new THREE.MeshStandardMaterial({
    color: 0xf4f5f7,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.48,
    metalness: 0.06,
  });

  const buildingGlassMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: glassTex,
    roughness: 0.14,
    metalness: 0.78,
    envMapIntensity: 1.55,
  });

  const buildingApartmentMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: aptTex,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.68,
    metalness: 0.08,
  });

  const buildingChandigarhMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: chdTex,
    bumpMap: bumpTex,
    bumpScale: 0.06,
    roughness: 0.82,
    metalness: 0.04,
  });

  const buildingCommercialMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: commTex,
    bumpMap: bumpTex,
    bumpScale: 0.04,
    roughness: 0.7,
    metalness: 0.1,
  });

  const darkGlass = new THREE.MeshPhysicalMaterial({
    color: 0x16283d,
    roughness: 0.12,
    metalness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.08,
    transmission: isSoftwareGl ? 0 : 0.22,
    transparent: true,
    opacity: isSoftwareGl ? 0.9 : 0.96,
  });

  const brushedSteel = new THREE.MeshPhysicalMaterial({
    color: 0xcbd5e1,
    roughness: 0.22,
    metalness: 0.9,
    anisotropy: 0.75,
  });

  const warmTimber = new THREE.MeshStandardMaterial({
    color: 0x8b5a34,
    bumpMap: bumpTex,
    bumpScale: 0.06,
    roughness: 0.76,
    metalness: 0.04,
  });

  const stoneWall = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: dryStoneTex,
    bumpMap: bumpTex,
    bumpScale: 0.16,
    roughness: 0.92,
    metalness: 0.04,
  });

  const terracottaRoof = new THREE.MeshStandardMaterial({
    color: 0x9c462e,
    roughness: 0.68,
    metalness: 0.06,
  });

  const dhabaGlow = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xf59e0b,
    emissiveIntensity: 0.9,
    roughness: 0.35,
  });

  const streamUniforms = { uTime: skyDomeUniforms.uTime };
  const streamWater = createRealisticWaterMaterial(skyDomeUniforms, heightFogUniforms);

  // Alpha-cutout feathery Pinus roxburghii (Chir pine), Chandigarh Amaltas/Safeda, Kikar & Shivalik ferns
  const pineFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: chirCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.86,
    metalness: 0.02,
  });
  const deodarFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: deodarCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.82,
    metalness: 0.03,
  });
  const pineTrunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pineBarkTex,
    bumpMap: bumpTex,
    bumpScale: 0.14,
    roughness: 0.92,
  });
  const chdWhitewashedTrunkMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: chdWhitewashedBarkTex,
    bumpMap: bumpTex,
    bumpScale: 0.09,
    roughness: 0.88,
  });
  const broadleafFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: amaltasCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.84,
    metalness: 0.02,
  });
  const pinkBlossomFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: pinkBlossomCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.8,
    metalness: 0.02,
  });
  const eucalyptusFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: eucalyptusCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.84,
    metalness: 0.02,
  });
  const eucalyptusTrunkMat = new THREE.MeshStandardMaterial({
    color: 0xc2bcb0,
    bumpMap: bumpTex,
    bumpScale: 0.07,
    roughness: 0.86,
  });
  const kikarFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: kikarCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.88,
    metalness: 0.02,
  });
  const medianPlanterMat = new THREE.MeshStandardMaterial({
    color: 0x2f682f,
    bumpMap: bumpTex,
    bumpScale: 0.09,
    roughness: 0.9,
  });
  const bougainvilleaBloomMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: bougainvilleaCutoutTex,
    alphaTest: 0.34,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.7,
  });
  const shivalikShrubMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: shivalikScrubCutoutTex,
    alphaTest: 0.34,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.84,
  });
  const orchardFoliageMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: orchardCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.8,
  });
  const cypressTopiaryMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: cypressCutoutTex,
    alphaTest: 0.36,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.84,
  });

  const signalYellowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    roughness: 0.34,
    metalness: 0.24,
  });

  // Corridor-distinct streetlight luminaires (pure crisp white LEDs matching Street View)
  const lampLedCoolMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.45,
    roughness: 0.14,
  });
  const lampWhiteConeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
    map: lightConeFadeTex,
    alphaMap: lightConeFadeTex,
    transparent: true,
    opacity: 0.11,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampSodiumWarmMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.15,
    roughness: 0.22,
  });
  const lampAmberConeMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    map: lightConeFadeTex,
    alphaMap: lightConeFadeTex,
    transparent: true,
    opacity: 0.095,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const lampChdWarmMat = new THREE.MeshStandardMaterial({
    color: 0xfef3c7,
    emissive: 0xfbbf24,
    emissiveIntensity: 0.92,
    roughness: 0.22,
  });

  const catEyeYellow = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.2,
    roughness: 0.25,
  });
  const chevronMat = new THREE.MeshStandardMaterial({
    map: chevronTex,
    roughness: 0.35,
  });
  const contactShadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.72,
  });

  const nightSignEmissives: THREE.MeshStandardMaterial[] = [];
  const registerNightSign = (
    mat: THREE.MeshStandardMaterial,
    tex: THREE.Texture
  ): THREE.MeshStandardMaterial => {
    mat.emissive = new THREE.Color(0xffffff);
    mat.emissiveMap = tex;
    mat.emissiveIntensity = 0.04;
    nightSignEmissives.push(mat);
    return mat;
  };

  const allDisposables: Array<{ dispose: () => void }> = [
    envTex,
    bumpTex,
    roadExpyTex,
    roadGtTex,
    roadUrbanTex,
    roadHillTex,
    roadLoopRampTex,
    roadExitSlipTex,
    roadExpyRoughTex,
    roadGtRoughTex,
    roadUrbanRoughTex,
    roadHillRoughTex,
    framedAcousticTex,
    greenFenceTex,
    whiteRailTex,
    yellowBlackHoopTex,
    silverPipeRailTex,
    guardrailDiffTex,
    guardrailNormTex,
    greenAntiGlareTex,
    flyoverGreenWhiteTex,
    chdCorrugatedFenceTex,
    viaductConcreteTex,
    viaductNormalTex,
    roadNormalTex,
    shivalikNormalTex,
    breakerTex,
    farmlandTex,
    mountainTex,
    pineBoughTex,
    chirCutoutTex,
    deodarCutoutTex,
    amaltasCutoutTex,
    pinkBlossomCutoutTex,
    eucalyptusCutoutTex,
    kikarCutoutTex,
    bougainvilleaCutoutTex,
    orchardCutoutTex,
    cypressCutoutTex,
    shivalikScrubCutoutTex,
    pineBarkTex,
    chdWhitewashedBarkTex,
    bwBarrierTex,
    ybBarrierTex,
    orangeWorkTex,
    brickPathTex,
    dryStoneTex,
    glassTex,
    aptTex,
    chdTex,
    commTex,
    chevronTex,
    lightConeFadeTex,
    shadowTex,
    skyDomeMat,
    asphaltExpressway,
    asphaltGtRoad,
    asphaltUrban,
    asphaltHill,
    asphaltLoopRamp,
    asphaltExitSlip,
    concreteViaduct,
    njBarrier,
    bwBarrierMat,
    ybBarrierMat,
    pierBumperMat,
    steelGuardrail,
    acousticBarrierMat,
    whitePedestrianRailMat,
    yellowBlackHoopRailMat,
    silverPipeRailMat,
    greenAntiGlareMat,
    flyoverGreenWhitePanelMat,
    chdGreenFenceMat,
    chdCorrugatedFenceMat,
    chdBrickWallMat,
    roadworkOrangeMat,
    shoulderCurb,
    chandigarhSandstone,
    chdBrickPathMat,
    stoneRetainingMat,
    speedBreaker,
    terrainPlains,
    terrainHills,
    snowPeak,
    whiteFacade,
    buildingGlassMat,
    buildingApartmentMat,
    buildingChandigarhMat,
    buildingCommercialMat,
    darkGlass,
    brushedSteel,
    warmTimber,
    stoneWall,
    terracottaRoof,
    dhabaGlow,
    streamWater,
    pineFoliageMat,
    deodarFoliageMat,
    pineTrunkMat,
    chdWhitewashedTrunkMat,
    broadleafFoliageMat,
    pinkBlossomFoliageMat,
    eucalyptusFoliageMat,
    eucalyptusTrunkMat,
    kikarFoliageMat,
    medianPlanterMat,
    bougainvilleaBloomMat,
    shivalikShrubMat,
    orchardFoliageMat,
    cypressTopiaryMat,
    signalYellowMat,
    lampLedCoolMat,
    lampWhiteConeMat,
    lampSodiumWarmMat,
    lampAmberConeMat,
    lampChdWarmMat,
    catEyeYellow,
    chevronMat,
    contactShadowMat,
  ];

  // Attach Phase 5 procedural micro-detail + vertical height fog to terrain materials
  attachTerrainDetailAndFogShader(terrainPlains, heightFogUniforms);
  attachTerrainDetailAndFogShader(terrainHills, heightFogUniforms);

  const dappleUniforms: DappleShadowUniforms = {
    uDappleTime: { value: 0 },
    uDappleStrength: { value: 0.92 },
  };
  attachDappledPineShadowShader(asphaltHill, dappleUniforms);

  // Attach physical height-fog modulation to primary road, structure & foliage materials
  for (const mat of [
    asphaltExpressway,
    asphaltGtRoad,
    asphaltUrban,
    asphaltHill,
    asphaltLoopRamp,
    asphaltExitSlip,
    concreteViaduct,
    snowPeak,
    buildingGlassMat,
    buildingApartmentMat,
    buildingChandigarhMat,
    buildingCommercialMat,
    whiteFacade,
    stoneWall,
    terracottaRoof,
    stoneRetainingMat,
    pineFoliageMat,
    deodarFoliageMat,
    broadleafFoliageMat,
    pinkBlossomFoliageMat,
    eucalyptusFoliageMat,
    kikarFoliageMat,
    bougainvilleaBloomMat,
    shivalikShrubMat,
    orchardFoliageMat,
    pineTrunkMat,
    chdWhitewashedTrunkMat,
    eucalyptusTrunkMat,
  ]) {
    attachHeightFogShader(mat, heightFogUniforms);
  }

  return {
    asphaltExpressway,
    asphaltGtRoad,
    asphaltUrban,
    asphaltHill,
    asphaltLoopRamp,
    asphaltExitSlip,
    concreteViaduct,
    njBarrier,
    bwBarrierMat,
    ybBarrierMat,
    pierBumperMat,
    steelGuardrail,
    acousticBarrierMat,
    whitePedestrianRailMat,
    yellowBlackHoopRailMat,
    silverPipeRailMat,
    greenAntiGlareMat,
    flyoverGreenWhitePanelMat,
    chdGreenFenceMat,
    chdCorrugatedFenceMat,
    chdBrickWallMat,
    roadworkOrangeMat,
    shoulderCurb,
    chandigarhSandstone,
    chdBrickPathMat,
    stoneRetainingMat,
    speedBreaker,
    terrainPlains,
    terrainHills,
    snowPeak,
    whiteFacade,
    buildingGlassMat,
    buildingApartmentMat,
    buildingChandigarhMat,
    buildingCommercialMat,
    darkGlass,
    brushedSteel,
    warmTimber,
    stoneWall,
    terracottaRoof,
    dhabaGlow,
    streamWater,
    streamUniforms,
    pineFoliageMat,
    deodarFoliageMat,
    pineTrunkMat,
    chdWhitewashedTrunkMat,
    broadleafFoliageMat,
    pinkBlossomFoliageMat,
    eucalyptusFoliageMat,
    eucalyptusTrunkMat,
    kikarFoliageMat,
    medianPlanterMat,
    bougainvilleaBloomMat,
    shivalikShrubMat,
    orchardFoliageMat,
    cypressTopiaryMat,
    signalYellowMat,
    lampLedCoolMat,
    lampWhiteConeMat,
    lampSodiumWarmMat,
    lampAmberConeMat,
    lampChdWarmMat,
    catEyeYellow,
    chevronMat,
    contactShadowMat,
    skyDomeMat,
    skyDomeUniforms,
    heightFogUniforms,
    dappleUniforms,
    nightSignEmissives,
    registerNightSign,
    dispose: () => {
      for (const item of allDisposables) item.dispose();
    },
  };
}

export function applyWeatherVisuals(
  weather: WeatherMode,
  timeOfDayOrHours: TimeOfDayMode | number,
  mats: MaterialLibrary,
  scene: THREE.Scene,
  sky: Sky,
  hemi: THREE.HemisphereLight,
  dirLight: THREE.DirectionalLight,
  rainPoints: THREE.Object3D | null,
  altitudeFactor = 0,
  hillVisibility: HillVisibilityMode = 'auto',
  liveWeather?: LiveWeatherOverride | null,
  skyDomeMesh?: THREE.Object3D | null,
  microClimate?: GeofencedMicroClimate | null,
  routeProgress01 = 0,
  elevationM?: number
): LightingResult {
  const skyUniforms = sky.material.uniforms;
  const resolvedElevationM = elevationM ?? 225 + THREE.MathUtils.clamp(altitudeFactor, 0, 1) * 1335;
  const atmosphere = solveAtmosphereState({
    weather,
    timeOfDayOrHours,
    elevationM: resolvedElevationM,
    routeProgress01,
    hillVisibility,
    liveWeather,
    microClimate,
  });

  const { solar, heightFog, mountainWeather, sky: skyColors } = atmosphere;
  const sunVec = new THREE.Vector3(solar.direction.x, solar.direction.y, solar.direction.z);

  if (rainPoints) {
    rainPoints.visible = mountainWeather.torrentialRainStrength > 0.08;
  }

  // Update GLSL Atmospheric Sky Dome uniforms
  mats.skyDomeUniforms.uSunDir.value.copy(sunVec);
  mats.skyDomeUniforms.uZenithColor.value.setHex(skyColors.zenithHex);
  mats.skyDomeUniforms.uMidSkyColor.value.setHex(skyColors.midSkyHex);
  mats.skyDomeUniforms.uHorizonColor.value.setHex(skyColors.horizonHex);
  mats.skyDomeUniforms.uFogColor.value.setHex(heightFog.fogHex);
  mats.skyDomeUniforms.uCloudLitColor.value.setHex(skyColors.cloudLitHex);
  mats.skyDomeUniforms.uCloudShadowColor.value.setHex(skyColors.cloudShadowHex);
  mats.skyDomeUniforms.uSunGlowColor.value.setHex(skyColors.sunGlowHex);
  mats.skyDomeUniforms.uCloudCoverage.value = skyColors.cloudCoverage;
  mats.skyDomeUniforms.uHorizonMist.value = heightFog.horizonMistStrength;
  mats.skyDomeUniforms.uStarVisibility.value = skyColors.starVisibility;
  mats.skyDomeUniforms.uSunGlowStrength.value = skyColors.sunGlowStrength;
  mats.skyDomeUniforms.uOvercast.value = mountainWeather.overcastFactor;
  mats.skyDomeUniforms.uOpacity.value = skyColors.skyDomeOpacity;

  if (skyDomeMesh) {
    skyDomeMesh.visible = true;
  }

  // Update Shared Vertical Height Fog uniforms
  mats.heightFogUniforms.uHeightFogColor.value.setHex(heightFog.heightFogHex);
  mats.heightFogUniforms.uHeightFogDensity.value = heightFog.heightFogDensity;
  mats.heightFogUniforms.uHeightFogFalloff.value = heightFog.heightFogFalloffM;
  mats.heightFogUniforms.uDistanceFogDensity.value = heightFog.distanceFogDensity;

  scene.environmentIntensity = atmosphere.envIntensity;
  sky.visible = solar.elevDeg > -3.5 && !skyDomeMesh;

  hemi.color.setHex(atmosphere.hemiSkyHex);
  hemi.groundColor.setHex(atmosphere.hemiGroundHex);
  hemi.intensity = atmosphere.hemiIntensity;
  dirLight.color.setHex(atmosphere.dirColorHex);
  dirLight.intensity = atmosphere.dirIntensity;

  skyUniforms['turbidity'].value = atmosphere.turbidity;
  skyUniforms['rayleigh'].value = atmosphere.rayleigh;
  skyUniforms['mieCoefficient'].value = atmosphere.mie;
  if (skyUniforms['mieDirectionalG']) {
    skyUniforms['mieDirectionalG'].value = atmosphere.mieG;
  }
  skyUniforms['sunPosition'].value.copy(sunVec);
  dirLight.position
    .copy(
      solar.elevDeg < 0
        ? new THREE.Vector3(-0.35, 0.72, 0.58).normalize()
        : sunVec
    )
    .multiplyScalar(380);

  if (scene.background instanceof THREE.Color) {
    scene.background.setHex(heightFog.fogHex);
  } else {
    scene.background = new THREE.Color(heightFog.fogHex);
  }
  if (scene.fog instanceof THREE.FogExp2) {
    scene.fog.color.setHex(heightFog.fogHex);
    scene.fog.density = heightFog.distanceFogDensity;
  }

  // Road surface wetness & specular response (smoothly reactive on rain/mist)
  const wet = mountainWeather.asphaltWetness;
  const roadRoughExpy = THREE.MathUtils.lerp(0.76, 0.20, wet);
  const roadRoughGt = THREE.MathUtils.lerp(0.88, 0.27, wet);
  const roadRoughUrban = THREE.MathUtils.lerp(0.80, 0.22, wet);
  const roadRoughHill = THREE.MathUtils.lerp(0.84, 0.24, wet);
  // Asphalt and water are dielectric surfaces; wetness primarily changes roughness.
  const roadMetal = 0.015;

  mats.asphaltExpressway.roughness = roadRoughExpy;
  mats.asphaltExpressway.metalness = roadMetal;
  mats.asphaltGtRoad.roughness = roadRoughGt;
  mats.asphaltGtRoad.metalness = roadMetal * 0.8;
  mats.asphaltUrban.roughness = roadRoughUrban;
  mats.asphaltUrban.metalness = roadMetal;
  mats.asphaltHill.roughness = roadRoughHill;
  mats.asphaltHill.metalness = roadMetal;
  mats.asphaltLoopRamp.roughness = THREE.MathUtils.clamp(roadRoughExpy + 0.05, 0.22, 0.88);
  mats.asphaltLoopRamp.metalness = roadMetal;
  mats.asphaltExitSlip.roughness = THREE.MathUtils.clamp(roadRoughExpy + 0.03, 0.22, 0.86);
  mats.asphaltExitSlip.metalness = roadMetal;

  // Dynamic highway luminaire, white glow cones, retro-reflective signboards, cat's-eye & seasonal biome foliage tint
  const { lampBoost, coneOpacity, signGlow, presetMode: timeOfDay } = atmosphere;
  mats.lampLedCoolMat.emissiveIntensity = Math.max(1.4, lampBoost * 2.15);
  mats.lampWhiteConeMat.visible = coneOpacity > 0.005;
  mats.lampWhiteConeMat.opacity = coneOpacity * 0.55;
  mats.lampSodiumWarmMat.emissiveIntensity = Math.max(1.05, lampBoost * 1.65);
  mats.lampAmberConeMat.visible = coneOpacity > 0.005;
  mats.lampAmberConeMat.opacity = coneOpacity * 0.5;
  mats.lampChdWarmMat.emissiveIntensity = Math.max(0.85, lampBoost * 1.45);
  mats.catEyeYellow.emissiveIntensity = Math.max(0.85, lampBoost * 1.15);
  mats.dhabaGlow.emissiveIntensity = Math.max(0.7, lampBoost * 0.9);
  for (const signMat of mats.nightSignEmissives) {
    signMat.emissiveIntensity = signGlow;
  }

  // Seasonal biome palette modulation + dewy monsoon/winter hill freshness
  const effectivePalette =
    weather === 'auto' && microClimate
      ? microClimate.physicsWeather
      : weather;
  const isDewy = effectivePalette === 'monsoon' || effectivePalette === 'winter';
  mats.terrainHills.roughness =
    effectivePalette === 'monsoon' ? 0.48 : effectivePalette === 'winter' ? 0.58 : 0.68;
  mats.pineFoliageMat.roughness = isDewy ? 0.54 : 0.72;
  mats.deodarFoliageMat.roughness = isDewy ? 0.50 : 0.70;
  mats.shivalikShrubMat.roughness = isDewy ? 0.52 : 0.70;

  if (effectivePalette === 'monsoon') {
    mats.terrainPlains.color.setHex(0xd6f0d0);
    mats.terrainHills.color.setHex(0xe8fae4);
    mats.pineFoliageMat.color.setHex(0xebffeb);
    mats.deodarFoliageMat.color.setHex(0xe4fbed);
    mats.broadleafFoliageMat.color.setHex(0xe4fce2);
    mats.kikarFoliageMat.color.setHex(0xd8f2d4);
  } else if (effectivePalette === 'golden' || timeOfDay === 'golden') {
    mats.terrainPlains.color.setHex(0xffe7c4);
    mats.terrainHills.color.setHex(0xfff0d8);
    mats.pineFoliageMat.color.setHex(0xfff0d4);
    mats.deodarFoliageMat.color.setHex(0xfcead0);
    mats.broadleafFoliageMat.color.setHex(0xffefd2);
    mats.kikarFoliageMat.color.setHex(0xfce6be);
  } else if (effectivePalette === 'winter') {
    mats.terrainPlains.color.setHex(0xe2e9ef);
    mats.terrainHills.color.setHex(0xe0f2e8);
    mats.pineFoliageMat.color.setHex(0xdaf0e2);
    mats.deodarFoliageMat.color.setHex(0xd4ede4);
    mats.broadleafFoliageMat.color.setHex(0xe3ebe6);
    mats.kikarFoliageMat.color.setHex(0xe5e0d4);
  } else {
    mats.terrainPlains.color.setHex(0xfef8ee);
    mats.terrainHills.color.setHex(0xffffff);
    mats.pineFoliageMat.color.setHex(0xffffff);
    mats.deodarFoliageMat.color.setHex(0xffffff);
    mats.broadleafFoliageMat.color.setHex(0xffffff);
    mats.kikarFoliageMat.color.setHex(0xffffff);
  }

  return {
    exposure: atmosphere.exposure,
    headlightsOn: atmosphere.headlightsOn,
    atmosphere,
  };
}
