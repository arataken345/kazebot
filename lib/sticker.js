'use strict';
// Media conversion: images/videos -> WhatsApp stickers (WebP),
// sticker -> image, video -> audio (for "sticker with sound"), TTS.
//
// SELF-CONTAINED on purpose (2026-12-03): this module must not require
// ../config or ./binpaths, because the deployed server copy of those
// files is stale (flat-build generation) while index.js is current.
// Everything it needs is resolved inline with safe fallbacks.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const sharp = require('sharp');

// ffmpeg/ffprobe: prefer the bundled static binaries when installed,
// fall back to the system PATH (the Nodaroo container ships ffmpeg).
let FFMPEG = 'ffmpeg';
let FFPROBE = 'ffprobe';
try { const p = require('ffmpeg-static'); if (p) FFMPEG = p; } catch {}
try { const p = require('@ffprobe-installer/ffprobe'); if (p && p.path) FFPROBE = p.path; } catch {}

// Sticker pack metadata + limits (mirror of config values, inlined).
const STICKER_PACK_ID = 'kazebot.kaze';
const STICKER_PACK_NAME = 'KazeBot';
const STICKER_PACK_AUTHOR = 'Kaze';
const MAX_STICKER_VIDEO_SECONDS = 10;

function tmpFile(ext) {
  return path.join(os.tmpdir(), `kazebot-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd === 'ffmpeg' ? FFMPEG : cmd === 'ffprobe' ? FFPROBE : cmd, args, { maxBuffer: 64 * 1024 * 1024 }, (err, _stdout, stderr) => {
      if (err) reject(new Error(stderr ? String(stderr).slice(-800) : err.message));
      else resolve();
    });
  });
}

function probeDuration(file) {
  return new Promise((resolve) => {
    execFile(
      FFPROBE,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file],
      (err, stdout) => {
        if (err) return resolve(null);
        const d = parseFloat(stdout);
        resolve(Number.isFinite(d) ? d : null);
      }
    );
  });
}

// Add WhatsApp sticker EXIF metadata (pack name + author) to a WebP buffer.
function addStickerMeta(webpBuffer) {
  const json = {
    'sticker-pack-id': STICKER_PACK_ID,
    'sticker-pack-name': STICKER_PACK_NAME,
    'sticker-pack-publisher': STICKER_PACK_AUTHOR,
    emojis: ['🌙'],
  };
  const jsonBuf = Buffer.from(JSON.stringify(json), 'utf8');
  const exif = Buffer.alloc(22 + jsonBuf.length);
  // TIFF header used by WhatsApp sticker EXIF
  exif.write('II', 0);
  exif.writeUInt16LE(0x2a, 2);
  exif.writeUInt32LE(8, 4);
  exif.writeUInt16LE(1, 8);
  exif.writeUInt16LE(0x5741, 10);
  exif.writeUInt16LE(7, 12);
  exif.writeUInt32LE(jsonBuf.length, 14);
  exif.writeUInt32LE(22, 18);
  jsonBuf.copy(exif, 22);

  // Insert EXIF chunk into the WebP RIFF container.
  const riff = webpBuffer.subarray(0, 4).toString();
  if (riff !== 'RIFF') return webpBuffer;
  const chunks = [];
  let offset = 12;
  let hasExif = false;
  while (offset + 8 <= webpBuffer.length) {
    const type = webpBuffer.subarray(offset, offset + 4).toString();
    const size = webpBuffer.readUInt32LE(offset + 4);
    if (type === 'EXIF') hasExif = true;
    chunks.push(webpBuffer.subarray(offset, offset + 8 + size + (size % 2)));
    offset += 8 + size + (size % 2);
  }
  if (hasExif) return webpBuffer;
  const exifChunk = Buffer.alloc(8 + exif.length + (exif.length % 2));
  exifChunk.write('EXIF', 0);
  exifChunk.writeUInt32LE(exif.length, 4);
  exif.copy(exifChunk, 8);
  // VP8X flags: set the EXIF bit (0x08) if a VP8X chunk exists.
  // The flags byte is the first byte of VP8X chunk data, at chunk
  // offset 8 (after the 4-byte type and 4-byte size). Writing at
  // offset 12 instead corrupts the canvas-width bytes and never
  // sets the flag (fixed 2026-12-03).
  if (chunks.length && chunks[0].subarray(0, 4).toString() === 'VP8X') {
    const vp8x = Buffer.from(chunks[0]);
    vp8x[8] |= 0x08;
    chunks[0] = vp8x;
  }
  const body = Buffer.concat([...chunks, exifChunk]);
  const out = Buffer.alloc(12 + body.length);
  out.write('RIFF', 0);
  out.writeUInt32LE(4 + body.length, 4);
  out.write('WEBP', 8);
  body.copy(out, 12);
  return out;
}

// Attach sticker EXIF metadata, then verify the result still decodes.
// If metadata insertion ever produces a file a strict decoder would
// reject (for example a different sharp/libvips chunk layout on the
// server), fall back to the plain WebP so the sticker always renders.
async function safeStickerMeta(webpBuffer) {
  try {
    const out = addStickerMeta(webpBuffer);
    const meta = await sharp(out).metadata();
    if (meta.format !== 'webp' || !meta.width || !meta.height) return webpBuffer;
    await sharp(out).raw().toBuffer();
    return out;
  } catch {
    return webpBuffer;
  }
}

// Static image -> sticker WebP (512x512, padded, transparent-safe).
async function imageToSticker(inputBuffer) {
  const out = await sharp(inputBuffer)
    .resize(512, 512, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .webp({ quality: 90 })
    .toBuffer();
  return safeStickerMeta(out);
}

// Video/GIF -> animated sticker WebP (max ~10s, 512px, ~15fps).
async function videoToSticker(inputBuffer) {
  const inp = tmpFile('.bin');
  const outp = tmpFile('.webp');
  fs.writeFileSync(inp, inputBuffer);
  try {
    const dur = await probeDuration(inp);
    if (dur && dur > MAX_STICKER_VIDEO_SECONDS + 1) {
      throw new Error(`Video too long (${dur.toFixed(1)}s). Max ${MAX_STICKER_VIDEO_SECONDS}s for stickers.`);
    }
    const len = Math.min(dur || MAX_STICKER_VIDEO_SECONDS, MAX_STICKER_VIDEO_SECONDS);
    await run('ffmpeg', [
      '-y', '-i', inp, '-t', String(len),
      '-vf', 'fps=15,scale=512:512:force_original_aspect_ratio=decrease:flags=lanczos,pad=512:512:(ow-iw)/2:(oh-ih)/2:color=0x00000000,format=rgba',
      '-loop', '0', '-an', '-vsync', '0',
      '-c:v', 'libwebp', '-lossless', '0', '-q:v', '75', '-preset', 'default',
      outp,
    ]);
    return safeStickerMeta(fs.readFileSync(outp));
  } finally {
    fs.rmSync(inp, { force: true });
    fs.rmSync(outp, { force: true });
  }
}

// Sticker (WebP) -> PNG image.
async function stickerToImage(inputBuffer) {
  return sharp(inputBuffer).png().toBuffer();
}

// Video -> audio (mp3) — used for "sticker with sound" and .toaudio.
async function videoToAudio(inputBuffer) {
  const inp = tmpFile('.bin');
  const outp = tmpFile('.mp3');
  fs.writeFileSync(inp, inputBuffer);
  try {
    await run('ffmpeg', ['-y', '-i', inp, '-vn', '-ac', '1', '-ar', '44100', '-b:a', '128k', outp]);
    return fs.readFileSync(outp);
  } finally {
    fs.rmSync(inp, { force: true });
    fs.rmSync(outp, { force: true });
  }
}

// Text-to-speech (Indonesian by default) using Google Translate TTS.
// Returns an mp3 buffer. Text is chunked to ~180 chars per request.
async function tts(text, lang = 'id') {
  const clean = String(text).slice(0, 600);
  const parts = clean.match(/[^.!?\n]{1,170}([.!?\n]|$)/g) || [clean.slice(0, 170)];
  const buffers = [];
  for (const part of parts) {
    const q = part.trim();
    if (!q) continue;
    const url = `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!res.ok) throw new Error(`TTS failed (${res.status})`);
    buffers.push(Buffer.from(await res.arrayBuffer()));
  }
  if (!buffers.length) throw new Error('Nothing to say.');
  return Buffer.concat(buffers);
}

// Convert any audio buffer to OGG/Opus — the ONLY format WhatsApp voice
// notes (PTT) reliably play. Sending MP3 with ptt:true produces voice notes
// that arrive broken ("audio tidak tersedia") on phones.
async function toOpus(inputBuffer) {
  const inp = tmpFile('.bin');
  const outp = tmpFile('.ogg');
  fs.writeFileSync(inp, inputBuffer);
  try {
    await run('ffmpeg', ['-y', '-i', inp, '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', outp]);
    return fs.readFileSync(outp);
  } finally {
    fs.rmSync(inp, { force: true });
    fs.rmSync(outp, { force: true });
  }
}

module.exports = { imageToSticker, videoToSticker, stickerToImage, videoToAudio, tts, probeDuration, toOpus };
