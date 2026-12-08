'use strict';
// Extra media helpers: audio effects, text stickers, meme stickers,
// animated sticker -> video. Appended to lib/sticker.js exports.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { FFMPEG } = require('./binpaths');
const sharp = require('sharp');

function tmpFile2(ext) {
  return path.join(os.tmpdir(), `kazebot-x-${Date.now()}-${Math.random().toString(36).slice(2, 8)}${ext}`);
}
function run2(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd === 'ffmpeg' ? FFMPEG : cmd, args, { maxBuffer: 128 * 1024 * 1024 }, (err, _o, stderr) => {
      if (err) reject(new Error(stderr ? String(stderr).slice(-800) : err.message));
      else resolve();
    });
  });
}

// ---- Audio effects (reply to an audio/voice note or video) ----
const AUDIO_FILTERS = {
  bass: 'bass=g=18',
  blown: 'acrusher=.1:1:64:0:log,volume=2',
  deep: 'asetrate=44100*0.7,aresample=44100,atempo=1.1',
  slow: 'atempo=0.7',
  fast: 'atempo=1.5',
  reverse: 'areverse',
  echo: 'aecho=0.8:0.9:200:0.4',
  robot: 'asetrate=44100*0.85,atempo=1.15,vibrato=f=8:d=0.6',
  nightcore: 'asetrate=44100*1.25,aresample=44100',
};

async function audioEffect(inputBuffer, effect) {
  const filter = AUDIO_FILTERS[effect];
  if (!filter) throw new Error(`Unknown effect: ${effect}`);
  const inp = tmpFile2('.bin');
  const outp = tmpFile2('.mp3');
  fs.writeFileSync(inp, inputBuffer);
  try {
    await run2('ffmpeg', ['-y', '-i', inp, '-vn', '-af', filter, '-ac', '1', '-ar', '44100', '-b:a', '128k', outp]);
    return fs.readFileSync(outp);
  } finally {
    fs.rmSync(inp, { force: true });
    fs.rmSync(outp, { force: true });
  }
}

// ---- Text -> sticker image (TTP: white text on dark; ATTP: rainbow) ----
function escapeXml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function wrapText(text, perLine = 12, maxLines = 6) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let cur = '';
  for (const w of words) {
    if ((cur + ' ' + w).trim().length > perLine && cur) { lines.push(cur.trim()); cur = w; }
    else cur += ' ' + w;
    if (lines.length >= maxLines) break;
  }
  if (cur.trim() && lines.length < maxLines) lines.push(cur.trim());
  return lines.slice(0, maxLines);
}

async function textSticker(text, mode = 'ttp') {
  const lines = wrapText(text, 12, 6);
  const fontSize = lines.some((l) => l.length > 9) ? 64 : 78;
  const lineHeight = fontSize * 1.25;
  const startY = 256 - ((lines.length - 1) * lineHeight) / 2;
  const colors = ['#ff5d5d', '#ffb84d', '#f9f871', '#7dff7a', '#5dc8ff', '#c792ff'];
  const tspans = lines.map((l, i) => {
    const fill = mode === 'attp' ? colors[i % colors.length] : '#ffffff';
    return `<text x="256" y="${startY + i * lineHeight}" text-anchor="middle" font-family="Arial, sans-serif" font-size="${fontSize}" font-weight="bold" fill="${fill}" stroke="#000000" stroke-width="2">${escapeXml(l)}</text>`;
  }).join('');
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg"><rect width="512" height="512" fill="rgba(0,0,0,0)"/>${tspans}</svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}

// ---- Meme sticker: top/bottom text over an image ----
async function memeSticker(inputBuffer, top, bottom) {
  const base = sharp(inputBuffer).resize(512, 512, { fit: 'cover' });
  const mkText = (t, y) => `<text x="256" y="${y}" text-anchor="middle" font-family="Arial, sans-serif" font-size="52" font-weight="bold" fill="#ffffff" stroke="#000000" stroke-width="6" paint-order="stroke">${escapeXml(t.toUpperCase().slice(0, 24))}</text>`;
  const svg = `<svg width="512" height="512" xmlns="http://www.w3.org/2000/svg">${top ? mkText(top, 60) : ''}${bottom ? mkText(bottom, 485) : ''}</svg>`;
  return base.composite([{ input: Buffer.from(svg) }]).png().toBuffer();
}

// ---- Animated sticker (webp) -> mp4 video ----
async function stickerToVideo(inputBuffer) {
  const inp = tmpFile2('.webp');
  const outp = tmpFile2('.mp4');
  fs.writeFileSync(inp, inputBuffer);
  try {
    await run2('ffmpeg', ['-y', '-i', inp, '-vf', 'scale=512:512:flags=lanczos,format=yuv420p', '-c:v', 'libx264', '-movflags', 'faststart', '-r', '30', outp]);
    return fs.readFileSync(outp);
  } finally {
    fs.rmSync(inp, { force: true });
    fs.rmSync(outp, { force: true });
  }
}

module.exports = { AUDIO_FILTERS, audioEffect, textSticker, memeSticker, stickerToVideo };
