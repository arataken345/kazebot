'use strict';
// Tiny JSON-file store: user points + per-group settings.
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const POINTS_FILE = path.join(DATA_DIR, 'points.json');
const GROUPS_FILE = path.join(DATA_DIR, 'groups.json');

function load(file, fallback) {
  try {
    if (!fs.existsSync(file)) return structuredClone(fallback);
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return structuredClone(fallback);
  }
}

function save(file, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
  fs.renameSync(tmp, file);
}

// ---------- points ----------
const points = load(POINTS_FILE, {}); // { [jid]: { name, points } }

function addPoints(jid, name, amount) {
  if (!points[jid]) points[jid] = { name: name || '', points: 0 };
  if (name) points[jid].name = name;
  points[jid].points += amount;
  save(POINTS_FILE, points);
  return points[jid].points;
}

function getPoints(jid) {
  return points[jid] ? points[jid].points : 0;
}

function topPoints(limit = 10) {
  return Object.entries(points)
    .map(([jid, v]) => ({ jid, name: v.name, points: v.points }))
    .sort((a, b) => b.points - a.points)
    .slice(0, limit);
}

// ---------- group settings ----------
const groups = load(GROUPS_FILE, {}); // { [groupJid]: { antilink, welcome } }

function getGroup(jid) {
  if (!groups[jid]) groups[jid] = { antilink: false, welcome: false };
  return groups[jid];
}

function setGroup(jid, patch) {
  Object.assign(getGroup(jid), patch);
  save(GROUPS_FILE, groups);
  return groups[jid];
}

// ---------- roleplay profiles ----------
const RP_FILE = path.join(DATA_DIR, 'rp.json');
const rp = load(RP_FILE, {}); // { [jid]: { job, jobsOwned, title, titlesOwned, inv, partner, xp, lastWork, lastDaily, dailyStreak, lastAdventure } }

function getRp(jid) {
  if (!rp[jid]) {
    rp[jid] = {
      job: null, jobsOwned: [], title: 'Warga', titlesOwned: ['Warga'],
      inv: {}, partner: null, xp: 0,
      lastWork: 0, lastDaily: 0, dailyStreak: 0, lastAdventure: 0,
    };
  }
  return rp[jid];
}

function setRp(jid, patch) {
  Object.assign(getRp(jid), patch);
  save(RP_FILE, rp);
  return rp[jid];
}

function saveRp() { save(RP_FILE, rp); }

// ---------- afk status (batch 18) ----------
const AFK_FILE = path.join(DATA_DIR, 'afk.json');
const afk = load(AFK_FILE, {}); // { [jid]: { reason, since } }

function getAfk(jid) { return afk[jid] || null; }

function setAfk(jid, reason) {
  afk[jid] = { reason: reason || '', since: Date.now() };
  save(AFK_FILE, afk);
  return afk[jid];
}

function clearAfk(jid) {
  if (!afk[jid]) return null;
  const prev = afk[jid];
  delete afk[jid];
  save(AFK_FILE, afk);
  return prev;
}

module.exports = { addPoints, getPoints, topPoints, getGroup, setGroup, getRp, setRp, saveRp, getAfk, setAfk, clearAfk };
