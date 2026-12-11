/**
 * Renders the frames of the home page's scroll-driven image sequence:
 *   node scripts/build-image-sequence.mjs
 *
 * Four photos (prepare, review, file, deliver) become one continuous shot: each
 * slowly zooms in, then cross-fades into the next. The page draws the frames on
 * a canvas as the visitor scrolls. Output: public/images/sequence/frame-NNN.webp
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const SOURCES = ["reviewing-forms.jpg", "form-guidance.jpg", "archive-folders.jpg", "appreciate-business.jpg"];
const FRAMES = 64;
const W = 960;
const H = 600;
const ZOOM = 1.18; // closest zoom relative to the widest framing
const FADE = 0.3; // share of each stage spent cross-fading into the next

const outDir = path.join(__dirname, "../public/images/sequence");

async function loadBase(file) {
  // Covers W*ZOOM x H*ZOOM, so every crop below is a downscale (no upscaling blur).
  const bw = Math.round(W * ZOOM);
  const bh = Math.round(H * ZOOM);
  const buffer = await sharp(path.join(__dirname, "../public/images/photos", file))
    .resize(bw, bh, { fit: "cover", position: "attention" })
    .removeAlpha()
    .raw()
    .toBuffer();
  return { buffer, bw, bh };
}

/** Frame of one source at zoom progress u (0 = widest, 1 = closest). */
async function shot(base, u) {
  const z = 1 + (ZOOM - 1) * u;
  const cw = Math.round(base.bw / z);
  const ch = Math.round(base.bh / z);
  const left = Math.round((base.bw - cw) / 2);
  const top = Math.round((base.bh - ch) * 0.45);
  return sharp(base.buffer, { raw: { width: base.bw, height: base.bh, channels: 3 } })
    .extract({ left, top, width: cw, height: ch })
    .resize(W, H)
    .raw()
    .toBuffer();
}

async function main() {
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const bases = await Promise.all(SOURCES.map(loadBase));
  const stages = SOURCES.length;
  let total = 0;
  for (let i = 0; i < FRAMES; i++) {
    const t = (i / (FRAMES - 1)) * stages; // 0..stages
    const stage = Math.min(Math.floor(t), stages - 1);
    const local = Math.min(t - stage, 1);
    let frame = await shot(bases[stage], local);
    const fadeStart = 1 - FADE;
    if (stage < stages - 1 && local > fadeStart) {
      const mix = (local - fadeStart) / FADE; // 0..1
      const next = await shot(bases[stage + 1], 0);
      const eased = mix * mix * (3 - 2 * mix);
      const out = Buffer.alloc(frame.length);
      for (let p = 0; p < frame.length; p++) out[p] = Math.round(frame[p] * (1 - eased) + next[p] * eased);
      frame = out;
    }
    const file = path.join(outDir, `frame-${String(i).padStart(3, "0")}.webp`);
    const info = await sharp(frame, { raw: { width: W, height: H, channels: 3 } })
      .webp({ quality: 58, effort: 6 })
      .toFile(file);
    total += info.size;
  }
  console.log(`${FRAMES} frames, ${Math.round(total / 1024)} KB in total`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
