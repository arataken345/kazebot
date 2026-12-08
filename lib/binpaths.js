'use strict';
// Resolve ffmpeg/ffprobe binaries: prefer the bundled static binaries
// (npm packages ffmpeg-static / @ffprobe-installer/ffprobe) so the bot
// works in containers that don't ship ffmpeg; fall back to system PATH.
let FFMPEG = 'ffmpeg';
let FFPROBE = 'ffprobe';
try { const p = require('ffmpeg-static'); if (p) FFMPEG = p; } catch {}
try { const p = require('@ffprobe-installer/ffprobe'); if (p && p.path) FFPROBE = p.path; } catch {}
module.exports = { FFMPEG, FFPROBE };
