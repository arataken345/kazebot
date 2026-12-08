'use strict';
// ============================================================
//  Batch 18 — group features:
//  18a: native polls (.poll), warn system (.warn/.warnings/
//       .unwarn/.warnlimit), AFK (.afk), custom welcome text
//       (.setwelcome, rendered from index.js), anti-spam flood
//       (.antispam).
//  18b: antidelete (.antidelete), anti-view-once (.rvo),
//       anti-call (.anticall — global, owner never blocked).
//  Every toggle is per-group, admin-only, default OFF — the
//  same pattern as .rp / .utama (batch 3).
// ============================================================
const pino = require('pino');
const { downloadMediaMessage, jidNormalizedUser } = require('@whiskeysockets/baileys');
const store = require('./store');
const config = require('../config');

const logger = pino({ level: 'silent' });
const num = (jid) => String(jid || '').split('@')[0].split(':')[0];
const isOwnerNum = (jid) => !!config.ownerNumber && num(jid) === num(config.ownerNumber);

function mentionsOf(msg) {
  const out = [];
  const m = msg?.message || {};
  for (const k of Object.keys(m)) {
    const ci = m[k]?.contextInfo;
    if (ci?.mentionedJid) out.push(...ci.mentionedJid);
  }
  return [...new Set(out.map((j) => jidNormalizedUser(j)))];
}

function fmtDur(ms) {
  const s = Math.max(1, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), d = s % 60;
  if (h > 0) return `${h} jam ${m} menit`;
  if (m > 0) return `${m} menit ${d} detik`;
  return `${d} detik`;
}

function toggleArg(args) {
  const m = (args[0] || '').toLowerCase();
  if (m === 'on' || m === 'nyala') return true;
  if (m === 'off' || m === 'mati') return false;
  return null;
}

async function adminOrOwner(ctx) {
  if (ctx.isOwner(ctx.senderJid)) return true;
  try {
    const { isAdmin } = await ctx.groupAdmins(ctx.sock, ctx.chatJid, ctx.senderJid, ctx.senderPn);
    return !!isAdmin;
  } catch { return false; }
}

async function downloadStored(sock, key, content) {
  const fake = { key, message: content };
  return downloadMediaMessage(fake, 'buffer', {}, { logger, reuploadRequest: () => Promise.resolve() })
    .catch(() => downloadMediaMessage(fake, 'buffer', {}, { logger }));
}

// ---------------- in-memory state ----------------
const flood = new Map();      // `${group}|${user}` -> { times: number[], mutedUntil: number }
const joinTimes = new Map();  // `${group}|${user}` -> joined-at timestamp
const afkPinged = new Map();  // `${group}|${afkUser}` -> last bot AFK notice ts
const reposted = new Map();   // `${remoteJid}|${id}` -> ts (antidelete dedupe)

function noteJoin(groupJid, participantJid) {
  joinTimes.set(`${groupJid}|${jidNormalizedUser(participantJid)}`, Date.now());
}

// ============================================================
//  Per-message hook (index.js calls this for every notify
//  message before command handling). Returns true when the
//  message must be dropped (muted by antispam).
// ============================================================
async function onMessage(ctx) {
  const { sock, msg, chatJid, senderJid, isGroup, body, reply } = ctx;
  let drop = false;
  try {
    // ---- AFK: sender is back ----
    const myAfk = store.getAfk(senderJid);
    if (myAfk && !/^\.afk\b/i.test(body || '')) {
      store.clearAfk(senderJid);
      await reply(`👋 @${num(senderJid)} udah balik! (AFK ${fmtDur(Date.now() - myAfk.since)}${myAfk.reason ? `: ${myAfk.reason}` : ''})`, { mentions: [senderJid] }).catch(() => {});
    }
    if (isGroup) {
      // ---- AFK: someone mentioned an AFK user ----
      for (const target of mentionsOf(msg)) {
        if (target === senderJid) continue;
        const a = store.getAfk(target);
        if (!a) continue;
        const key = `${chatJid}|${target}`;
        if (Date.now() - (afkPinged.get(key) || 0) < 30_000) continue;
        afkPinged.set(key, Date.now());
        await reply(`💤 @${num(target)} lagi AFK${a.reason ? `: ${a.reason}` : ''} (udah ${fmtDur(Date.now() - a.since)})`, { mentions: [target] }).catch(() => {});
      }
      // ---- anti-spam / flood ----
      const settings = store.getGroup(chatJid);
      if (settings.antispam && !ctx.isOwner(senderJid)) {
        const { isAdmin } = await ctx.groupAdmins(sock, chatJid, senderJid, ctx.senderPn).catch(() => ({ isAdmin: false }));
        if (!isAdmin) {
          const key = `${chatJid}|${senderJid}`;
          const now = Date.now();
          let st = flood.get(key);
          if (!st) { st = { times: [], mutedUntil: 0 }; flood.set(key, st); }
          if (st.mutedUntil > now) {
            await sock.sendMessage(chatJid, { delete: msg.key }).catch(() => {});
            drop = true;
          } else {
            st.times = st.times.filter((t) => now - t < 10_000);
            st.times.push(now);
            const joinedAt = joinTimes.get(key) || 0;
            const limit = joinedAt && now - joinedAt < 60_000 ? 4 : 6; // stricter for brand-new members
            if (st.times.length > limit) {
              st.mutedUntil = now + 60_000;
              st.times = [];
              await sock.sendMessage(chatJid, { delete: msg.key }).catch(() => {});
              await reply(`🤐 @${num(senderJid)} jangan nge-flood ya — pesanmu aku hapus dulu selama 1 menit.`, { mentions: [senderJid] }).catch(() => {});
              drop = true;
            }
          }
        }
      }
    }
  } catch (e) {
    console.error('groupx onMessage error:', e);
  }
  return drop;
}

// ============================================================
//  Antidelete: repost a message whose original was revoked.
//  Called from index.js on REVOKE protocol messages and on
//  the messages.delete event. Deduped between the two paths.
// ============================================================
async function onDeleted(sock, origKey, msgStore) {
  try {
    const chatJid = origKey?.remoteJid;
    if (!chatJid || !chatJid.endsWith('@g.us') || !origKey.id) return;
    if (!store.getGroup(chatJid).antidelete) return;
    const dedupeKey = `${chatJid}|${origKey.id}`;
    const now = Date.now();
    if (now - (reposted.get(dedupeKey) || 0) < 30_000) return;
    const content = msgStore.get(origKey);
    if (!content) return; // too old / not in the 500-message store
    reposted.set(dedupeKey, now);
    const sender = origKey.participant || chatJid;
    const header = `🗑️ *Antidelete* — pesan dari @${num(sender)} dihapus, nih isinya:`;
    const mentions = [jidNormalizedUser(sender)];
    const fake = { key: origKey, message: content };
    if (content.conversation || content.extendedTextMessage?.text) {
      const text = content.conversation || content.extendedTextMessage.text;
      await sock.sendMessage(chatJid, { text: `${header}\n\n${text}`, mentions });
      return;
    }
    if (content.imageMessage || content.videoMessage || content.audioMessage || content.stickerMessage || content.documentMessage) {
      const buffer = await downloadStored(sock, origKey, content).catch(() => null);
      if (!buffer) {
        await sock.sendMessage(chatJid, { text: `${header}\n(media-nya udah nggak bisa diambil lagi)`, mentions });
        return;
      }
      if (content.imageMessage) await sock.sendMessage(chatJid, { image: buffer, caption: header, mentions });
      else if (content.videoMessage) await sock.sendMessage(chatJid, { video: buffer, caption: header, mentions });
      else if (content.audioMessage) {
        await sock.sendMessage(chatJid, { text: header, mentions });
        await sock.sendMessage(chatJid, { audio: buffer, mimetype: 'audio/ogg; codecs=opus', ptt: !!content.audioMessage.ptt });
      } else if (content.stickerMessage) {
        await sock.sendMessage(chatJid, { text: header, mentions });
        await sock.sendMessage(chatJid, { sticker: buffer });
      } else {
        await sock.sendMessage(chatJid, { document: buffer, fileName: content.documentMessage.fileName || 'file', mimetype: content.documentMessage.mimetype || 'application/octet-stream', caption: header, mentions });
      }
      return;
    }
    // Other types (poll creation, reactions, …) are not reposted.
  } catch (e) {
    console.error('groupx onDeleted error:', e);
  }
}

// ============================================================
//  Anti-view-once: when a view-once media lands in a group
//  with .rvo on, resend it as normal media.
// ============================================================
function unwrapViewOnce(message) {
  if (!message) return null;
  const inner = message.viewOnceMessage?.message
    || message.viewOnceMessageV2?.message
    || message.viewOnceMessageV2Extension?.message;
  if (inner && (inner.imageMessage || inner.videoMessage)) return inner;
  if ((message.imageMessage?.viewOnce || message.videoMessage?.viewOnce)) return message;
  return null;
}

async function onViewOnce(sock, msg) {
  try {
    const chatJid = msg.key.remoteJid;
    if (!chatJid.endsWith('@g.us')) return;
    if (!store.getGroup(chatJid).rvo) return;
    const inner = unwrapViewOnce(msg.message);
    if (!inner) return;
    const sender = jidNormalizedUser(msg.key.participant || chatJid);
    const caption = `👁️ *Anti view-once* — media sekali-lihat dari @${num(sender)}:`;
    const buffer = await downloadStored(sock, msg.key, inner).catch(() => null);
    if (!buffer) return;
    if (inner.imageMessage) await sock.sendMessage(chatJid, { image: buffer, caption, mentions: [sender] });
    else if (inner.videoMessage) await sock.sendMessage(chatJid, { video: buffer, caption, mentions: [sender] });
  } catch (e) {
    console.error('groupx onViewOnce error:', e);
  }
}

// ============================================================
//  Anti-call: reject incoming calls while the global toggle
//  is on. The owner is never rejected.
// ============================================================
async function onCall(sock, events) {
  try {
    if (!store.getGroup('global').anticall) return;
    for (const c of events || []) {
      if (c.status !== 'offer') continue;
      if (isOwnerNum(c.from)) continue;
      await sock.rejectCall(c.id, c.from).catch(() => {});
      console.log(`[anticall] panggilan dari ${num(c.from)} ditolak.`);
    }
  } catch (e) {
    console.error('groupx onCall error:', e);
  }
}

// ============================================================
//  Commands
// ============================================================
async function handle(ctx) {
  const { sock, msg, chatJid, senderJid, isGroup, cmd, args, argText, reply, PREFIX } = ctx;
  const settings = isGroup ? store.getGroup(chatJid) : null;

  switch (cmd) {
    case 'poll': {
      const parts = (argText || '').split('|').map((s) => s.trim()).filter(Boolean);
      if (parts.length < 3) return reply(`Formatnya: ${PREFIX}poll Pertanyaan? | Opsi 1 | Opsi 2\nMinimal 1 pertanyaan + 2 opsi, maksimal 12 opsi.`);
      const [question, ...options] = parts;
      if (options.length > 12) return reply('Opsi poll maksimal 12 ya.');
      await sock.sendMessage(chatJid, { poll: { name: question, values: options, selectableCount: 1 } });
      return true;
    }

    case 'afk': {
      const reason = (argText || '').slice(0, 120);
      store.setAfk(senderJid, reason);
      return reply(`💤 Kamu sekarang AFK${reason ? `: ${reason}` : ''}. Kirim pesan apa aja nanti buat balik.`);
    }

    case 'warn': case 'warnings': case 'unwarn': case 'warnlimit': {
      if (!isGroup) return reply('Perintah warn khusus di dalam grup.');
      const mentions = mentionsOf(msg);
      const quotedParticipant = ctx.quoted?.participant ? jidNormalizedUser(ctx.quoted.participant) : null;
      const target = mentions[0] || quotedParticipant;

      if (cmd === 'warnlimit') {
        if (!(await adminOrOwner(ctx))) return reply('Cuma admin grup yang bisa ngatur batas warn.');
        const n = parseInt(args[0], 10);
        if (Number.isNaN(n)) return reply(`⚠️ Batas auto-kick di grup ini: *${settings.warnLimit ?? 3} warn* (0 = nggak ada auto-kick).\nAdmin bisa ganti: ${PREFIX}warnlimit <0-10>`);
        if (n < 0 || n > 10) return reply('Batasnya antara 0 sampai 10 ya.');
        store.setGroup(chatJid, { warnLimit: n });
        return reply(`⚠️ Batas auto-kick diatur ke *${n === 0 ? 'mati (tanpa auto-kick)' : `${n} warn`}*.`);
      }

      if (cmd === 'warnings') {
        const who = target || senderJid;
        if (who !== senderJid && !(await adminOrOwner(ctx))) return reply('Kamu cuma bisa lihat warn kamu sendiri.');
        const list = (settings.warns || {})[who] || [];
        if (!list.length) return reply(`✅ @${num(who)} bersih — belum pernah kena warn di grup ini.`, { mentions: [who] });
        const lines = list.map((w, i) => `${i + 1}. ${w.reason || '(tanpa alasan)'} — oleh @${num(w.by)}`);
        return reply(`⚠️ *Warn @${num(who)}* (${list.length}/${settings.warnLimit ?? 3}):\n${lines.join('\n')}`, { mentions: [who, ...list.map((w) => w.by).filter(Boolean)] });
      }

      // .warn / .unwarn need a target and admin rights.
      if (!target) return reply(`Tag orangnya atau balas pesannya: ${PREFIX}${cmd} @orang${cmd === 'warn' ? ' [alasan]' : ''}`);
      if (target === senderJid && cmd === 'warn') return reply('Nggak bisa nge-warn diri sendiri. 😅');
      if (!(await adminOrOwner(ctx))) return reply('Cuma admin grup yang bisa pakai ini.');

      const warns = { ...(settings.warns || {}) };
      if (cmd === 'unwarn') {
        const list = warns[target] || [];
        if (!list.length) return reply(`@${num(target)} memang nggak punya warn.`, { mentions: [target] });
        list.pop();
        if (list.length) warns[target] = list; else delete warns[target];
        store.setGroup(chatJid, { warns });
        return reply(`✅ Satu warn @${num(target)} dicabut. Sisa: *${list.length}*.`, { mentions: [target] });
      }

      // .warn
      const reason = (argText || '').replace(/@\d+\s*/, '').trim().slice(0, 200);
      const list = [...(warns[target] || []), { by: senderJid, reason, at: Date.now() }];
      warns[target] = list;
      store.setGroup(chatJid, { warns });
      const limit = settings.warnLimit ?? 3;
      if (limit > 0 && list.length >= limit) {
        try {
          await sock.groupParticipantsUpdate(chatJid, [target], 'remove');
          delete warns[target];
          store.setGroup(chatJid, { warns });
          return reply(`🚫 @${num(target)} kena *${list.length} warn* dan aku keluarkan dari grup.${reason ? `\nAlasan terakhir: ${reason}` : ''}`, { mentions: [target] });
        } catch {
          return reply(`⚠️ @${num(target)} kena warn ke-${list.length}${reason ? `: ${reason}` : ''} — udah nyampe batas auto-kick, tapi aku gagal ngeluarin dia (aku harus jadi admin grup dulu).`, { mentions: [target] });
        }
      }
      return reply(`⚠️ @${num(target)} kena warn *${list.length}/${limit || '∞'}*${reason ? `: ${reason}` : ''}.`, { mentions: [target] });
    }

    case 'setwelcome': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      if (!(await adminOrOwner(ctx))) return reply('Cuma admin grup yang bisa ngatur teks welcome.');
      const text = (argText || '').trim();
      if (!text) {
        return reply(settings.welcomeText
          ? `👋 Teks welcome grup ini:\n${settings.welcomeText}\n\nPlaceholder: {nama} dan {grup}. Hapus pakai ${PREFIX}setwelcome hapus`
          : `Belum ada teks welcome kustom — masih pakai teks bawaan.\nAtur pakai: ${PREFIX}setwelcome Halo {nama}, selamat datang di {grup}!`);
      }
      if (text.toLowerCase() === 'hapus' || text.toLowerCase() === 'reset') {
        store.setGroup(chatJid, { welcomeText: null });
        return reply('👋 Teks welcome kustom dihapus — balik ke teks bawaan.');
      }
      store.setGroup(chatJid, { welcomeText: text.slice(0, 500) });
      return reply('👋 Teks welcome disimpan. Pastikan saklarnya nyala juga ya: ' + PREFIX + 'welcome on');
    }

    case 'antispam': case 'antidelete': case 'rvo': case 'antivo': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const key = cmd === 'antivo' ? 'rvo' : cmd;
      const label = { antispam: '🤐 Antispam', antidelete: '🗑️ Antidelete', rvo: '👁️ Anti view-once' }[key];
      const mode = toggleArg(args);
      if (mode === null) return reply(`${label} di grup ini sekarang: *${settings[key] ? 'ON ✅' : 'OFF 🚫'}*\nAdmin bisa ganti pakai ${PREFIX}${cmd} on / ${PREFIX}${cmd} off`);
      if (!(await adminOrOwner(ctx))) return reply('Cuma admin grup yang bisa ngatur ini.');
      store.setGroup(chatJid, { [key]: mode });
      return reply(`${label} sekarang: *${mode ? 'ON ✅' : 'OFF 🚫'}*`);
    }

    case 'anticall': {
      const g = store.getGroup('global');
      const mode = toggleArg(args);
      if (mode === null) return reply(`📵 Anticall (global, semua chat) sekarang: *${g.anticall ? 'ON ✅' : 'OFF 🚫'}*\nGanti pakai ${PREFIX}anticall on / ${PREFIX}anticall off`);
      if (!ctx.isOwner(senderJid) && !(isGroup && await adminOrOwner(ctx))) return reply('Cuma owner atau admin grup yang bisa ngatur anticall.');
      store.setGroup('global', { anticall: mode });
      return reply(`📵 Anticall sekarang: *${mode ? 'ON ✅' : 'OFF 🚫'}* — panggilan masuk ke nomor bot bakal ditolak (nomor owner nggak pernah ditolak).`);
    }

    default:
      return false;
  }
}

module.exports = { handle, onMessage, onDeleted, onViewOnce, unwrapViewOnce, onCall, noteJoin };
