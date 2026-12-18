import * as THREE from 'three';

export interface HeightFogUniforms {
  uHeightFogColor: { value: THREE.Color };
  uHeightFogDensity: { value: number };
  uHeightFogBaseY: { value: number };
  uHeightFogFalloff: { value: number };
  uDistanceFogDensity: { value: number };
}

export function createHeightFogUniforms(): HeightFogUniforms {
  return {
    uHeightFogColor: { value: new THREE.Color(0xc2d8eb) },
    uHeightFogDensity: { value: 0.0004 },
    uHeightFogBaseY: { value: 0 },
    uHeightFogFalloff: { value: 42 },
    uDistanceFogDensity: { value: 0.00042 },
  };
}

/**
 * Patches a Three.js standard/lambert/basic material to add vertical height-fog
 * blending seamlessly alongside Three.js scene.fog distance exponential fog.
 * Safe for instanced meshes (`USE_INSTANCING`) and cached cleanly by program key.
 */
export function attachHeightFogShader(
  material: THREE.Material,
  uniforms: HeightFogUniforms
): void {
  const matWithCache = material as THREE.Material & {
    userData: Record<string, unknown>;
  };
  if (matWithCache.userData.heightFogPatched) return;
  matWithCache.userData.heightFogPatched = true;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uHeightFogColor = uniforms.uHeightFogColor;
    shader.uniforms.uHeightFogDensity = uniforms.uHeightFogDensity;
    shader.uniforms.uHeightFogBaseY = uniforms.uHeightFogBaseY;
    shader.uniforms.uHeightFogFalloff = uniforms.uHeightFogFalloff;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <fog_pars_vertex>',
        `#include <fog_pars_vertex>
varying float vFogWorldY;`
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
vec4 hfLocalPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  hfLocalPos = instanceMatrix * hfLocalPos;
#endif
vFogWorldY = ( modelMatrix * hfLocalPos ).y;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <fog_pars_fragment>',
        `#include <fog_pars_fragment>
varying float vFogWorldY;
uniform vec3 uHeightFogColor;
uniform float uHeightFogDensity;
uniform float uHeightFogBaseY;
uniform float uHeightFogFalloff;`
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float hfInvFalloff = 1.0 / max( 1.0, uHeightFogFalloff );
  float hfOpticalDepth = 0.0;
  float hfStepDist = vFogDepth * 0.25;
  for ( int i = 0; i < 4; i++ ) {
    float frac = ( float( i ) + 0.5 ) * 0.25;
    float ySample = mix( cameraPosition.y, vFogWorldY, frac );
    float hAboveBase = max( 0.0, ySample - uHeightFogBaseY );
    float localDensity = uHeightFogDensity * ( 0.18 + 0.82 * exp( - hfInvFalloff * hAboveBase ) );
    hfOpticalDepth += localDensity * hfStepDist;
  }
  float hfFactor = 1.0 - exp( - hfOpticalDepth );
  float combinedFog = clamp( max( fogFactor, hfFactor ), 0.0, 1.0 );
  vec3 blendedFogColor = mix( fogColor, uHeightFogColor, clamp( hfFactor * 0.85, 0.0, 1.0 ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, blendedFogColor, combinedFog );
#endif`
      );
  };

  material.customProgramCacheKey = () => 'nh5-height-fog-v3';
  material.needsUpdate = true;
}

export interface DappleShadowUniforms {
  uDappleTime: { value: number };
  uDappleStrength: { value: number };
}

/**
 * Projects organic drifting pine-needle dappled canopy shadow bands and patchy damp tarmac
 * contrast onto mountain road surfaces once world height climbs into the Shivalik pine belt.
 */
export function attachDappledPineShadowShader(
  material: THREE.Material,
  uniforms: DappleShadowUniforms
): void {
  const matWithCache = material as THREE.Material & {
    userData: Record<string, unknown>;
  };
  if (matWithCache.userData.dappleShadowPatched) return;
  matWithCache.userData.dappleShadowPatched = true;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uDappleTime = uniforms.uDappleTime;
    shader.uniforms.uDappleStrength = uniforms.uDappleStrength;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vDappleWorldPos;`
      )
      .replace(
        '#include <worldpos_vertex>',
        `#include <worldpos_vertex>
vec4 dapPos = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  dapPos = instanceMatrix * dapPos;
#endif
vDappleWorldPos = ( modelMatrix * dapPos ).xyz;`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec3 vDappleWorldPos;
uniform float uDappleTime;
uniform float uDappleStrength;`
      )
      .replace(
        '#include <map_fragment>',
        `#include <map_fragment>
float hillClimbMask = smoothstep( 62.0, 94.0, vDappleWorldPos.y );
if ( hillClimbMask > 0.01 && uDappleStrength > 0.01 ) {
  vec2 dp = vDappleWorldPos.xz;
  float sway = sin( uDappleTime * 0.65 + dp.y * 0.04 ) * 0.45;
  float band1 = sin( (dp.x + sway) * 0.24 + dp.y * 0.13 );
  float band2 = cos( dp.x * 0.41 - (dp.y + sway) * 0.29 );
  float canopyGap = smoothstep( -0.35, 0.58, band1 * 0.58 + band2 * 0.42 );
  float shade = mix( 0.68, 1.06, canopyGap );
  diffuseColor.rgb *= mix( 1.0, shade, hillClimbMask * uDappleStrength );
  // Subtle patchy damp tarmac contrast along shaded edges
  float dampPatch = smoothstep( 0.25, 0.8, sin(dp.x * 0.11) * cos(dp.y * 0.09) );
  diffuseColor.rgb *= mix( 1.0, 0.88, dampPatch * hillClimbMask * 0.45 );
}`
      );
  };

  material.customProgramCacheKey = () => 'nh5-dappled-pine-v1';
  material.needsUpdate = true;
}

export interface AtmosphericSkyUniforms {
  [uniform: string]: THREE.IUniform<unknown>;
  uTime: { value: number };
  uSunDir: { value: THREE.Vector3 };
  uZenithColor: { value: THREE.Color };
  uMidSkyColor: { value: THREE.Color };
  uHorizonColor: { value: THREE.Color };
  uFogColor: { value: THREE.Color };
  uCloudLitColor: { value: THREE.Color };
  uCloudShadowColor: { value: THREE.Color };
  uSunGlowColor: { value: THREE.Color };
  uCloudCoverage: { value: number };
  uHorizonMist: { value: number };
  uStarVisibility: { value: number };
  uSunGlowStrength: { value: number };
  uOvercast: { value: number };
  uOpacity: { value: number };
}

export interface AtmosphericSkyBundle {
  material: THREE.ShaderMaterial;
  uniforms: AtmosphericSkyUniforms;
}

/**
 * Creates a cohesive GLSL atmospheric sky dome with Rayleigh/Mie sun disc + corona,
 * smooth multi-octave FBM drifting cloud layer (no flat ellipse blobs), night stars,
 * and seamless horizon fog matching.
 */
export function createAtmosphericSkyMaterial(): AtmosphericSkyBundle {
  const uniforms: AtmosphericSkyUniforms = {
    uTime: { value: 0 },
    uSunDir: { value: new THREE.Vector3(0.35, 0.65, -0.65).normalize() },
    uZenithColor: { value: new THREE.Color(0x2b6ab5) },
    uMidSkyColor: { value: new THREE.Color(0x79aedb) },
    uHorizonColor: { value: new THREE.Color(0xd2e4f0) },
    uFogColor: { value: new THREE.Color(0xc2d8eb) },
    uCloudLitColor: { value: new THREE.Color(0xf8fafc) },
    uCloudShadowColor: { value: new THREE.Color(0xb8cadb) },
    uSunGlowColor: { value: new THREE.Color(0xfef9c3) },
    uCloudCoverage: { value: 0.34 },
    uHorizonMist: { value: 0.26 },
    uStarVisibility: { value: 0.0 },
    uSunGlowStrength: { value: 0.42 },
    uOvercast: { value: 0.2 },
    uOpacity: { value: 1.0 },
  };

  const material = new THREE.ShaderMaterial({
    uniforms,
    side: THREE.BackSide,
    depthWrite: false,
    transparent: false,
    fog: false,
    toneMapped: false,
    vertexShader: `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      varying vec3 vWorldDir;

      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uMidSkyColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uFogColor;
      uniform vec3 uCloudLitColor;
      uniform vec3 uCloudShadowColor;
      uniform vec3 uSunGlowColor;
      uniform float uCloudCoverage;
      uniform float uHorizonMist;
      uniform float uStarVisibility;
      uniform float uSunGlowStrength;
      uniform float uOvercast;
      uniform float uOpacity;

      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      float valueNoise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        float a = hash21(i);
        float b = hash21(i + vec2(1.0, 0.0));
        float c = hash21(i + vec2(0.0, 1.0));
        float d = hash21(i + vec2(1.0, 1.0));
        return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
      }

      float fbmClouds(vec2 p) {
        float v = 0.0;
        float amp = 0.52;
        mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
        for (int i = 0; i < 4; i++) {
          v += amp * valueNoise(p);
          p = rot * p * 2.03 + vec2(11.7, 7.3);
          amp *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        vec3 sunDir = normalize(uSunDir);

        float elev = clamp(dir.y, 0.0, 1.0);
        // Smooth physical gradient from horizon -> mid-sky -> zenith
        float lowerT = smoothstep(0.0, 0.24, elev);
        float upperT = smoothstep(0.16, 0.88, elev);
        vec3 skyCol = mix(uHorizonColor, uMidSkyColor, lowerT);
        skyCol = mix(skyCol, uZenithColor, upperT);

        // Directional Mie + solar disc scattering
        float sunDot = max(dot(dir, sunDir), 0.0);
        float sunVisibleAboveHorizon = smoothstep(-0.08, 0.04, sunDir.y);

        // Broad atmospheric horizon glow toward sun + tight physical solar disc (~0.75 deg)
        float wideScatter = pow(sunDot, 7.0) * (1.0 - elev * 0.65);
        float mieHalo = pow(sunDot, 42.0);
        float sunCoreGlow = pow(sunDot, 680.0);
        float sunDisc = smoothstep(0.99968, 0.99991, dot(dir, sunDir));

        float clearFactor = clamp(1.0 - uOvercast * 0.82, 0.08, 1.0);
        skyCol += uSunGlowColor * wideScatter * (0.16 + uSunGlowStrength * 0.34) * (0.45 + 0.55 * clearFactor);
        skyCol += uSunGlowColor * mieHalo * (0.18 + uSunGlowStrength * 0.42) * clearFactor * sunVisibleAboveHorizon;
        skyCol += mix(uSunGlowColor, vec3(1.0, 0.99, 0.95), 0.72) * sunCoreGlow * 0.78 * clearFactor * sunVisibleAboveHorizon;
        skyCol = mix(skyCol, vec3(1.0, 0.99, 0.95), sunDisc * clearFactor * sunVisibleAboveHorizon);

        // Crisp procedural night starfield (fades near horizon and behind clouds)
        float starFade = uStarVisibility * smoothstep(0.06, 0.35, elev);
        float cloudOcclusion = 0.0;

        // Curved atmospheric cloud plane projection (horizon-faded, seamless FBM wisps)
        if (dir.y > 0.008) {
          vec2 cloudUv = dir.xz / (dir.y + 0.19);
          vec2 drift = vec2(uTime * 0.0065, uTime * 0.0032);
          float warp = fbmClouds(cloudUv * 0.38 + drift * 0.5);
          float n = fbmClouds(cloudUv * 0.72 + vec2(warp * 0.85) + drift);
          float detail = fbmClouds(cloudUv * 1.9 - drift * 0.8);
          float densityRaw = n * 0.74 + detail * 0.26;

          float threshold = mix(0.76, 0.26, clamp(uCloudCoverage, 0.0, 1.0));
          float cloudAlpha = smoothstep(threshold, threshold + 0.24, densityRaw);
          cloudAlpha *= smoothstep(0.012, 0.22, dir.y);
          cloudAlpha *= mix(0.68, 0.96, uOvercast);
          cloudOcclusion = cloudAlpha;

          // Silver-lining solar rim & vertical self-shadowing
          float lightSample = smoothstep(0.32, 0.82, densityRaw);
          float sunRim = pow(sunDot, 8.0) * (1.0 - lightSample * 0.55) * clearFactor;
          vec3 cloudCol = mix(uCloudShadowColor, uCloudLitColor, clamp(lightSample * 0.85 + 0.15, 0.0, 1.0));
          cloudCol += uSunGlowColor * sunRim * 0.55;
          // Fade distant cloud edges softly into the horizon haze
          cloudCol = mix(uHorizonColor, cloudCol, smoothstep(0.02, 0.28, dir.y));
          skyCol = mix(skyCol, cloudCol, cloudAlpha);
        }

        if (starFade > 0.02) {
          vec2 starGrid = dir.xz / (dir.y + 0.45) * 145.0;
          vec2 cell = floor(starGrid);
          vec2 local = fract(starGrid) - 0.5;
          float rnd = hash21(cell);
          if (rnd > 0.972) {
            float d = length(local);
            float twinkle = 0.75 + 0.25 * sin(uTime * 2.2 + rnd * 90.0);
            float star = smoothstep(0.24, 0.03, d) * twinkle * starFade * (1.0 - cloudOcclusion * 0.9);
            skyCol += vec3(0.92, 0.96, 1.0) * star;
          }
        }

        // Seamless horizon-to-fog transition so distant terrain & roads never show a hard sky seam
        float horizonBlend = 1.0 - smoothstep(-0.02, 0.045 + uHorizonMist * 0.28, dir.y);
        skyCol = mix(skyCol, uFogColor, clamp(horizonBlend, 0.0, 1.0));

        gl_FragColor = vec4(skyCol, clamp(uOpacity, 0.0, 1.0));
      }
    `,
  });

  return { material, uniforms };
}

/**
 * Patches a MeshStandardMaterial for Phase 5 terrain: adds world-space multi-scale
 * micro-detail, sedimentary rock strata on steep faces, organic soil/meadow variation
 * (breaking up any large-polygon tiling), roughness modulation, and vertical height fog.
 */
export function attachTerrainDetailAndFogShader(
  material: THREE.Material,
  uniforms: HeightFogUniforms
): void {
  const matWithCache = material as THREE.Material & {
    userData: Record<string, unknown>;
  };
  if (matWithCache.userData.terrainDetailFogPatched) return;
  matWithCache.userData.terrainDetailFogPatched = true;
  matWithCache.userData.heightFogPatched = true;

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (prevCompile) prevCompile(shader, renderer);
    shader.uniforms.uHeightFogColor = uniforms.uHeightFogColor;
    shader.uniforms.uHeightFogDensity = uniforms.uHeightFogDensity;
    shader.uniforms.uHeightFogBaseY = uniforms.uHeightFogBaseY;
    shader.uniforms.uHeightFogFalloff = uniforms.uHeightFogFalloff;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <fog_pars_vertex>',
        `#include <fog_pars_vertex>
varying float vFogWorldY;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;`
      )
      .replace(
        '#include <fog_vertex>',
        `#include <fog_vertex>
vec4 hfLocalPos = vec4( transformed, 1.0 );
vec3 hfNormal = normal;
#ifdef USE_INSTANCING
  hfLocalPos = instanceMatrix * hfLocalPos;
  hfNormal = mat3( instanceMatrix ) * hfNormal;
#endif
vec4 terrainWPos = modelMatrix * hfLocalPos;
vTerrainWorldPos = terrainWPos.xyz;
vFogWorldY = terrainWPos.y;
vTerrainWorldNormal = normalize( mat3( modelMatrix ) * hfNormal );`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <fog_pars_fragment>',
        `#include <fog_pars_fragment>
varying float vFogWorldY;
varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;
uniform vec3 uHeightFogColor;
uniform float uHeightFogDensity;
uniform float uHeightFogBaseY;
uniform float uHeightFogFalloff;

float tdHash(vec2 p) {
  p = fract(p * vec2(127.1, 311.7));
  p += dot(p, p + 34.23);
  return fract(p.x * p.y);
}
float tdNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(tdHash(i), tdHash(i + vec2(1.0, 0.0)), u.x),
    mix(tdHash(i + vec2(0.0, 1.0)), tdHash(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
float macroPatch = tdNoise( vTerrainWorldPos.xz * 0.024 );
float midDetail = tdNoise( vTerrainWorldPos.xz * 0.095 + 5.7 );
float fineDetail = tdNoise( vTerrainWorldPos.xz * 0.34 + 13.1 );
float cliffNoise = tdNoise( vec2( (vTerrainWorldPos.x + vTerrainWorldPos.z) * 0.09, vTerrainWorldPos.y * 0.28 + midDetail * 2.4 ) );
float slopeAmt = clamp( 1.0 - abs( vTerrainWorldNormal.y ), 0.0, 1.0 );
// Non-periodic craggy Shivalik sandstone/slate fracture in true linear RGB
vec3 rockDark = vec3(0.075, 0.068, 0.056);
vec3 rockMid = vec3(0.135, 0.118, 0.094);
vec3 rockWarm = vec3(0.185, 0.155, 0.118);
vec3 rockTone = mix( rockDark, mix( rockMid, rockWarm, fineDetail ), cliffNoise );
float rockBlend = smoothstep( 0.38, 0.72, slopeAmt + (midDetail - 0.5) * 0.22 );
float detailShade = 0.76 + macroPatch * 0.24 + midDetail * 0.14 + fineDetail * 0.10;
diffuseColor.rgb *= detailShade;
diffuseColor.rgb = mix( diffuseColor.rgb, rockTone * (0.82 + fineDetail * 0.34), rockBlend * 0.78 );`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
float rNoise = tdNoise( vTerrainWorldPos.xz * 0.16 );
roughnessFactor = clamp( roughnessFactor + (rNoise - 0.5) * 0.20, 0.62, 0.98 );`
      )
      .replace(
        '#include <fog_fragment>',
        `#ifdef USE_FOG
  #ifdef FOG_EXP2
    float fogFactor = 1.0 - exp( - fogDensity * fogDensity * vFogDepth * vFogDepth );
  #else
    float fogFactor = smoothstep( fogNear, fogFar, vFogDepth );
  #endif
  float hfInvFalloff = 1.0 / max( 1.0, uHeightFogFalloff );
  float hfOpticalDepth = 0.0;
  float hfStepDist = vFogDepth * 0.25;
  for ( int i = 0; i < 4; i++ ) {
    float frac = ( float( i ) + 0.5 ) * 0.25;
    float ySample = mix( cameraPosition.y, vFogWorldY, frac );
    float hAboveBase = max( 0.0, ySample - uHeightFogBaseY );
    float localDensity = uHeightFogDensity * ( 0.18 + 0.82 * exp( - hfInvFalloff * hAboveBase ) );
    hfOpticalDepth += localDensity * hfStepDist;
  }
  float hfFactor = 1.0 - exp( - hfOpticalDepth );
  float combinedFog = clamp( max( fogFactor, hfFactor ), 0.0, 1.0 );
  vec3 blendedFogColor = mix( fogColor, uHeightFogColor, clamp( hfFactor * 0.85, 0.0, 1.0 ) );
  gl_FragColor.rgb = mix( gl_FragColor.rgb, blendedFogColor, combinedFog );
#endif`
      );
  };

  material.customProgramCacheKey = () => 'nh5-terrain-detail-fog-v3';
  material.needsUpdate = true;
}

/**
 * Physical Fresnel river/reservoir water shader synchronized with the atmospheric sky dome,
 * solar specular glitter path, flowing capillary ripples, bank foam, and height/distance fog.
 */
export function createRealisticWaterMaterial(
  skyUniforms: AtmosphericSkyUniforms,
  fogUniforms: HeightFogUniforms
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: {
      uTime: skyUniforms.uTime,
      uSunDir: skyUniforms.uSunDir,
      uZenithColor: skyUniforms.uZenithColor,
      uHorizonColor: skyUniforms.uHorizonColor,
      uFogColor: skyUniforms.uFogColor,
      uSunGlowColor: skyUniforms.uSunGlowColor,
      uOvercast: skyUniforms.uOvercast,
      uHeightFogColor: fogUniforms.uHeightFogColor,
      uHeightFogDensity: fogUniforms.uHeightFogDensity,
      uHeightFogBaseY: fogUniforms.uHeightFogBaseY,
      uHeightFogFalloff: fogUniforms.uHeightFogFalloff,
      uDistanceFogDensity: fogUniforms.uDistanceFogDensity,
    },
    transparent: true,
    side: THREE.DoubleSide,
    fog: false,
    vertexShader: `
      uniform float uTime;
      varying vec3 vWorldPos;
      varying vec2 vWaterUv;
      void main() {
        vWaterUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        float swell = sin(worldPos.x * 0.18 + uTime * 1.45) * 0.045
                    + cos(worldPos.z * 0.23 - uTime * 1.85) * 0.045;
        worldPos.y += swell;
        vWorldPos = worldPos.xyz;
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform vec3 uSunDir;
      uniform vec3 uZenithColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uFogColor;
      uniform vec3 uSunGlowColor;
      uniform float uOvercast;
      uniform vec3 uHeightFogColor;
      uniform float uHeightFogDensity;
      uniform float uHeightFogBaseY;
      uniform float uHeightFogFalloff;
      uniform float uDistanceFogDensity;

      varying vec3 vWorldPos;
      varying vec2 vWaterUv;

      void main() {
        vec3 viewVec = cameraPosition - vWorldPos;
        float dist = length(viewVec);
        vec3 V = viewVec / max(dist, 0.001);
        vec3 L = normalize(uSunDir);

        // Multi-directional domain-warped capillary ripples (eliminates regular sine stripes)
        vec2 p = vWorldPos.xz;
        vec2 warp = vec2(
          sin(p.x * 0.21 - p.y * 0.17 + uTime * 0.55) * 2.2 + cos(p.x * 0.43 + p.y * 0.31 - uTime * 0.7) * 1.1,
          cos(p.x * 0.19 + p.y * 0.27 - uTime * 0.48) * 2.2 + sin(p.x * 0.37 - p.y * 0.41 + uTime * 0.65) * 1.1
        );
        vec2 pw = p + warp * 0.65;
        float w1 = sin(pw.x * 0.58 + pw.y * 0.34 + uTime * 1.85);
        float w2 = cos(pw.x * 0.39 - pw.y * 0.79 - uTime * 2.25);
        float w3 = sin(pw.x * 1.25 - pw.y * 0.95 + uTime * 2.95);
        float w4 = cos(pw.x * 1.92 + pw.y * 1.68 - uTime * 3.40);
        vec3 N = normalize(vec3(
          -(w1 * 0.042 + w2 * 0.036 + w3 * 0.024 + w4 * 0.016),
          1.0,
          -(w1 * 0.028 - w2 * 0.046 + w3 * 0.022 - w4 * 0.018)
        ));

        // Schlick Fresnel reflection of sky & horizon
        float ndotv = clamp(dot(N, V), 0.0, 1.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndotv, 4.4);

        vec3 R = reflect(-V, N);
        float reflElev = clamp(R.y, 0.0, 1.0);
        vec3 skyRefl = mix(uHorizonColor, uZenithColor, smoothstep(0.0, 0.65, reflElev));
        skyRefl = mix(skyRefl, uFogColor, uOvercast * 0.35);

        // Deep Shivalik glacial teal -> shallow boulder-bank amber/olive-green tint
        float shoreMask = clamp(abs(vWaterUv.x - 0.5) * 2.0, 0.0, 1.0);
        vec3 deepWater = vec3(0.045, 0.165, 0.185);
        vec3 shallowWater = vec3(0.115, 0.255, 0.235);
        vec3 bodyCol = mix(deepWater, shallowWater, smoothstep(0.55, 0.96, shoreMask));

        // Solar specular glitter path across ripples
        vec3 H = normalize(L + V);
        float sunSpec = pow(max(dot(N, H), 0.0), 190.0) * (1.0 - uOvercast * 0.78);
        float sunSheen = pow(max(dot(N, H), 0.0), 28.0) * 0.22 * (1.0 - uOvercast * 0.6);
        float sunAbove = smoothstep(-0.04, 0.06, L.y);

        vec3 waterCol = mix(bodyCol, skyRefl, clamp(fresnel * 0.88, 0.08, 0.92));
        waterCol += uSunGlowColor * (sunSpec * 1.45 + sunSheen) * sunAbove;

        // Subtle frothy bank foam near shoreline edges
        float foamNoise = 0.5 + 0.5 * sin(p.x * 2.8 + p.y * 2.4 - uTime * 2.4);
        float foam = smoothstep(0.84, 0.98, shoreMask) * (0.45 + 0.55 * foamNoise);
        waterCol = mix(waterCol, vec3(0.82, 0.88, 0.90), foam * 0.52);

        // Combined distance + 4-point numerical quadrature vertical height fog matching terrain & sky dome
        float distFog = 1.0 - exp(-uDistanceFogDensity * uDistanceFogDensity * dist * dist);
        float hfInvFalloff = 1.0 / max(1.0, uHeightFogFalloff);
        float hfOpticalDepth = 0.0;
        float hfStepDist = dist * 0.25;
        for (int i = 0; i < 4; i++) {
          float frac = (float(i) + 0.5) * 0.25;
          float ySample = mix(cameraPosition.y, vWorldPos.y, frac);
          float hAboveBase = max(0.0, ySample - uHeightFogBaseY);
          float localDensity = uHeightFogDensity * (0.18 + 0.82 * exp(-hfInvFalloff * hAboveBase));
          hfOpticalDepth += localDensity * hfStepDist;
        }
        float hfFactor = 1.0 - exp(-hfOpticalDepth);
        float combinedFog = clamp(max(distFog, hfFactor), 0.0, 1.0);
        vec3 blendedFog = mix(uFogColor, uHeightFogColor, clamp(hfFactor * 0.85, 0.0, 1.0));
        waterCol = mix(waterCol, blendedFog, combinedFog);

        float alpha = mix(0.86, 0.96, fresnel);
        alpha *= (1.0 - smoothstep(0.95, 1.0, shoreMask) * 0.45);
        gl_FragColor = vec4(waterCol, clamp(alpha, 0.2, 0.98));
      }
    `,
  });
}
