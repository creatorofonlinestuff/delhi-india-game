import * as THREE from 'three';
import {
  evaluateContinuousTimeLighting,
  formatClockAmPm,
  presetModeToTimeHours,
} from '../sim/timeOfDay';
import {
  CameraMode,
  PlayerVehicleState,
  TimeOfDayMode,
  WeatherMode,
} from '../sim/vehiclePhysics';
import { COCKPIT_VISUAL_CONFIG } from '../config';
import { MaterialLibrary } from './materials';
import {
  computeWindshieldMistOpacity,
  computeWiperSweepAngles,
  WIPER_PARKED_ANGLE_RAD,
} from './cockpitMotion';

export interface PlayerCockpit {
  group: THREE.Group;
  hudCluster3D: THREE.Group;
  steeringWheelPivot: THREE.Group;
  wiperLeftPivot: THREE.Group;
  wiperRightPivot: THREE.Group;
  mirrorGroup: THREE.Group;
  baseMirrorPos: THREE.Vector3;
  windshieldGlassMat: THREE.MeshBasicMaterial;
  clusterCanvas: HTMLCanvasElement;
  clusterCtx: CanvasRenderingContext2D;
  clusterTex: THREE.CanvasTexture;
  rearMirrorMat: THREE.MeshStandardMaterial;
  orvmMirrorMat: THREE.MeshStandardMaterial;
  mirrorRT: THREE.WebGLRenderTarget | null;
  mirrorCam: THREE.PerspectiveCamera | null;
  mirrorCanvas: HTMLCanvasElement | null;
  mirrorCtx: CanvasRenderingContext2D | null;
  mirrorTex: THREE.CanvasTexture | null;
  lastClusterKey: string;
  frameCounter: number;
  lastSwMirrorMs: number;
  dispose: () => void;
}

export interface ClusterDisplayData {
  speedText: string;
  gearText: 'D' | 'R' | 'P';
  tempText: string;
  elevationText: string;
  roadBadge: string;
  clockText: string;
  rpmRatio: number;
}

export function formatClusterSnapshot(
  speedKmh: number,
  elevationM: number,
  roadName: string,
  timeOfDayHours = 17.0
): ClusterDisplayData {
  const absSpeed = Math.abs(speedKmh);
  const rounded = Math.round(absSpeed);
  const gearText: 'D' | 'R' | 'P' =
    speedKmh < -1.5 ? 'R' : rounded === 0 ? 'P' : 'D';
  // Realistic North Indian plains (28°C -> 22°C) to Kasauli 1,560m cool pine air (17°C)
  const tempC = Math.round(
    THREE.MathUtils.clamp(24 - Math.max(0, elevationM - 250) * 0.0055, 15, 29)
  );
  const badgeMatch = roadName.match(
    /(NH-?\s?\d+[A-Z]*|NE-?\d+|KMP|UER-?\s?II|SPR|SECTOR \d+|TATA MYST|DHARAMPUR|NAHAN R(?:OA)?D)/i
  );
  const roadBadge = badgeMatch
    ? badgeMatch[1].toUpperCase().replace('NAHAN ROAD', 'NAHAN RD')
    : roadName.slice(0, 11).trim().toUpperCase();
  const gearStep = (absSpeed % 36) / 36;
  const rpmRatio =
    rounded < 2
      ? 0.16
      : THREE.MathUtils.clamp(0.28 + gearStep * 0.56 + (absSpeed / 180) * 0.2, 0.2, 0.94);

  return {
    speedText: String(rounded),
    gearText,
    tempText: `${tempC}°C`,
    elevationText: `${Math.round(elevationM)} m`,
    roadBadge,
    clockText: formatClockAmPm(timeOfDayHours),
    rpmRatio,
  };
}

function makeDashboardGrainTextures(): {
  diffuse: THREE.CanvasTexture;
  roughness: THREE.CanvasTexture;
} {
  const size = 256;
  const dCanvas = document.createElement('canvas');
  dCanvas.width = size;
  dCanvas.height = size;
  const dCtx = dCanvas.getContext('2d')!;

  const rCanvas = document.createElement('canvas');
  rCanvas.width = size;
  rCanvas.height = size;
  const rCtx = rCanvas.getContext('2d')!;

  const dImg = dCtx.createImageData(size, size);
  const rImg = rCtx.createImageData(size, size);

  let seed = 7717;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      const cell =
        Math.sin(x * 0.68 + Math.cos(y * 0.52) * 1.4) * 5 +
        (rand() - 0.5) * 18;
      const base = Math.max(18, Math.min(54, Math.round(33 + cell)));
      dImg.data[idx] = base;
      dImg.data[idx + 1] = base + 2;
      dImg.data[idx + 2] = base + 5;
      dImg.data[idx + 3] = 255;

      const rough = Math.max(145, Math.min(235, Math.round(192 - cell * 2.1)));
      rImg.data[idx] = rough;
      rImg.data[idx + 1] = rough;
      rImg.data[idx + 2] = rough;
      rImg.data[idx + 3] = 255;
    }
  }

  dCtx.putImageData(dImg, 0, 0);
  rCtx.putImageData(rImg, 0, 0);

  const diffuse = new THREE.CanvasTexture(dCanvas);
  diffuse.colorSpace = THREE.SRGBColorSpace;
  diffuse.wrapS = THREE.RepeatWrapping;
  diffuse.wrapT = THREE.RepeatWrapping;
  diffuse.repeat.set(6, 4);

  const roughness = new THREE.CanvasTexture(rCanvas);
  roughness.colorSpace = THREE.NoColorSpace;
  roughness.wrapS = THREE.RepeatWrapping;
  roughness.wrapT = THREE.RepeatWrapping;
  roughness.repeat.set(6, 4);

  return { diffuse, roughness };
}

function makeWindshieldFritTexture(): THREE.CanvasTexture {
  const w = 512;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, w, h);

  // Subtle top sun-visor ceramic frit fading smoothly into transparent glass
  const topGrad = ctx.createLinearGradient(0, 0, 0, 34);
  topGrad.addColorStop(0, 'rgba(10, 13, 18, 0.72)');
  topGrad.addColorStop(0.55, 'rgba(10, 13, 18, 0.22)');
  topGrad.addColorStop(1, 'rgba(10, 13, 18, 0)');
  ctx.fillStyle = topGrad;
  ctx.fillRect(0, 0, w, 34);

  // Fine dotted ceramic frit around mirror mount
  ctx.fillStyle = 'rgba(12, 15, 22, 0.28)';
  for (let x = 238; x < 284; x += 4) {
    for (let y = 4; y < 24; y += 4) {
      const dist = Math.hypot((x - 261) * 0.8, y - 4);
      if (dist < 20) {
        ctx.beginPath();
        ctx.arc(x, y, 0.75, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  // Faint diagonal wiper arc & right-edge dust speckles (never obscuring center sightline)
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.045)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(140, 260, 225, -Math.PI * 0.82, -Math.PI * 0.18);
  ctx.stroke();

  let seed = 3191;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  ctx.fillStyle = 'rgba(226, 232, 240, 0.14)';
  for (let i = 0; i < 65; i++) {
    const sx = w * 0.74 + rand() * (w * 0.24);
    const sy = rand() * h;
    ctx.fillRect(sx, sy, 1.4, 1.4);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function drawDigitalCluster(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  data: ClusterDisplayData,
  headlightsOn: boolean
): void {
  ctx.fillStyle = '#060a12';
  ctx.fillRect(0, 0, w, h);

  // Crisp subtle instrument bezel glow
  const bg = ctx.createRadialGradient(w * 0.5, h * 0.54, 24, w * 0.5, h * 0.54, 245);
  bg.addColorStop(0, '#0f1b2d');
  bg.addColorStop(1, '#04070d');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Outer dual digital gauge arcs (left RPM / right Speed)
  const drawArcGauge = (
    cx: number,
    cy: number,
    r: number,
    startAng: number,
    endAng: number,
    fillFrac: number,
    accent: string
  ) => {
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startAng, endAng);
    ctx.stroke();

    const activeEnd = startAng + (endAng - startAng) * Math.max(0.04, fillFrac);
    ctx.strokeStyle = accent;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.arc(cx, cy, r, startAng, activeEnd);
    ctx.stroke();

    // Tick marks
    ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
    ctx.lineWidth = 2;
    for (let i = 0; i <= 8; i++) {
      const a = startAng + ((endAng - startAng) * i) / 8;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * (r - 12), cy + Math.sin(a) * (r - 12));
      ctx.lineTo(cx + Math.cos(a) * (r - 4), cy + Math.sin(a) * (r - 4));
      ctx.stroke();
    }
  };

  drawArcGauge(106, 134, 72, Math.PI * 0.72, Math.PI * 1.92, data.rpmRatio, '#38bdf8');
  const speedFrac = Math.min(1, Number(data.speedText) / 160);
  drawArcGauge(w - 106, 134, 72, Math.PI * 1.08, Math.PI * 2.28, speedFrac, '#f8fafc');

  // Top telemetry bar: Gear, headlamp indicator, temp
  ctx.fillStyle = '#e2e8f0';
  ctx.font = '800 22px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.gearText, 198, 34);

  // Green headlamp telltale
  ctx.fillStyle = headlightsOn ? '#4ade80' : '#334155';
  ctx.beginPath();
  ctx.arc(256, 34, 6, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '700 20px system-ui, sans-serif';
  ctx.fillText(data.tempText, 318, 34);

  // Center digital speed readout
  ctx.fillStyle = '#ffffff';
  ctx.font = '900 72px system-ui, sans-serif';
  ctx.fillText(data.speedText, w * 0.5, 118);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '600 18px system-ui, sans-serif';
  ctx.fillText('km/h', w * 0.5, 166);

  // Bottom road badge, live AM/PM clock, & altitude
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(data.roadBadge, 80, 224);

  ctx.fillStyle = '#fbbf24';
  ctx.font = '700 15px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(data.clockText, w * 0.5, 224);

  ctx.fillStyle = '#cbd5e1';
  ctx.textAlign = 'right';
  ctx.fillText(data.elevationText, w - 80, 224);
}

function drawSoftwareMirrorCanvas(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  state: PlayerVehicleState,
  timeOfDay: TimeOfDayMode | number,
  weather: WeatherMode,
  isHill: boolean,
  hasTrafficBehind: boolean
): void {
  const hours = typeof timeOfDay === 'number' ? timeOfDay : presetModeToTimeHours(timeOfDay);
  const lighting = evaluateContinuousTimeLighting(hours, weather, isHill ? 0.6 : 0.08);
  const isNight = lighting.elevDeg < 0.5;
  const isRain = weather === 'monsoon';

  const skyTop = lighting.skyDomeTheme.zenithHex;
  const skyBot = lighting.skyDomeTheme.horizonHex;

  const grad = ctx.createLinearGradient(0, 0, 0, h * 0.58);
  grad.addColorStop(0, skyTop);
  grad.addColorStop(1, skyBot);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h * 0.58);

  // Ground/mountain shoulders behind the car smoothly shaded by solar elevation
  const dayFactor = THREE.MathUtils.clamp((lighting.elevDeg + 6) / 24, 0, 1);
  const groundColor = new THREE.Color(0x0b1410).lerp(
    new THREE.Color(isHill ? 0x2c4928 : 0x4b6338),
    dayFactor
  );
  ctx.fillStyle = `#${groundColor.getHexString()}`;
  ctx.fillRect(0, h * 0.56, w, h * 0.44);

  // Curve shift responsive to steering angle
  const curve = -state.steerAngle * 95;
  const horizonY = h * 0.56;
  const vpX = w * 0.5 + curve;

  // Perspective rear tarmac trapezoid
  ctx.fillStyle = isNight ? '#11161f' : isRain ? '#1e242c' : '#2a2f38';
  ctx.beginPath();
  ctx.moveTo(w * 0.08, h);
  ctx.lineTo(w * 0.92, h);
  ctx.lineTo(vpX + 18, horizonY);
  ctx.lineTo(vpX - 18, horizonY);
  ctx.closePath();
  ctx.fill();

  // Rear centerlines (double-white on hill, dashed white on expressway)
  if (isHill) {
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.85)';
    ctx.lineWidth = 2;
    for (const off of [-3, 3]) {
      ctx.beginPath();
      ctx.moveTo(w * 0.5 + off * 2.2, h);
      ctx.lineTo(vpX + off * 0.5, horizonY);
      ctx.stroke();
    }
    // Mountain pine silhouettes along hills behind
    ctx.fillStyle = isNight ? '#0a160c' : '#1b381d';
    for (let px = 8; px < w; px += 22) {
      const ph = 14 + ((px * 13) % 20);
      ctx.beginPath();
      ctx.moveTo(px - 8, horizonY + 2);
      ctx.lineTo(px, horizonY - ph);
      ctx.lineTo(px + 8, horizonY + 2);
      ctx.closePath();
      ctx.fill();
    }
  } else {
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.78)';
    ctx.lineWidth = 2;
    ctx.setLineDash([7, 7]);
    ctx.beginPath();
    ctx.moveTo(w * 0.5, h);
    ctx.lineTo(vpX, horizonY);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Edge shoulder lines
  ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(w * 0.14, h);
  ctx.lineTo(vpX - 15, horizonY);
  ctx.moveTo(w * 0.86, h);
  ctx.lineTo(vpX + 15, horizonY);
  ctx.stroke();

  if (hasTrafficBehind) {
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(vpX - 14, horizonY + 12, 16, 10);
    ctx.fillStyle = '#fef9c3';
    ctx.fillRect(vpX - 12, horizonY + 16, 3, 2);
    ctx.fillRect(vpX - 3, horizonY + 16, 3, 2);
  }
}

export function createPlayerCockpit(
  mats: MaterialLibrary,
  isSoftwareGl: boolean
): PlayerCockpit {
  const group = new THREE.Group();
  group.name = 'PlayerRhdCockpit';
  const hudCluster3D = new THREE.Group();
  hudCluster3D.name = 'CockpitHudCluster3D';
  group.add(hudCluster3D);

  const { diffuse: dashTex, roughness: dashRoughTex } = makeDashboardGrainTextures();
  const fritTex = makeWindshieldFritTexture();

  const dashMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: dashTex,
    roughnessMap: dashRoughTex,
    roughness: 0.92,
    metalness: 0.05,
  });
  const lowerDashMat = new THREE.MeshStandardMaterial({
    color: 0x14181e,
    roughnessMap: dashRoughTex,
    roughness: 0.94,
    metalness: 0.04,
  });
  const leatherMat = new THREE.MeshStandardMaterial({
    color: 0x16191e,
    roughnessMap: dashRoughTex,
    roughness: 0.68,
    metalness: 0.08,
  });
  const pillarMat = new THREE.MeshStandardMaterial({
    color: 0x1a1d24,
    roughness: 0.88,
    metalness: 0.05,
  });
  const silverTrimMat = mats.brushedSteel;
  const ventLouverMat = new THREE.MeshStandardMaterial({
    color: 0x0b0e12,
    roughness: 0.72,
    metalness: 0.25,
  });

  // Slim exterior windshield cowl base under wipers (stays visible even when desktop 2D HUD replaces 3D dash)
  const cowlCfg = COCKPIT_VISUAL_CONFIG.hood;
  const exteriorWiperCowl = new THREE.Mesh(
    new THREE.BoxGeometry(cowlCfg.cowlW, cowlCfg.cowlH, cowlCfg.cowlD),
    lowerDashMat
  );
  exteriorWiperCowl.position.set(0, cowlCfg.cowlY, cowlCfg.cowlZ);
  group.add(exteriorWiperCowl);

  // 1. Upper Textured Dashboard Pad + Recessed Molded Cowling (inside hudCluster3D)
  const upperDash = new THREE.Mesh(
    new THREE.BoxGeometry(1.82, 0.13, 0.44),
    dashMat
  );
  upperDash.position.set(0, 0.93, -0.78);
  upperDash.rotation.x = 0.05;
  hudCluster3D.add(upperDash);

  const dashBrow = new THREE.Mesh(
    new THREE.BoxGeometry(1.78, 0.04, 0.16),
    dashMat
  );
  dashBrow.position.set(0, 0.99, -0.62);
  dashBrow.rotation.x = 0.12;
  hudCluster3D.add(dashBrow);

  const lowerDash = new THREE.Mesh(
    new THREE.BoxGeometry(1.76, 0.26, 0.22),
    lowerDashMat
  );
  lowerDash.position.set(0, 0.80, -0.62);
  hudCluster3D.add(lowerDash);

  // Center console bridge + gear bay
  const centerConsole = new THREE.Mesh(
    new THREE.BoxGeometry(0.30, 0.26, 0.76),
    lowerDashMat
  );
  centerConsole.position.set(0, 0.68, -0.24);
  hudCluster3D.add(centerConsole);

  // Sleek recessed instrument binnacle cowl behind the screen (RHD x = +0.38)
  const binnacleHood = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.17, 0.16),
    dashMat
  );
  binnacleHood.position.set(0.38, 1.075, -0.68);
  hudCluster3D.add(binnacleHood);

  const binnacleVisor = new THREE.Mesh(
    new THREE.BoxGeometry(0.44, 0.024, 0.20),
    dashMat
  );
  binnacleVisor.position.set(0.38, 1.168, -0.59);
  binnacleVisor.rotation.x = 0.10;
  hudCluster3D.add(binnacleVisor);

  // 2. Dynamic Digital Instrument Cluster Screen (512x256) clearly framed inside steering wheel
  const clusterCanvas = document.createElement('canvas');
  clusterCanvas.width = 512;
  clusterCanvas.height = 256;
  const clusterCtx = clusterCanvas.getContext('2d')!;
  const clusterTex = new THREE.CanvasTexture(clusterCanvas);
  clusterTex.colorSpace = THREE.SRGBColorSpace;

  const initialCluster = formatClusterSnapshot(0, 225, 'SPR GURUGRAM');
  drawDigitalCluster(clusterCtx, 512, 256, initialCluster, false);
  clusterTex.needsUpdate = true;

  const clusterMat = new THREE.MeshBasicMaterial({
    map: clusterTex,
  });
  const clusterBezel = new THREE.Mesh(
    new THREE.BoxGeometry(0.385, 0.168, 0.018),
    silverTrimMat
  );
  clusterBezel.position.set(0.38, 1.072, -0.585);
  clusterBezel.rotation.x = -0.10;
  hudCluster3D.add(clusterBezel);

  const clusterScreen = new THREE.Mesh(
    new THREE.PlaneGeometry(0.365, 0.152),
    clusterMat
  );
  clusterScreen.position.set(0.38, 1.072, -0.573);
  clusterScreen.rotation.x = -0.10;
  hudCluster3D.add(clusterScreen);

  // 3. Silver-Trimmed Horizontal AC Vents proud on lower-upper dash fascia
  const addAcVent = (vx: number, vy: number, vz: number, vw: number, vh: number, rotY = 0) => {
    const ventGroup = new THREE.Group();
    ventGroup.position.set(vx, vy, vz);
    ventGroup.rotation.y = rotY;
    const bezel = new THREE.Mesh(
      new THREE.BoxGeometry(vw + 0.025, vh + 0.02, 0.03),
      silverTrimMat
    );
    const recess = new THREE.Mesh(
      new THREE.BoxGeometry(vw, vh, 0.036),
      ventLouverMat
    );
    ventGroup.add(bezel, recess);
    for (const ly of [-vh * 0.24, 0, vh * 0.24]) {
      const slat = new THREE.Mesh(
        new THREE.BoxGeometry(vw - 0.015, 0.008, 0.042),
        silverTrimMat
      );
      slat.position.y = ly;
      ventGroup.add(slat);
    }
    hudCluster3D.add(ventGroup);
  };
  addAcVent(-0.08, 0.915, -0.495, 0.38, 0.072);
  addAcVent(0.71, 0.925, -0.495, 0.16, 0.068, -0.18);
  addAcVent(-0.64, 0.915, -0.505, 0.16, 0.068, 0.18);

  // 4. RHD Leather-Wrapped Steering Wheel + Multi-Function Spokes + Column (x = +0.38)
  const columnHousing = new THREE.Mesh(
    new THREE.CylinderGeometry(0.055, 0.065, 0.24, 14),
    lowerDashMat
  );
  columnHousing.rotation.x = Math.PI / 2 - 0.34;
  columnHousing.position.set(0.38, 0.99, -0.45);
  hudCluster3D.add(columnHousing);

  // Stalks behind wheel
  const rightStalk = new THREE.Mesh(
    new THREE.BoxGeometry(0.11, 0.018, 0.02),
    lowerDashMat
  );
  rightStalk.position.set(0.49, 1.00, -0.40);
  rightStalk.rotation.z = 0.18;
  hudCluster3D.add(rightStalk);

  const steeringWheelPivot = new THREE.Group();
  steeringWheelPivot.position.set(0.38, 1.01, -0.34);
  steeringWheelPivot.rotation.x = -0.34;

  const rim = new THREE.Mesh(
    new THREE.TorusGeometry(0.172, 0.019, 14, 36),
    leatherMat
  );
  steeringWheelPivot.add(rim);

  const hub = new THREE.Mesh(
    new THREE.CylinderGeometry(0.062, 0.068, 0.048, 20),
    leatherMat
  );
  hub.rotation.x = Math.PI / 2;
  steeringWheelPivot.add(hub);

  const emblemRing = new THREE.Mesh(
    new THREE.TorusGeometry(0.024, 0.004, 8, 20),
    silverTrimMat
  );
  emblemRing.position.z = 0.026;
  steeringWheelPivot.add(emblemRing);

  // 3 sculpted spokes (left, right, bottom)
  for (const sx of [-0.098, 0.098]) {
    const spoke = new THREE.Mesh(
      new THREE.BoxGeometry(0.11, 0.036, 0.022),
      leatherMat
    );
    spoke.position.set(sx, -0.008, 0.005);
    spoke.rotation.z = sx < 0 ? 0.14 : -0.14;
    const accent = new THREE.Mesh(
      new THREE.BoxGeometry(0.09, 0.012, 0.026),
      silverTrimMat
    );
    accent.position.set(sx, -0.022, 0.006);
    accent.rotation.z = spoke.rotation.z;
    steeringWheelPivot.add(spoke, accent);
  }
  const bottomSpoke = new THREE.Mesh(
    new THREE.BoxGeometry(0.042, 0.11, 0.022),
    silverTrimMat
  );
  bottomSpoke.position.set(0, -0.10, 0.005);
  steeringWheelPivot.add(bottomSpoke);
  hudCluster3D.add(steeringWheelPivot);

  // 5. Slim Windshield A-Pillars, Headliner Brow, Full-Span Frit & Low-Parked Wipers
  const pCfg = COCKPIT_VISUAL_CONFIG.pillar;
  const sillCfg = COCKPIT_VISUAL_CONFIG.doorSill;
  const hlCfg = COCKPIT_VISUAL_CONFIG.headliner;
  const wsCfg = COCKPIT_VISUAL_CONFIG.windshield;
  const wiperCfg = COCKPIT_VISUAL_CONFIG.wipers;
  const mirrorCfg = COCKPIT_VISUAL_CONFIG.rearMirror;
  const orvmCfg = COCKPIT_VISUAL_CONFIG.orvm;

  for (const side of [-1, 1]) {
    const pillar = new THREE.Mesh(
      new THREE.BoxGeometry(pCfg.width, pCfg.height, pCfg.depth),
      pillarMat
    );
    pillar.position.set(side * pCfg.xOffset, pCfg.y, pCfg.z);
    pillar.rotation.x = pCfg.rotX;
    pillar.rotation.z = -side * pCfg.rotZ;
    group.add(pillar);

    // Slim door upper sill
    const doorSill = new THREE.Mesh(
      new THREE.BoxGeometry(sillCfg.width, sillCfg.height, sillCfg.depth),
      lowerDashMat
    );
    doorSill.position.set(side * sillCfg.xOffset, sillCfg.y, sillCfg.z);
    group.add(doorSill);
  }

  const headliner = new THREE.Mesh(
    new THREE.BoxGeometry(hlCfg.width, hlCfg.height, hlCfg.depth),
    pillarMat
  );
  headliner.position.set(0, hlCfg.y, hlCfg.z);
  group.add(headliner);

  const fritPlane = new THREE.Mesh(
    new THREE.PlaneGeometry(2.05, 0.88),
    new THREE.MeshBasicMaterial({
      map: fritTex,
      transparent: true,
      depthWrite: false,
    })
  );
  fritPlane.position.set(0, wsCfg.fritY, wsCfg.fritZ);
  fritPlane.rotation.x = wsCfg.rakeRad;
  group.add(fritPlane);

  const windshieldGlassMat = new THREE.MeshBasicMaterial({
    color: 0xcfe8ff,
    transparent: true,
    opacity: 0.02,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const windshieldGlass = new THREE.Mesh(
    new THREE.PlaneGeometry(2.02, 0.88),
    windshieldGlassMat
  );
  windshieldGlass.position.set(0, wsCfg.glassY, wsCfg.glassZ);
  windshieldGlass.rotation.x = wsCfg.rakeRad;
  group.add(windshieldGlass);

  // Bottom-hinged windshield wiper arms aligned to windshield rake plane
  const wiperMount = new THREE.Group();
  wiperMount.position.set(0, wiperCfg.mountY, wiperCfg.mountZ);
  wiperMount.rotation.x = wiperCfg.rakeRad;
  group.add(wiperMount);

  const buildWiperPivot = (pivotX: number, armLen: number): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(pivotX, 0, 0);
    const hub = new THREE.Mesh(
      new THREE.CylinderGeometry(0.015, 0.019, 0.02, 10),
      lowerDashMat
    );
    hub.rotation.x = Math.PI / 2;
    const arm = new THREE.Mesh(
      new THREE.BoxGeometry(0.013, armLen, 0.013),
      lowerDashMat
    );
    arm.position.set(0, armLen * 0.5, 0.008);
    const blade = new THREE.Mesh(
      new THREE.BoxGeometry(0.012, armLen * 0.82, 0.012),
      pillarMat
    );
    blade.position.set(0.012, armLen * 0.68, 0.015);
    pivot.add(hub, arm, blade);
    pivot.rotation.z = WIPER_PARKED_ANGLE_RAD;
    wiperMount.add(pivot);
    return pivot;
  };

  const wiperLeftPivot = buildWiperPivot(wiperCfg.leftX, wiperCfg.leftLen);
  const wiperRightPivot = buildWiperPivot(wiperCfg.rightX, wiperCfg.rightLen);

  // 6. Live Rear-View Mirror + Right-Side ORVM Mirror Setup
  let mirrorRT: THREE.WebGLRenderTarget | null = null;
  let mirrorCam: THREE.PerspectiveCamera | null = null;
  let mirrorCanvas: HTMLCanvasElement | null = null;
  let mirrorCtx: CanvasRenderingContext2D | null = null;
  let mirrorTex: THREE.CanvasTexture | null = null;

  if (isSoftwareGl) {
    mirrorCanvas = document.createElement('canvas');
    mirrorCanvas.width = 256;
    mirrorCanvas.height = 128;
    mirrorCtx = mirrorCanvas.getContext('2d')!;
    mirrorTex = new THREE.CanvasTexture(mirrorCanvas);
    mirrorTex.colorSpace = THREE.SRGBColorSpace;
  } else {
    mirrorRT = new THREE.WebGLRenderTarget(256, 128, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: true,
    });
    mirrorCam = new THREE.PerspectiveCamera(48, 2.2, 0.5, 550);
    mirrorCam.position.set(0, 1.54, 0.55);
    mirrorCam.lookAt(0, 1.48, 45);
  }

  const mirrorMap = isSoftwareGl ? mirrorTex! : mirrorRT!.texture;

  const rearMirrorMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: mirrorMap,
    roughness: 0.08,
    metalness: 0.15,
    emissive: 0xffffff,
    emissiveMap: mirrorMap,
    emissiveIntensity: isSoftwareGl ? 0.35 : 0.48,
  });

  // Hanging center interior rear-view mirror (tucked high under slim headliner)
  const mirrorGroup = new THREE.Group();
  mirrorGroup.position.set(mirrorCfg.x, mirrorCfg.y, mirrorCfg.z);
  mirrorGroup.lookAt(mirrorCfg.lookAtX, mirrorCfg.lookAtY, mirrorCfg.lookAtZ);

  const mirrorStem = new THREE.Mesh(
    new THREE.BoxGeometry(mirrorCfg.stemW, mirrorCfg.stemH, mirrorCfg.stemD),
    lowerDashMat
  );
  mirrorStem.position.set(0, mirrorCfg.stemY, -0.008);
  const mirrorBezel = new THREE.Mesh(
    new THREE.BoxGeometry(mirrorCfg.bezelW, mirrorCfg.bezelH, mirrorCfg.bezelD),
    lowerDashMat
  );
  const mirrorGlassGeo = new THREE.PlaneGeometry(mirrorCfg.glassW, mirrorCfg.glassH);
  // Flip horizontal UVs for real mirror reflection orientation when using live camera render
  if (!isSoftwareGl) {
    const uvAttr = mirrorGlassGeo.attributes.uv;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setX(i, 1 - uvAttr.getX(i));
    }
  }
  const mirrorGlass = new THREE.Mesh(mirrorGlassGeo, rearMirrorMat);
  mirrorGlass.position.z = mirrorCfg.glassZ;
  mirrorGroup.add(mirrorStem, mirrorBezel, mirrorGlass);
  group.add(mirrorGroup);

  // Slim right-side ORVM housing & mirror glass tucked outward at lower-right edge
  const orvmMirrorMat = rearMirrorMat.clone();
  const orvmGroup = new THREE.Group();
  orvmGroup.position.set(orvmCfg.x, orvmCfg.y, orvmCfg.z);
  const orvmArm = new THREE.Mesh(
    new THREE.BoxGeometry(orvmCfg.armW, orvmCfg.armH, orvmCfg.armD),
    lowerDashMat
  );
  orvmArm.position.set(orvmCfg.armX, -0.008, 0);
  const orvmShell = new THREE.Mesh(
    new THREE.BoxGeometry(orvmCfg.shellW, orvmCfg.shellH, orvmCfg.shellD),
    lowerDashMat
  );
  orvmShell.rotation.y = orvmCfg.yawRad;
  const orvmGlassGeo = new THREE.PlaneGeometry(orvmCfg.glassW, orvmCfg.glassH);
  if (!isSoftwareGl) {
    const uvAttr = orvmGlassGeo.attributes.uv;
    for (let i = 0; i < uvAttr.count; i++) {
      uvAttr.setX(i, 1 - uvAttr.getX(i));
    }
  }
  const orvmGlass = new THREE.Mesh(orvmGlassGeo, orvmMirrorMat);
  orvmGlass.position.set(orvmCfg.glassX, 0, orvmCfg.glassZ);
  orvmGlass.rotation.y = orvmCfg.yawRad;
  orvmGroup.add(orvmArm, orvmShell, orvmGlass);
  group.add(orvmGroup);

  return {
    group,
    hudCluster3D,
    steeringWheelPivot,
    wiperLeftPivot,
    wiperRightPivot,
    mirrorGroup,
    baseMirrorPos: mirrorGroup.position.clone(),
    windshieldGlassMat,
    clusterCanvas,
    clusterCtx,
    clusterTex,
    rearMirrorMat,
    orvmMirrorMat,
    mirrorRT,
    mirrorCam,
    mirrorCanvas,
    mirrorCtx,
    mirrorTex,
    lastClusterKey: '',
    frameCounter: 0,
    lastSwMirrorMs: 0,
    dispose: () => {
      dashTex.dispose();
      dashRoughTex.dispose();
      fritTex.dispose();
      clusterTex.dispose();
      clusterMat.dispose();
      dashMat.dispose();
      lowerDashMat.dispose();
      leatherMat.dispose();
      pillarMat.dispose();
      ventLouverMat.dispose();
      windshieldGlassMat.dispose();
      rearMirrorMat.dispose();
      orvmMirrorMat.dispose();
      mirrorRT?.dispose();
      mirrorTex?.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
        }
      });
    },
  };
}

export function updatePlayerCockpit(
  cockpit: PlayerCockpit,
  cameraMode: CameraMode,
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  playerGroup: THREE.Group,
  exteriorCabins: THREE.Object3D[],
  state: PlayerVehicleState,
  roadName: string,
  timeOfDay: TimeOfDayMode | number,
  weather: WeatherMode,
  headlightsOn: boolean,
  isHill: boolean,
  hasTrafficBehind: boolean,
  nowMs: number,
  show3dCluster = true,
  liveIsRaining = false,
  liveMist = false,
  vibrationIntensity = 0,
  bassGlow = 0,
  defrosterClearFactor = 0
): void {
  const isCockpit = cameraMode === 'cockpit';
  cockpit.group.visible = isCockpit;
  cockpit.hudCluster3D.visible = isCockpit && show3dCluster;
  for (const m of exteriorCabins) {
    m.visible = !isCockpit;
  }
  if (!isCockpit) return;

  if (show3dCluster) {
    // Steering wheel rotation (right steerAngle > 0 turns clockwise)
    cockpit.steeringWheelPivot.rotation.z = state.steerAngle * 2.35;
  }

  // Subtle mirror housing micro-vibration tied to road roughness & car stereo sub-bass
  const vibAmp = Math.min(0.0028, Math.max(0, vibrationIntensity) * 0.0018 + Math.max(0, bassGlow) * 0.0014);
  if (vibAmp > 0.0001) {
    cockpit.mirrorGroup.position.set(
      cockpit.baseMirrorPos.x + Math.sin(nowMs * 0.068) * vibAmp * 0.65,
      cockpit.baseMirrorPos.y + Math.cos(nowMs * 0.089) * vibAmp,
      cockpit.baseMirrorPos.z
    );
  } else {
    cockpit.mirrorGroup.position.copy(cockpit.baseMirrorPos);
  }

  // Bottom-hinged wiper sweep animation + windshield rain/mist sheen & subtle dash glow reflection
  const wiperState = computeWiperSweepAngles(weather, nowMs, liveIsRaining);
  cockpit.wiperLeftPivot.rotation.z = wiperState.leftAngleRad;
  cockpit.wiperRightPivot.rotation.z = wiperState.rightAngleRad;
  const baseMistOpacity = computeWindshieldMistOpacity(
    weather,
    liveIsRaining,
    liveMist,
    state.dewIntensity,
    defrosterClearFactor
  );
  cockpit.windshieldGlassMat.opacity = Math.min(0.24, baseMistOpacity + Math.max(0, bassGlow) * 0.022);
  if (headlightsOn || bassGlow > 0.12) {
    cockpit.windshieldGlassMat.color.setHex(bassGlow > 0.25 ? 0xf2c9a0 : 0xdbeafe);
  } else {
    cockpit.windshieldGlassMat.color.setHex(0xdbeafe);
  }

  if (show3dCluster) {
    // Digital cluster update only when 3D cluster is displayed (WebXR mode)
    const snap = formatClusterSnapshot(
      state.speedKmh,
      state.gps.elevationM,
      roadName,
      state.timeOfDayHours
    );
    const key = `${snap.speedText}|${snap.gearText}|${snap.tempText}|${snap.roadBadge}|${snap.clockText}|${headlightsOn ? 1 : 0}|${Math.round(snap.rpmRatio * 12)}`;
    if (key !== cockpit.lastClusterKey) {
      cockpit.lastClusterKey = key;
      drawDigitalCluster(cockpit.clusterCtx, 512, 256, snap, headlightsOn);
      cockpit.clusterTex.needsUpdate = true;
    }
  }

  // Mirror reflection update
  cockpit.frameCounter += 1;
  if (cockpit.mirrorRT && cockpit.mirrorCam) {
    // Hardware WebGL live rear-camera render every 2nd frame
    if (cockpit.frameCounter % 2 === 0) {
      if (cockpit.mirrorCam.parent !== playerGroup) {
        playerGroup.add(cockpit.mirrorCam);
      }
      const prevTarget = renderer.getRenderTarget();
      cockpit.group.visible = false;
      renderer.setRenderTarget(cockpit.mirrorRT);
      renderer.clear();
      renderer.render(scene, cockpit.mirrorCam);
      renderer.setRenderTarget(prevTarget);
      cockpit.group.visible = true;
    }
  } else if (cockpit.mirrorCtx && cockpit.mirrorCanvas && cockpit.mirrorTex) {
    if (nowMs - cockpit.lastSwMirrorMs > 90) {
      cockpit.lastSwMirrorMs = nowMs;
      drawSoftwareMirrorCanvas(
        cockpit.mirrorCtx,
        cockpit.mirrorCanvas.width,
        cockpit.mirrorCanvas.height,
        state,
        timeOfDay,
        weather,
        isHill,
        hasTrafficBehind
      );
      cockpit.mirrorTex.needsUpdate = true;
    }
  }
}
