'use strict';
// Downloaders: YouTube (via yt-dlp binary) and TikTok (via tikwm API).
// yt-dlp: uses a system binary if present, otherwise downloads the
// standalone binary once into ./bin (needs internet on first use).
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');
const { FFMPEG, FFPROBE } = require('./binpaths');

const BIN_DIR = path.join(__dirname, '..', 'bin');
const LOCAL_YTDLP = path.join(BIN_DIR, 'yt-dlp');
// The standalone yt-dlp binary is a PyInstaller one-file app: it extracts
// itself into TMPDIR on every run. Some containers have a broken/noexec
// /tmp, which kills it with "decompression resulted in return code -1".
// Force extraction into our own folder instead.
const YT_TMP = path.join(BIN_DIR, 'tmp');
try { fs.mkdirSync(YT_TMP, { recursive: true }); } catch {}
const CHILD_ENV = { ...process.env, TMPDIR: YT_TMP };
let ytDlpPathPromise = null;

function exec(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 256 * 1024 * 1024, timeout: opts.timeout || 180_000, env: CHILD_ENV }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr ? String(stderr).slice(-600) : '') || err.message));
      else resolve(stdout);
    });
  });
}

async function findYtDlp() {
  if (fs.existsSync(LOCAL_YTDLP)) return LOCAL_YTDLP;
  try { await exec('yt-dlp', ['--version'], { timeout: 10_000 }); return 'yt-dlp'; } catch {}
  try { await exec('python3', ['-m', 'yt_dlp', '--version'], { timeout: 10_000 }); return null; } catch {}
  return undefined; // needs download
}

async function ensureYtDlp() {
  if (ytDlpPathPromise) return ytDlpPathPromise;
  ytDlpPathPromise = (async () => {
    const found = await findYtDlp();
    if (found) return { bin: found, prefix: [] };
    if (found === null) return { bin: 'python3', prefix: ['-m', 'yt_dlp'] };
    fs.mkdirSync(BIN_DIR, { recursive: true });
    const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp_linux', { redirect: 'follow' });
    if (!res.ok) throw new Error('Gagal mengunduh yt-dlp (dibutuhkan untuk download YouTube).');
    fs.writeFileSync(LOCAL_YTDLP, Buffer.from(await res.arrayBuffer()));
    fs.chmodSync(LOCAL_YTDLP, 0o755);
    return { bin: LOCAL_YTDLP, prefix: [] };
  })();
  return ytDlpPathPromise;
}

function isYouTubeUrl(s) {
  return /(youtube\.com\/(watch|shorts|music)|youtu\.be\/)/i.test(s || '');
}

// Buffer-returning helpers (stdout as Buffer).
function execBuffer(cmd, args, timeout = 240_000) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { maxBuffer: 512 * 1024 * 1024, timeout, encoding: 'buffer', env: CHILD_ENV }, (err, stdout, stderr) => {
      if (err) reject(new Error((stderr ? stderr.toString().slice(-600) : '') || err.message));
      else resolve(stdout);
    });
  });
}

// YouTube increasingly blocks datacenter IPs ("Sign in to confirm you're
// not a bot"). We rotate player clients, and if a cookies.txt is placed
// next to config.js (or YT_COOKIES points to one), it is used — that is
// the reliable fix on server IPs.
const CLIENTS = ['ios', 'web_safari', 'android_vr', 'tv_embedded', null];
const CLIENTS_WITH_COOKIES = ['mweb', null, 'web_safari', 'ios', 'android_vr', 'tv_embedded'];
function ytExtraArgs(client, useCookies = true) {
  const args = [];
  const cookiesPath = process.env.YT_COOKIES || path.join(__dirname, '..', 'cookies.txt');
  if (useCookies && fs.existsSync(cookiesPath)) args.push('--cookies', cookiesPath);
  // JS challenge solving: current yt-dlp needs a JS runtime + the EJS solver
  // scripts, otherwise YouTube's signature challenges fail silently and the
  // format list comes back EMPTY (storyboards only) even with a valid PO
  // token. The bot itself runs on Node, so point yt-dlp at the same binary.
  args.push('--js-runtimes', `node:${process.execPath}`);
  args.push('--remote-components', 'ejs:github');
  // PO Token provider (bgutil): without a proof-of-origin token, YouTube
  // returns an EMPTY format list to server IPs even with cookies. The plugin
  // ships as a ZIP in bin/yt-dlp-plugins/ next to the yt-dlp binary — that
  // is the only layout the standalone binary actually loads (verified live:
  // --plugin-dirs and extracted folders are ignored, "Plugin directories:
  // none"; the adjacent ZIP registers "bgutil:http (external)").
  const pluginZip = path.join(__dirname, '..', 'bin', 'yt-dlp-plugins', 'bgutil-ytdlp-pot-provider.zip');
  if (fs.existsSync(pluginZip)) {
    args.push('--extractor-args', `youtubepot-bgutilhttp:base_url=${process.env.POT_BASE_URL || 'http://127.0.0.1:4416'}`);
  }
  if (client) args.push('--extractor-args', `youtube:player_client=${client}`);
  return args;
}
function hasCookies() {
  const cookiesPath = process.env.YT_COOKIES || path.join(__dirname, '..', 'cookies.txt');
  return fs.existsSync(cookiesPath);
}
// Pull the meaningful ERROR lines out of yt-dlp's stderr for reporting.
function ytErrText(e) {
  const raw = (e?.message || '').toString();
  const errs = raw.split('\n').filter((l) => /ERROR|error/i.test(l)).slice(-2).join(' ').trim();
  return (errs || raw.slice(-250)).slice(0, 280);
}

function probeCodecs(file) {
  return new Promise((resolve) => {
    execFile(FFPROBE, ['-v', 'quiet', '-print_format', 'json', '-show_streams', '-show_format', file],
      { timeout: 30000 }, (err, stdout) => {
        if (err) return resolve(null);
        try { resolve(JSON.parse(stdout)); } catch { resolve(null); }
      });
  });
}
function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG, args, { timeout: 600000, maxBuffer: 1024 * 1024 * 16 },
      (err) => (err ? reject(err) : resolve()));
  });
}
// WhatsApp refuses videos whose codecs it dislikes (VP9/AV1/WebM arrive fine
// but show "file video bermasalah"). Normalise everything to H.264 + AAC in
// an MP4 with faststart; a plain remux when the codecs are already right.
async function normalizeVideo(buf) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ytvid-'));
  const inFile = path.join(dir, 'in.bin');
  const outFile = path.join(dir, 'out.mp4');
  try {
    fs.writeFileSync(inFile, buf);
    const info = await probeCodecs(inFile);
    if (!info || !info.streams) return buf;
    const v = info.streams.find((s) => s.codec_type === 'video');
    const a = info.streams.find((s) => s.codec_type === 'audio');
    if (!v) return buf;
    const okV = v.codec_name === 'h264';
    const okA = !a || a.codec_name === 'aac';
    if (okV && okA) {
      await runFfmpeg(['-y', '-i', inFile, '-c', 'copy', '-movflags', '+faststart', outFile]);
    } else {
      await runFfmpeg(['-y', '-i', inFile,
        '-vf', "scale='min(720,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', outFile]);
    }
    const out = fs.readFileSync(outFile);
    return out.length ? out : buf;
  } catch {
    return buf;
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
  }
}

async function ytAudioBuffer(target, isSearch) {
  const { bin, prefix } = await ensureYtDlp();
  const url = isSearch ? `ytsearch1:${target}` : target;
  let buf = null, lastErr = null;
  // Attempts: every client with cookies, then mweb WITHOUT cookies as the
  // last resort (a signed-in account can be placed in YouTube's SABR-only
  // experiment, where its formats vanish; the anonymous mweb + PO token
  // path is the combination yt-dlp recommends for GVS tokens).
  const attempts = (hasCookies() ? CLIENTS_WITH_COOKIES : CLIENTS).map((c) => ({ c, ck: true }));
  attempts.push({ c: 'mweb', ck: false });
  for (const { c: client, ck } of attempts) {
    try {
      buf = await execBuffer(bin, [
        ...prefix, '--no-playlist', '-f', 'bestaudio/best/b*', '--max-filesize', '25M',
        '-o', '-', '--no-warnings', ...ytExtraArgs(client, ck), url,
      ]);
      if (buf && buf.length > 10_000) break;
      buf = null;
    } catch (e) { lastErr = e; }
  }
  if (!buf) {
    console.error('yt-dlp audio fail:', lastErr?.message || '(no stderr)');
    // Probe which formats YouTube actually offers for this target, so the
    // failure message shows whether the format list is empty (SABR/PO wall).
    let probe = '';
    try {
      const out = await exec(bin, [...prefix, '--no-playlist', '-F', '--no-warnings', ...ytExtraArgs(null), url], { timeout: 60_000 });
      const fmtLines = String(out).split('\n').filter((l) => /^\d+\s/.test(l.trim()));
      probe = fmtLines.length ? `Format tersedia: ${fmtLines.length} (teratas: ${fmtLines[fmtLines.length - 1].trim().slice(0, 80)})` : 'Daftar format KOSONG dari YouTube.';
    } catch (e) { probe = `Probe format gagal: ${ytErrText(e)}`; }
    throw new Error(`Gagal ambil audio dari YouTube. (${ytErrText(lastErr)}) ${probe}`);
  }
  // Re-encode to mp3 via ffmpeg pipe for consistent playback.
  return new Promise((resolve, reject) => {
    const ff = execFile(require('./binpaths').FFMPEG, ['-y', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '44100', '-b:a', '128k', '-f', 'mp3', 'pipe:1'],
      { maxBuffer: 512 * 1024 * 1024, encoding: 'buffer' }, (err, stdout) => {
        if (err) resolve(buf); // fall back to original audio
        else resolve(stdout);
      });
    ff.stdin.end(buf);
  });
}

async function ytVideoBuffer(url) {
  const { bin, prefix } = await ensureYtDlp();
  let buf = null, lastErr = null;
  const attempts = (hasCookies() ? CLIENTS_WITH_COOKIES : CLIENTS).map((c) => ({ c, ck: true }));
  attempts.push({ c: 'mweb', ck: false });
  for (const { c: client, ck } of attempts) {
    try {
      buf = await execBuffer(bin, [
        ...prefix, '--no-playlist',
        '-f', 'best[height<=720][vcodec^=avc1]/best[height<=720][ext=mp4]/best[height<=720]/best/b*',
        '--max-filesize', '60M', '-o', '-', '--no-warnings', ...ytExtraArgs(client, ck), url,
      ]);
      if (buf && buf.length > 10_000) break;
      buf = null;
    } catch (e) { lastErr = e; }
  }
  if (!buf) { console.error('yt-dlp video fail:', lastErr?.message || '(no stderr)'); throw new Error(`Gagal ambil video dari YouTube. (${ytErrText(lastErr)})`); }
  return normalizeVideo(buf);
}

async function ytInfo(target, isSearch) {
  const { bin, prefix } = await ensureYtDlp();
  const url = isSearch ? `ytsearch1:${target}` : target;
  for (const client of CLIENTS) {
    try {
      const out = await exec(bin, [...prefix, '--no-playlist', '-j', '--no-warnings', ...ytExtraArgs(client), url], { timeout: 60_000 });
      const line = String(out).split('\n').find((l) => l.trim().startsWith('{'));
      if (line) return JSON.parse(line);
    } catch {}
  }
  return null;
}

// TikTok via tikwm public API: returns { nowm, music, title, author }.
async function tiktok(url) {
  const res = await fetch(`https://www.tikwm.com/api/?url=${encodeURIComponent(url)}&hd=1`, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`TikTok API error (${res.status})`);
  const json = await res.json();
  if (!json || json.code !== 0 || !json.data) throw new Error('Video TikTok tidak ditemukan / API sedang bermasalah.');
  const d = json.data;
  return {
    title: d.title || '',
    author: d.author?.nickname || '',
    nowm: d.hdplay || d.play,
    wm: d.wmplay,
    music: d.music,
  };
}

async function fetchBuffer(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Download gagal (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}

// ---- Twitter / X via public embed APIs (vxtwitter, fxtwitter fallback) ----
// Returns { text, author, media: [{ type: 'video'|'image', url }] }.
async function twitter(url) {
  const m = String(url || '').match(/(?:twitter\.com|x\.com)\/([^/?#]+)\/status\/(\d+)/i);
  if (!m) throw new Error('Link-nya bukan link tweet. Contoh: https://x.com/user/status/123456');
  const [, user, id] = m;
  // vxtwitter
  try {
    const res = await fetch(`https://api.vxtwitter.com/${user}/status/${id}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (res.ok) {
      const j = await res.json();
      const media = (j.media_extended || []).map((x) => ({ type: x.type === 'video' ? 'video' : 'image', url: x.url })).filter((x) => x.url);
      if (media.length || j.text) return { text: j.text || '', author: j.user_screen_name || user, media };
    }
  } catch {}
  // fxtwitter fallback
  const res2 = await fetch(`https://api.fxtwitter.com/${user}/status/${id}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res2.ok) throw new Error(`API Twitter error (${res2.status})`);
  const j2 = await res2.json();
  const t = j2.tweet || {};
  const media = [];
  for (const v of t.media?.videos || []) media.push({ type: 'video', url: v.url });
  for (const p of t.media?.photos || []) media.push({ type: 'image', url: p.url });
  return { text: t.text || '', author: t.author?.screen_name || user, media };
}

// ---- Generic yt-dlp video (Instagram etc.) ----
async function genericVideoBuffer(url) {
  const { bin, prefix } = await ensureYtDlp();
  try {
    const buf = await execBuffer(bin, [
      ...prefix, '--no-playlist',
      '-f', 'best[height<=720][vcodec^=avc1]/best[height<=720][ext=mp4]/best[height<=720]/best',
      '--max-filesize', '60M', '-o', '-', '--no-warnings', ...ytExtraArgs(null), url,
    ]);
    if (buf && buf.length > 10_000) return normalizeVideo(buf);
    throw new Error('hasil kosong');
  } catch (e) {
    throw new Error(`Gagal ambil videonya — situsnya mungkin membatasi akses server. (${(e.message || '').slice(0, 120)})`);
  }
}

// ── Owner diagnostics for the YouTube + POT pipeline ───────────────────────
// Separates the three possible failure layers: provider server alive? →
// provider can mint a token HERE? → yt-dlp plugin loads and formats return?
async function ytDiagnose() {
  const base = process.env.POT_BASE_URL || 'http://127.0.0.1:4416';
  const lines = [];
  // 1) provider alive?
  try {
    const r = await fetch(`${base}/ping`, { signal: AbortSignal.timeout(10_000) });
    const j = await r.json();
    lines.push(`Provider: HIDUP (v${j.version}, uptime ${Math.round(j.server_uptime)}s)`);
  } catch (e) { lines.push(`Provider: MATI/TIDAK TERJANGKAU (${e.message})`); return lines.join('\n'); }
  // 2) provider can mint here?
  const t0 = Date.now();
  try {
    const r = await fetch(`${base}/get_pot`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}', signal: AbortSignal.timeout(240_000),
    });
    const j = await r.json();
    if (j.poToken) lines.push(`Mint token: BERHASIL (${Math.round((Date.now() - t0) / 1000)}s, token ${j.poToken.length} char)`);
    else lines.push(`Mint token: GAGAL — respon tanpa token: ${JSON.stringify(j).slice(0, 200)}`);
  } catch (e) { lines.push(`Mint token: ERROR (${e.message})`); }
  // 3) yt-dlp verbose format listing
  try {
    const { bin, prefix } = await ensureYtDlp();
    const out = await new Promise((resolve) => {
      execFile(bin, [...prefix, '-v', '--no-playlist', '-F', ...ytExtraArgs(null), 'https://www.youtube.com/watch?v=8Ebyb6SdhH8'],
        { maxBuffer: 64 * 1024 * 1024, timeout: 240_000, env: CHILD_ENV },
        (err, stdout, stderr) => resolve(`${stdout || ''}\n${stderr || ''}`));
    });
    const fmtCount = out.split('\n').filter((l) => /^\d+\s/.test(l.trim())).length;
    const potLines = out.split('\n').filter((l) => /pot|plugin/i.test(l)).slice(0, 6).map((l) => l.trim().slice(0, 160));
    const errLine = out.split('\n').filter((l) => /ERROR/.test(l)).slice(-1)[0];
    lines.push(`yt-dlp: ${fmtCount} format ketemu.`);
    if (potLines.length) lines.push('Baris POT/plugin:\n' + potLines.join('\n'));
    else lines.push('Baris POT/plugin: TIDAK ADA — plugin tidak jalan!');
    if (errLine) lines.push(`Error terakhir: ${errLine.trim().slice(0, 200)}`);
  } catch (e) { lines.push(`yt-dlp: ERROR (${e.message})`); }
  return lines.join('\n');
}

module.exports = { isYouTubeUrl, ytAudioBuffer, ytVideoBuffer, ytInfo, tiktok, fetchBuffer, twitter, genericVideoBuffer, ytDiagnose, normalizeVideo };
