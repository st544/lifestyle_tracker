/**
 * Generate the app icon from vector source.
 *
 * The icon is the app's readiness gauge: a 270° track with the gap at the
 * bottom, filled 90% with a blue → cyan → green gradient on the app's own
 * background navy. It is deliberately the same shape the Today screen opens
 * with, so the icon and the first screen read as one product.
 *
 * THIS SCRIPT IS THE SOURCE OF TRUTH, not the PNGs. Committing only a binary
 * makes an icon un-editable six months later; here the geometry is a dozen
 * readable numbers. Re-run after any change:
 *
 *   node scripts/build-icon.mjs
 *
 * Outputs:
 *   assets/icon.png             1024²  full-bleed, navy background — iOS + the
 *                                      generic `expo.icon`
 *   assets/icon-foreground.png  1024²  ring only, TRANSPARENT — the Android
 *                                      adaptive foreground layer
 *   assets/icon.svg                    the full artwork, for inspection
 *
 * ANDROID ADAPTIVE ICONS. The foreground layer is drawn on a 108dp canvas of
 * which only the middle 72dp is ever visible and just 66dp is guaranteed —
 * launchers mask the rest to a circle, squircle, or rounded square. So the
 * foreground must be transparent outside the artwork and the artwork must sit
 * inside that safe circle, with `adaptiveIcon.backgroundColor` supplying the
 * field. Pointing `foregroundImage` at the full-bleed icon (which this project
 * did until now) hands the launcher a navy square to crop, losing the outer
 * edge of the design and squaring off the corners.
 *
 * The ring's outer diameter is 560/1024 = 54.7% of the canvas; the guaranteed
 * safe circle is 66/108 = 61.1%. It fits with margin, at the same scale, which
 * is why both layers can share one geometry.
 */

import { Resvg } from '@resvg/resvg-js';
import { writeFileSync, unlinkSync, existsSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const asset = (name) => path.join(root, 'assets', name);

// --- Geometry (viewBox units, 512² design space) ---------------------------
const BG = '#0B0F14';           // colors.bg — matches the app's own background
const TRACK = '#1B232E';        // colors.surfaceAlt
const R = 118;                  // ring radius
const STROKE = 44;              // ring thickness
const CIRC = 2 * Math.PI * R;   // 741.4
const SWEEP = 270;              // degrees of track — a gauge, not a closed ring
const FILL = 0.9;               // how much of that track the gradient covers
/** Rotate so the gap is centred at the bottom: 90° + half the gap. */
const START = 90 + (360 - SWEEP) / 2;

const trackLen = (SWEEP / 360) * CIRC;
const fillLen = trackLen * FILL;

const ring = `
  <circle cx="256" cy="256" r="${R}" fill="none" stroke="${TRACK}"
          stroke-width="${STROKE}" stroke-linecap="round"
          stroke-dasharray="${trackLen.toFixed(1)} ${CIRC.toFixed(1)}"
          transform="rotate(${START} 256 256)"/>
  <circle cx="256" cy="256" r="${R}" fill="none" stroke="url(#g)"
          stroke-width="${STROKE}" stroke-linecap="round"
          stroke-dasharray="${fillLen.toFixed(1)} ${CIRC.toFixed(1)}"
          transform="rotate(${START} 256 256)"/>`;

const svg = (withBackground) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <defs>
    <linearGradient id="g" x1="0.1" y1="0" x2="0.9" y2="1">
      <stop offset="0" stop-color="#4F8CFF"/>
      <stop offset="0.55" stop-color="#2FE6FF"/>
      <stop offset="1" stop-color="#34D399"/>
    </linearGradient>
  </defs>
${withBackground ? `  <rect width="512" height="512" fill="${BG}"/>` : ''}
${ring}
</svg>`;

function render(svgString, outFile) {
  const resvg = new Resvg(svgString, {
    fitTo: { mode: 'width', value: 1024 },
    background: 'rgba(0,0,0,0)',   // transparent; the rect supplies navy when present
  });
  writeFileSync(outFile, resvg.render().asPng());
  return outFile;
}

const full = svg(true);
writeFileSync(asset('icon.svg'), full);
render(full, asset('icon.png'));
render(svg(false), asset('icon-foreground.png'));

// Retire superseded artwork so no stale icon can be picked up by a build.
for (const old of ['moonlight-sword.png']) {
  const p = asset(old);
  if (existsSync(p)) { unlinkSync(p); console.log(`removed stale asset: assets/${old}`); }
}

console.log(`ring: ${SWEEP}° track, ${Math.round(FILL * 100)}% filled, gap centred at bottom`);
console.log('wrote assets/icon.png, assets/icon-foreground.png, assets/icon.svg');
