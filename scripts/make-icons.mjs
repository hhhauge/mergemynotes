// Generates the app icons from one SVG design: several note pages merging into one,
// with highlights in different colours. Run with `npm run icons`.
import { writeFileSync } from "node:fs";
import { Resvg } from "@resvg/resvg-js";

/**
 * @param {object} o
 * @param {boolean} o.fullBleed  background fills the whole square (maskable / Apple icons)
 * @param {number} o.scale       size of the artwork relative to the 512 canvas
 */
function svg({ fullBleed, scale }) {
  const bg = fullBleed
    ? `<rect width="512" height="512" fill="url(#bg)"/>`
    : `<rect x="24" y="24" width="464" height="464" rx="104" fill="url(#bg)"/>`;
  const page = (extra = "") =>
    `<path d="M156 116h150l58 58v214a20 20 0 0 1-20 20H156a20 20 0 0 1-20-20V136a20 20 0 0 1 20-20z" ${extra}/>`;
  const line = (y, w) => `<rect x="168" y="${y - 6}" width="${w}" height="12" rx="6" fill="#94a3b8"/>`;
  const mark = (y, w, c) => `<rect x="160" y="${y - 16}" width="${w + 16}" height="32" rx="8" fill="${c}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#3b82f6"/><stop offset="1" stop-color="#4338ca"/>
    </linearGradient>
    <filter id="shadow" x="-20%" y="-20%" width="140%" height="140%">
      <feDropShadow dx="0" dy="10" stdDeviation="12" flood-color="#1e1b4b" flood-opacity="0.35"/>
    </filter>
  </defs>
  ${bg}
  <g transform="translate(256 262) scale(${scale}) translate(-250 -262)">
    <g fill="#ffffff">
      <g transform="rotate(-11 250 262) translate(-46 -4)" opacity="0.32">${page()}</g>
      <g transform="rotate(11 250 262) translate(46 -4)" opacity="0.5">${page()}</g>
    </g>
    <g filter="url(#shadow)">${page('fill="#ffffff"')}</g>
    <path d="M306 116v38a20 20 0 0 0 20 20h38z" fill="#c7d2fe"/>
    ${mark(214, 150, "#fde047")}${line(214, 150)}
    ${line(262, 168)}
    ${mark(310, 120, "#86efac")}${line(310, 168)}
    ${mark(358, 96, "#f9a8d4")}${line(358, 132)}
    <g transform="translate(352 382)" filter="url(#shadow)">
      <circle r="62" fill="#f97316" stroke="#ffffff" stroke-width="10"/>
      <path d="M-24 -26 L0 0 L24 -26 M0 0 V30 M-15 15 L0 30 L15 15" fill="none" stroke="#ffffff"
        stroke-width="13" stroke-linecap="round" stroke-linejoin="round"/>
    </g>
  </g>
</svg>`;
}

function png(svgText, size) {
  return new Resvg(svgText, { fitTo: { mode: "width", value: size } }).render().asPng();
}

const normal = svg({ fullBleed: false, scale: 1 });
const bleed = svg({ fullBleed: true, scale: 0.98 });
// Maskable icons may be cropped to a circle of 80 % of the width: keep the artwork smaller.
const maskable = svg({ fullBleed: true, scale: 0.74 });

// Link preview image (Open Graph), 1200 × 630, in English for international sharing.
const og = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 630">
  <defs>
    <linearGradient id="ogbg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#eff6ff"/><stop offset="1" stop-color="#e0e7ff"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#ogbg)"/>
  ${normal.replace("<svg ", '<svg x="70" y="135" width="360" height="360" ')}
  <g font-family="Helvetica Neue, Helvetica, Arial, sans-serif" fill="#0f172a">
    <text x="480" y="250" font-size="84" font-weight="700">MergeMyNotes</text>
    <text x="482" y="322" font-size="38" fill="#334155">Merge notes and highlights from</text>
    <text x="482" y="372" font-size="38" fill="#334155">all your devices into one backup.</text>
    <text x="482" y="452" font-size="30" font-weight="600" fill="#2563eb">Free · Private · Works offline</text>
    <text x="482" y="500" font-size="28" fill="#64748b">mergemynotes.app</text>
  </g>
</svg>`;

writeFileSync("public/icon.svg", normal);
writeFileSync("public/og-image.png", new Resvg(og, {
  fitTo: { mode: "width", value: 1200 },
  font: { loadSystemFonts: true, defaultFontFamily: "Helvetica Neue" },
}).render().asPng());
writeFileSync("public/icon-192.png", png(normal, 192));
writeFileSync("public/icon-512.png", png(normal, 512));
writeFileSync("public/icon-maskable-512.png", png(maskable, 512));
writeFileSync("public/apple-touch-icon.png", png(bleed, 180));
console.log("icons written");
