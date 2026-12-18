import type { CabinClimateState } from '../sim/cabinClimate';
import {
  buildTelemetryMarkdownDebrief,
  MATH_CORRIDOR_INTERCHANGES,
  MathTelemetrySample,
  RouteMathInspectorState,
} from '../sim/routeMathEngine';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildSparklineSvg(
  values: number[],
  stroke: string,
  unit: string,
  minOverride?: number,
  maxOverride?: number
): string {
  const width = 220;
  const height = 54;
  const padX = 6;
  const padY = 8;
  const safeValues = values.length >= 2 ? values : [values[0] ?? 0, values[0] ?? 0];
  const minVal = minOverride ?? Math.min(...safeValues);
  const maxVal = maxOverride ?? Math.max(...safeValues);
  const span = Math.max(0.001, maxVal - minVal);

  const points = safeValues
    .map((val, idx) => {
      const x = padX + (idx / Math.max(1, safeValues.length - 1)) * (width - padX * 2);
      const norm = Math.max(0, Math.min(1, (val - minVal) / span));
      const y = height - padY - norm * (height - padY * 2);
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  const last = safeValues[safeValues.length - 1] ?? 0;
  const lastX = width - padX;
  const lastNorm = Math.max(0, Math.min(1, (last - minVal) / span));
  const lastY = height - padY - lastNorm * (height - padY * 2);

  return `
    <svg class="math-sparkline-svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true">
      <line x1="${padX}" y1="${height - padY}" x2="${width - padX}" y2="${height - padY}" stroke="rgba(148,163,184,0.22)" stroke-width="1" />
      <polyline fill="none" stroke="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" points="${points}" />
      <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="3" fill="${stroke}" />
      <text x="${padX}" y="11" fill="#94a3b8" font-size="9" font-weight="700">${maxVal.toFixed(0)} ${escapeHtml(unit)}</text>
      <text x="${width - padX}" y="11" text-anchor="end" fill="${stroke}" font-size="9" font-weight="800">${last.toFixed(1)} ${escapeHtml(unit)}</text>
    </svg>
  `;
}

export function renderMathTelemetrySection(
  mathState: RouteMathInspectorState,
  climate: CabinClimateState,
  nightShieldEnabled: boolean
): string {
  const samples: MathTelemetrySample[] = mathState.samples;
  const distSeries = samples.map((s) => s.cumulativeKm);
  const elevSeries = samples.map((s) => s.elevationM);
  const speedSeries = samples.map((s) => s.speedKmh);
  const thermalSeries = samples.map((s) => s.brakeThermalC);
  const latest = samples[samples.length - 1];
  const slopeLabel = latest
    ? `${latest.gradeSlopeMPerKm >= 0 ? '+' : ''}${latest.gradeSlopeMPerKm.toFixed(2)} m/km`
    : '+0.51 m/km';
  const lapseTempLabel = latest ? `${latest.ambientTempC.toFixed(1)}°C` : '34.0°C';
  const debriefMd = buildTelemetryMarkdownDebrief(mathState);

  const activeNode = mathState.activeInterchange;
  const cleanMerges = mathState.interchangeRecords.filter((r) => r.status === 'passed_clean').length;

  return `
    <div class="math-inspector-section" id="math-telemetry-inspector">
      <div class="math-inspector-header">
        <div>
          <div class="route-stats-panel-title" style="margin-bottom:2px;">∑ Mathematical Telemetry &amp; 6-Leg Interchange Engine</div>
          <div style="font-size:11px; color:#94a3b8;">
            Monotonic s(t) &amp; W(t) · Piecewise Climb Ramps h(s) · Tropospheric T(h) · Plateau Saturation · Cabin Defroster
          </div>
        </div>
        <div class="math-action-strip">
          <button id="btn-math-night-shield" class="hud-pill-btn ${nightShieldEnabled ? 'active' : ''}" type="button" title="Toggle Ultra-Low-Light OLED Night Shield">
            ${nightShieldEnabled ? '🛡️ Night Shield: ON' : '🛡️ Night Shield: OFF'}
          </button>
          <button id="btn-math-ramp-align" class="hud-pill-btn ${mathState.rampAligned ? 'active' : ''}" type="button">
            ${mathState.rampAligned ? '✓ Ramp Signal Aligned' : '↱ Align Ramp Signal'}
          </button>
          <button id="btn-math-horn-dipper" class="hud-pill-btn" type="button">📯 Horn / Dipper</button>
          <button id="btn-math-pit-stop" class="hud-pill-btn" type="button">☕ Murthal 12s Recovery</button>
        </div>
      </div>

      <div class="math-kpi-grid">
        <div class="math-sparkline-card">
          <div class="math-card-kicker">MONOTONIC DISTANCE s(t) &amp; WEAR W(t)</div>
          <div class="math-card-metric">${mathState.cumulativeDistanceKm.toFixed(2)} / 285 km · W=${mathState.cumulativeWearIndex.toFixed(2)}</div>
          ${buildSparklineSvg(distSeries.length ? distSeries : [0, mathState.cumulativeDistanceKm], '#38bdf8', 'km', 0)}
        </div>

        <div class="math-sparkline-card">
          <div class="math-card-kicker">PIECEWISE GRADE h(s) &amp; LAPSE T(h)</div>
          <div class="math-card-metric">${latest ? latest.elevationM : 216} m · ${slopeLabel} · ${lapseTempLabel}</div>
          ${buildSparklineSvg(elevSeries.length ? elevSeries : [216, 216], '#fbbf24', 'm', 200, 1950)}
        </div>

        <div class="math-sparkline-card">
          <div class="math-card-kicker">ASYMPTOTIC PLATEAU v(t) &amp; ALERTNESS</div>
          <div class="math-card-metric">${latest ? latest.speedKmh : 0} km/h · Alertness ${mathState.cognitiveAlertnessPct.toFixed(0)}%</div>
          ${buildSparklineSvg(speedSeries.length ? speedSeries : [0, 0], '#4ade80', 'km/h', 0, 140)}
        </div>

        <div class="math-sparkline-card">
          <div class="math-card-kicker">BRAKE THERMAL CEILING &amp; CABIN CLIMATE</div>
          <div class="math-card-metric">
            ${latest ? latest.brakeThermalC : 45}°C / ${mathState.thermalEquilibriumCeilingC}°C · AC ${climate.acEnabled ? `${climate.targetTempC}°C` : 'OFF'}
          </div>
          ${buildSparklineSvg(thermalSeries.length ? thermalSeries : [45, 45], '#f97316', '°C', 30, 140)}
        </div>
      </div>

      <div class="math-climate-bar">
        <div class="math-climate-readout">
          <strong>Cabin Climate &amp; Defroster:</strong>
          <span>Cabin ${climate.cabinTempC.toFixed(1)}°C → Set ${climate.targetTempC}°C (${climate.acEnabled ? `Fan ${climate.fanLevel}` : 'OFF'})</span>
          <span>·</span>
          <span>Defroster: <strong>${climate.defrosterActive ? 'ON' : 'STANDBY'}</strong> (${Math.round(climate.defrostProgress * 100)}% clear)</span>
        </div>
        <div class="math-climate-controls">
          <button class="hud-pill-btn btn-climate-cmd" type="button" data-climate-cmd="cool">❄️ Cool -2°C</button>
          <button class="hud-pill-btn btn-climate-cmd" type="button" data-climate-cmd="heat">🔥 Warm +2°C</button>
          <button class="hud-pill-btn btn-climate-cmd ${climate.defrosterActive ? 'active' : ''}" type="button" data-climate-cmd="${climate.defrosterActive ? 'defrost_off' : 'defrost_on'}">
            ${climate.defrosterActive ? '💨 Defroster ON' : '💨 Defrost Windshield'}
          </button>
        </div>
      </div>

      <div class="math-interchange-panel">
        <div class="math-interchange-head">
          <div class="route-stats-panel-title" style="margin:0;">6-Leg Highway Interchange Decisions (${cleanMerges}/${MATH_CORRIDOR_INTERCHANGES.length} clean)</div>
          <div style="font-size:11px; color:#38bdf8; font-weight:700;">
            ${activeNode ? `Next: Leg ${activeNode.legNumber} ${escapeHtml(activeNode.name)} (${mathState.interchangeDistanceKm.toFixed(1)} km)` : 'All 6 corridor interchanges cleared!'}
          </div>
        </div>
        <div class="math-interchange-list">
          ${MATH_CORRIDOR_INTERCHANGES.map((node, i) => {
            const rec = mathState.interchangeRecords[i];
            const status = rec?.status ?? 'pending';
            const badgeText =
              status === 'passed_clean'
                ? 'CLEAN MERGE'
                : status === 'lateral_slip_warning'
                  ? 'SLIP WARN'
                  : `KM ${node.kmMarker}`;
            const statusClass =
              status === 'passed_clean'
                ? 'is-completed'
                : status === 'lateral_slip_warning'
                  ? 'is-warn'
                  : activeNode?.id === node.id
                    ? 'is-active'
                    : '';
            return `
              <div class="math-interchange-row ${statusClass}">
                <div style="min-width:0;">
                  <div style="font-size:11.5px; font-weight:800; color:#f8fafc;">Leg ${node.legNumber}: ${escapeHtml(node.name)}</div>
                  <div style="font-size:10.5px; color:#94a3b8;">${escapeHtml(node.highwayPair)} · Target ${node.targetEntrySpeedKmh}±${node.speedWindowToleranceKmh} km/h · ≤${node.maxLateralG}g</div>
                </div>
                <span class="route-stats-act-badge">${badgeText}</span>
              </div>
            `;
          }).join('')}
        </div>
      </div>

      <div class="math-debrief-box">
        <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px;">
          <span class="route-stats-panel-title" style="margin:0;">Exportable Markdown Telemetry Debrief</span>
          <button id="btn-math-copy-debrief" class="hud-pill-btn active" type="button">📋 Copy Markdown Debrief</button>
        </div>
        <pre id="math-debrief-preview" class="math-debrief-pre">${escapeHtml(debriefMd)}</pre>
      </div>
    </div>
  `;
}
