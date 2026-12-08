'use strict';
// ============================================================
//  KazeBot v2 — WhatsApp bot (Baileys 7)
//  Rebuilt from scratch on 2026-12-03 on the latest library
//  versions after the old mixed-generation build broke against
//  the newest WhatsApp protocol (stickers rejected by clients).
//  Features: stickers (static / animated / with sound), TTS,
//  sticker->image, minigames + points, RP system, downloaders,
//  group tools + protection, antilink.
// ============================================================
const fs = require('fs');
const path = require('path');
const pino = require('pino');
const qrcode = require('qrcode-terminal');
const {
  default: makeWASocket,
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
  jidNormalizedUser,
  fetchLatestBaileysVersion,
  fetchLatestWaWebVersion,
  Browsers,
} = require('@whiskeysockets/baileys');

const config = require('./config');
const store = require('./lib/store');
const media = require('./lib/sticker');
const games = require('./lib/games');
const extra = require('./lib/extra');
const groupx = require('./lib/groupx');
const kit = require('./lib/socket-kit');

const PREFIX = config.prefix;
const logger = pino({ level: 'silent' });

// ── Socket plumbing ────────────────────────────────────────────────────────
// Singletons that must survive socket restarts: message store (getMessage),
// retry counter cache, group metadata cache.
const msgStore = kit.createMessageStore(500);
const msgRetryCounterCache = kit.createRetryCache();
const groupMetaCache = kit.createGroupMetadataCache();
const BOT_STARTED_AT = Date.now();
let restartCurrent = null; // set by start(); used by the owner .restart command
// Reconnect counters live OUTSIDE start(): if they were re-initialised on
// every start() call, each retry would be "attempt 1/10" with a 1-2s delay
// and a persistent failure (WhatsApp answering 405) would loop forever at
// full CPU. Hoisted, the backoff schedule and the 10-attempt give-up
// actually engage; 'open' resets them.
let reconnectAttempts = 0;
let replacedStreak = 0;

// Per-chat send queue: serialises sends to the same JID with a small gap,
// so bursts (welcome waves, bulk notices) do not look like spam blasts.
const sendChains = new Map();
function sendQueued(sock, jid, content, options) {
  const prev = sendChains.get(jid) || Promise.resolve();
  const next = prev
    .then(() => new Promise((r) => setTimeout(r, 1200)))
    .then(() => sock.sendMessage(jid, content, options))
    .catch(() => {});
  sendChains.set(jid, next);
  return next;
}

// ---------------- helpers ----------------
function textOf(msg) {
  const m = msg.message || {};
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function quotedOf(msg) {
  const ctx =
    msg.message?.extendedTextMessage?.contextInfo ||
    msg.message?.imageMessage?.contextInfo ||
    msg.message?.videoMessage?.contextInfo ||
    msg.message?.stickerMessage?.contextInfo;
  return ctx?.quotedMessage ? { message: ctx.quotedMessage, stanzaId: ctx.stanzaId, participant: ctx.participant } : null;
}

function mediaTypeOf(message) {
  if (!message) return null;
  if (message.imageMessage) return 'image';
  if (message.videoMessage) return 'video';
  if (message.stickerMessage) return 'sticker';
  if (message.audioMessage) return 'audio';
  return null;
}

const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const isOwner = (jid) => config.ownerNumber && num(jid) === num(config.ownerNumber);

async function download(msgLike, rawMsg) {
  return downloadMediaMessage(msgLike, 'buffer', {}, { logger, reuploadRequest: () => Promise.resolve() })
    .catch(() => downloadMediaMessage(rawMsg, 'buffer', {}, { logger }));
}

// ---------------- menu ----------------
function menuText(pushName) {
  const p = PREFIX;
  return [
    `╭──「 🌙 *${config.botName.toUpperCase()}* 」`,
    `│ Halo, *${pushName || 'kamu'}*`,
    `│ 80+ perintah • awalan \`${p}\``,
    `╰┬──────────────`,
    `╭┴─ 🎨 *STICKER & MEDIA*`,
    `│ \`${p}sticker\` — gambar/video jadi stiker`,
    `│ \`${p}stickersuara\` — stiker animasi + suaranya`,
    `│ \`${p}toimg\` \`${p}tovideo\` — stiker jadi gambar/video`,
    `│ \`${p}toaudio\` — video jadi audio`,
    `│ \`${p}ttp\` \`${p}attp\` — teks jadi stiker`,
    `│ \`${p}smeme\` — stiker meme dari gambar`,
    `╰──────────────`,
    `╭─ ⬇️ *DOWNLOADER*`,
    `│ \`${p}viddl <link>\` — video dari link apa aja, bot yang nebak situsnya`,
    `│ \`${p}play <judul>\` — cari & kirim lagu`,
    `│ \`${p}ytmp3\` \`${p}ytmp4\` — download YouTube`,
    `│ \`${p}tiktok\` \`${p}tiktokmp3\` — TikTok no watermark`,
    `│ \`${p}twitter\` — video/foto dari X/Twitter`,
    `│ \`${p}ig\` — video dari Instagram`,
    `╰──────────────`,
    `╭─ 🔊 *SUARA & EFEK*`,
    `│ \`${p}tts <teks>\` — teks jadi voice note`,
    `│ Balas audio/VN pakai:`,
    `│ \`${p}bass\` \`${p}deep\` \`${p}slow\` \`${p}fast\``,
    `│ \`${p}reverse\` \`${p}echo\` \`${p}robot\` \`${p}nightcore\``,
    `╰──────────────`,
    `╭─ 🎮 *MINIGAME + POIN*`,
    `│ \`${p}tebak\` \`${p}kuis\` \`${p}tebakkata\` \`${p}asahotak\``,
    `│ \`${p}suit\` \`${p}slot\` \`${p}dadu\` \`${p}koin\` \`${p}8ball\``,
    `│ \`${p}ttt\` + \`${p}main\` — tic-tac-toe vs teman`,
    `│ \`${p}truth\` \`${p}dare\` \`${p}poin\` \`${p}top\``,
    `╰──────────────`,
    `╭─ 🎉 *FUN*`,
    `│ \`${p}jodoh\` \`${p}artinama\` \`${p}zodiak\` \`${p}weton\``,
    `│ \`${p}pantun\` \`${p}quotes\` \`${p}fakta\` \`${p}motivasi\``,
    `╰──────────────`,
    `╭─ 📰 *INFO & ALAT*`,
    `│ \`${p}cuaca\` \`${p}gempa\` \`${p}sholat\``,
    `│ \`${p}wiki\` \`${p}translate\` \`${p}qr\` \`${p}calc\` \`${p}waktu\``,
    `╰──────────────`,
    `╭─ 👥 *GRUP* (admin)`,
    `│ \`${p}antilink\` \`${p}welcome\` \`${p}tagall\` \`${p}hidetag\``,
    `│ \`${p}kick\` \`${p}promote\` \`${p}demote\` \`${p}delete\``,
    `│ \`${p}grupinfo\` \`${p}linkgrup\` \`${p}revoke\` \`${p}listadmin\``,
    `│ \`${p}buka\` \`${p}tutup\` \`${p}setnama\` \`${p}setdesc\``,
    `│ \`${p}poll\` — polling bawaan WA • \`${p}afk\` — status AFK`,
    `│ \`${p}warn\` \`${p}setwelcome\` \`${p}antispam\``,
    `│ \`${p}antidelete\` \`${p}rvo\` \`${p}anticall\``,
    `╰──────────────`,
    `\`${p}ping\` — cek bot hidup • \`${p}owner\` — kontak owner`,
    `🎭 Menu permainan & roleplay: \`${p}menurp\``,
  ].join('\n');
}

// ---------------- main ----------------
async function start() {
  const { state, saveCreds } = await useMultiFileAuthState(path.join(__dirname, 'auth'));
  // Use the latest WhatsApp Web version — an outdated protocol version is a
  // common cause of 405 rejections at the Noise layer, before any QR is
  // issued (incident 2026-12-01: the Baileys repo version JSON lagged the
  // live WhatsApp Web version by ~128M builds, so every connect died
  // instantly). Resolution order: the live version WhatsApp itself serves
  // → the wppconnect version tracker → the Baileys repo version.
  let version;
  try {
    const live = await fetchLatestWaWebVersion({});
    if (live?.version) version = live.version;
  } catch {}
  if (!version) {
    try {
      const res = await fetch('https://raw.githubusercontent.com/wppconnect-team/wa-version/main/versions.json', { signal: AbortSignal.timeout(15000) });
      const data = await res.json();
      const raw = String(data.currentVersion || '').replace(/-.*$/, '');
      const parts = raw.split('.').map((n) => parseInt(n, 10));
      if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) version = parts;
    } catch {}
  }
  if (!version) {
    try { ({ version } = await fetchLatestBaileysVersion()); } catch {}
  }
  console.log('WhatsApp protocol version:', version ? version.join('.') : '(bawaan baileys)');
  const sock = makeWASocket({
    auth: state,
    logger,
    ...(version ? { version } : {}),
    // Realistic Chrome fingerprint (a bot-named browser string is an easy
    // fingerprint to flag).
    browser: Browsers.appropriate('Chrome'),
    printQRInTerminal: false,
    // Reliability: WhatsApp asks the app for the original message on
    // retries and for poll-vote decryption; the counter cache stops
    // infinite retry loops.
    getMessage: async (key) => msgStore.get(key),
    msgRetryCounterCache,
    maxMsgRetryCount: 5,
    // Performance: cached group metadata instead of a live fetch per send.
    cachedGroupMetadata: async (jid) => groupMetaCache.get(jid),
    // Presence/history: stay "offline" so the owner's phone keeps its
    // notifications, and skip the heavy full-history sync.
    markOnlineOnConnect: false,
    syncFullHistory: false,
    // Never process status broadcasts or newsletters.
    shouldIgnoreJid: (jid) => !!jid && (jid === 'status@broadcast' || jid.endsWith('@broadcast') || jid.endsWith('@newsletter')),
    connectTimeoutMs: 60_000,
    defaultQueryTimeoutMs: 60_000,
    keepAliveIntervalMs: 25_000,
    retryRequestDelayMs: 250,
  });

  let pairingRequested = false;
  // Reconnect policy: exponential backoff + jitter with a cap; permanent
  // codes (logged out / forbidden / payment / unacceptable) are NOT
  // retried — forcing them escalates bans. 440 (connection replaced by
  // another session) stops after 3 in a row. A manual .restart bypasses
  // the policy via the `restarting` flag.
  let restarting = false;
  restartCurrent = () => {
    restarting = true;
    try { sock.end(undefined); } catch {}
    setTimeout(() => { restarting = false; start().catch((e) => console.error('restart gagal:', e)); }, 1000);
  };
  const scheduleReconnect = () => {
    reconnectAttempts += 1;
    if (reconnectAttempts > 10) {
      console.error('Reconnect menyerah setelah 10 percobaan. Restart server dari panel untuk mencoba lagi.');
      return;
    }
    const delay = kit.reconnectDelayMs(reconnectAttempts);
    console.log(`Menyambung ulang dalam ${Math.round(delay / 1000)} detik (percobaan ${reconnectAttempts}/10)…`);
    setTimeout(() => start().catch((e) => console.error('reconnect gagal:', e)), delay);
  };
  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update;
    if (qr && (config.pairingMode === 'qr' || !config.pairingNumber)) {
      console.log('\nScan QR ini pakai WhatsApp nomor bot (Perangkat tertaut):\n');
      qrcode.generate(qr, { small: true });
    }
    if (config.pairingMode !== 'qr' && config.pairingNumber && !sock.authState.creds.registered && !pairingRequested) {
      pairingRequested = true;
      try {
        await new Promise((r) => setTimeout(r, 3000));
        const code = await sock.requestPairingCode(config.pairingNumber.replace(/\D/g, ''));
        console.log(`\n🔑 Kode pairing untuk ${config.pairingNumber}: ${code}`);
        console.log('WhatsApp nomor bot > Perangkat tertaut > Tautkan dengan nomor telepon > masukkan kode itu.\n');
      } catch (e) {
        console.error('Pairing code gagal:', e.message);
      }
    }
    if (connection === 'open') {
      reconnectAttempts = 0;
      replacedStreak = 0;
      console.log(`✅ ${config.botName} online sebagai ${num(sock.user.id)}`);
    }
    if (connection === 'close') {
      if (restarting) return; // manual .restart in progress — it restarts itself
      const code = lastDisconnect?.error?.output?.statusCode;
      const loggedOut = code === DisconnectReason.loggedOut;
      const wasRegistered = !!sock.authState.creds.registered;
      console.log('Koneksi putus:', code, loggedOut ? '(logout)' : '');
      if (loggedOut && !wasRegistered) {
        // Pairing session was terminated before it ever registered (e.g.
        // 401 during pairing). Wipe the dead session and retry fresh
        // instead of letting the process exit and the server go Offline.
        console.log('Sesi pairing mati sebelum terdaftar — membuang sesi dan mencoba ulang dalam 5 detik…');
        try { fs.rmSync(path.join(__dirname, 'auth'), { recursive: true, force: true }); } catch {}
        setTimeout(() => start().catch((e) => console.error('restart gagal:', e)), 5000);
        return;
      }
      if (loggedOut || code === DisconnectReason.forbidden || code === 402 || code === 406) {
        // Permanent: reconnecting cannot fix these and can escalate a ban.
        console.error(`Koneksi ditutup permanen (kode ${code}). Tidak menyambung ulang — periksa sesi/nomor bot.`);
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        replacedStreak += 1;
        if (replacedStreak >= 3) {
          console.error('Koneksi terus ditimpa sesi lain (440 ×3). Berhenti menyambung ulang.');
          return;
        }
      }
      scheduleReconnect();
    }
  });
  sock.ev.on('creds.update', saveCreds);

  // Keep the group metadata cache fresh.
  sock.ev.on('groups.update', async (updates) => {
    for (const u of updates) {
      if (!u.id) continue;
      const fresh = await sock.groupMetadata(u.id).catch(() => null);
      if (fresh) groupMetaCache.set(u.id, fresh);
    }
  });

  // Welcome messages
  sock.ev.on('group-participants.update', async (ev) => {
    try {
      const fresh = await sock.groupMetadata(ev.id).catch(() => null);
      if (fresh) groupMetaCache.set(ev.id, fresh);
      for (const participant of ev.participants) {
        if (ev.action === 'add') groupx.noteJoin(ev.id, participant);
      }
      const settings = store.getGroup(ev.id);
      if (!settings.welcome) return;
      for (const participant of ev.participants) {
        if (ev.action === 'add') {
          const text = settings.welcomeText
            ? settings.welcomeText.replaceAll('{nama}', `@${num(participant)}`).replaceAll('{grup}', fresh?.subject || 'grup ini')
            : `Selamat datang, @${num(participant)}! 🌙 Kenalin, aku ${config.botName}. Ketik ${PREFIX}menu buat lihat aku bisa apa aja.`;
          await sendQueued(sock, ev.id, { text, mentions: [participant] });
        }
      }
    } catch {}
  });

  // Antidelete via the messages.delete event (the REVOKE protocol path in
  // messages.upsert below covers the same deletions; groupx dedupes).
  sock.ev.on('messages.delete', (item) => {
    for (const key of item?.keys || []) groupx.onDeleted(sock, key, msgStore).catch(() => {});
  });

  // Anti-call.
  sock.ev.on('call', (events) => { groupx.onCall(sock, events).catch(() => {}); });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    // Feed the message store for every message (incl. our own and history
    // appends) so getMessage can answer retries / poll decryption later.
    for (const m of messages) msgStore.put(m);
    if (type !== 'notify') return;
    for (const msg of messages) {
      // Hooks: antidelete (revoke notices) + anti-view-once.
      const pm = msg.message?.protocolMessage;
      if (pm && (pm.type === 0 || pm.type === 'REVOKE') && pm.key) {
        groupx.onDeleted(sock, pm.key, msgStore).catch(() => {});
      }
      if (groupx.unwrapViewOnce(msg.message)) {
        groupx.onViewOnce(sock, msg).catch(() => {});
      }
      try {
        await handle(sock, msg);
      } catch (e) {
        console.error('handle error:', e);
      }
    }
  });
}

async function groupAdmins(sock, chatJid, senderJid, senderPn) {
  try {
    let meta = groupMetaCache.get(chatJid);
    if (!meta) {
      meta = await sock.groupMetadata(chatJid);
      groupMetaCache.set(chatJid, meta);
    }
    // LID addressing: a participant's id may be a @lid JID while their
    // phoneNumber / lid fields carry the other form — collect every form
    // so admin checks keep working under both addressing modes.
    const admins = meta.participants.filter((p) => p.admin)
      .flatMap((p) => [p.id, p.phoneNumber, p.lid].filter(Boolean).map((j) => jidNormalizedUser(j)));
    const me = [senderJid, senderPn].filter(Boolean).map((j) => jidNormalizedUser(j));
    return { meta, admins, isAdmin: me.some((j) => admins.includes(j)) };
  } catch {
    return { meta: null, admins: [], isAdmin: false };
  }
}

async function handle(sock, msg) {
  if (!msg.message) return;
  const chatJid = msg.key.remoteJid;
  const isGroup = chatJid.endsWith('@g.us');
  const senderJid = jidNormalizedUser(msg.key.participant || chatJid);
  // Baileys 7 addressing: the primary JID may be a LID; the alternate
  // (phone-number) form rides in participantAlt / remoteJidAlt. Older
  // spellings (senderPn / participantPn) are accepted defensively.
  const senderAltRaw = msg.key.participantAlt || msg.key.remoteJidAlt || msg.key.participantPn || msg.key.senderPn || null;
  const senderPn = senderAltRaw ? jidNormalizedUser(senderAltRaw) : null;
  const senderIsOwner = isOwner(senderJid) || (senderPn ? isOwner(senderPn) : false);
  if (msg.key.fromMe) return;
  const body = textOf(msg);
  const pushName = msg.pushName || num(senderJid);
  const reply = (text, extra = {}) => sock.sendMessage(chatJid, { text, ...extra }, { quoted: msg });

  // ---- per-message hooks: AFK notices + antispam ----
  if (await groupx.onMessage({
    sock, msg, chatJid, senderJid, senderPn, isGroup, body, pushName, reply,
    groupAdmins, isOwner: (jid) => isOwner(jid) || senderIsOwner,
  })) return;

  // ---- antilink (runs before commands) ----
  if (isGroup && body && /chat\.whatsapp\.com\/[A-Za-z0-9]{10,}/i.test(body)) {
    const settings = store.getGroup(chatJid);
    if (settings.antilink) {
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, senderPn);
      if (!isAdmin && !senderIsOwner) {
        await sock.sendMessage(chatJid, { delete: msg.key }).catch(() => {});
        await reply(`🚫 Link grup lain nggak boleh di sini ya, @${num(senderJid)}. Pesannya aku hapus.`, { mentions: [senderJid] });
        return;
      }
    }
  }

  // ---- game answers that are plain numbers (no prefix) ----
  if (/^\d+$/.test(body)) {
    const n = parseInt(body, 10);
    const kuisHit = games.answerKuis(chatJid, n);
    if (kuisHit) {
      if (kuisHit.win) {
        const total = store.addPoints(senderJid, pushName, config.points.kuisWin);
        return reply(`🎉 Benar, @${num(senderJid)}! +${config.points.kuisWin} poin (total: ${total}).`, { mentions: [senderJid] });
      }
      if (kuisHit.expired) return reply(`⏰ Waktu habis! Jawabannya tadi ${kuisHit.answer}.`);
      return; // wrong quiz answer — stay quiet so chat isn't spammed
    }
    const tebakHit = games.guessTebak(chatJid, n);
    if (tebakHit) {
      if (tebakHit.win) {
        const total = store.addPoints(senderJid, pushName, config.points.tebakAngkaWin);
        return reply(`🎯 Ketebak dalam ${tebakHit.tries} kali tebakan! @${num(senderJid)} +${config.points.tebakAngkaWin} poin (total: ${total}).`, { mentions: [senderJid] });
      }
      return reply(tebakHit.hint === 'up' ? '⬆️ Lebih besar dari itu…' : '⬇️ Lebih kecil dari itu…');
    }
  }

  // ---- word-game answers (tebak kata / asah otak) ----
  if (body && !body.startsWith(PREFIX)) {
    const handledPlain = await extra.handlePlain({ chatJid, senderJid, pushName, body, reply }).catch(() => false);
    if (handledPlain) return;
  }

  if (!body.startsWith(PREFIX)) return;
  const args = body.slice(PREFIX.length).trim().split(/\s+/);
  const cmd = (args.shift() || '').toLowerCase();
  const argText = args.join(' ');
  const quoted = quotedOf(msg);
  const quotedType = quoted ? mediaTypeOf(quoted.message) : null;
  const ownType = mediaTypeOf(msg.message);

  async function getMediaBuffer(want) {
    // Returns { buffer, type } from quoted message first, then the message itself.
    if (quoted && quotedType) {
      const fake = { key: { remoteJid: chatJid, id: quoted.stanzaId, participant: quoted.participant }, message: quoted.message };
      const buffer = await download(fake, msg);
      return { buffer, type: quotedType };
    }
    if (ownType) {
      const buffer = await download(msg, msg);
      return { buffer, type: ownType };
    }
    return null;
  }

  // ---- per-group main-menu toggle: .utama on/off (admin) + gate ----
  const RP_CMDS = new Set(['menurp', 'rpmenu', 'profil', 'profile', 'me', 'daily', 'klaim', 'profesi', 'jobs', 'ambilkerja', 'kerja', 'work', 'shop', 'toko', 'buy', 'beli', 'tas', 'inv', 'inventory', 'gelar', 'title', 'gacha', 'petualang', 'jelajah', 'adventure', 'nikah', 'marry', 'terima', 'tolak', 'cerai', 'divorce', 'transfer', 'tf', 'rp', 'poin', 'top']);
  const MOD_CMDS = new Set(['antilink', 'welcome', 'tagall', 'hidetag', 'kick', 'promote', 'demote', 'grupinfo', 'linkgrup', 'revoke', 'buka', 'tutup', 'setnama', 'setdesc', 'delete', 'listadmin', 'warn', 'warnings', 'unwarn', 'warnlimit', 'setwelcome', 'antispam', 'antidelete', 'rvo', 'antivo', 'anticall']);
  if (cmd === 'utama') {
    if (!isGroup) return reply('Pengaturan menu utama per grup cuma berlaku di dalam grup.');
    const cur = store.getGroup(chatJid).main !== false;
    const mode = (args[0] || '').toLowerCase();
    if (!mode) return reply(`📋 Menu utama di grup ini sekarang: *${cur ? 'NYALA ✅' : 'MATI 🚫'}*\nAdmin bisa ganti pakai ${PREFIX}utama on / ${PREFIX}utama off`);
    const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, senderPn);
    if (!isAdmin && !senderIsOwner) return reply('Cuma admin grup yang bisa ngatur menu utama.');
    if (mode === 'off' || mode === 'mati') { store.setGroup(chatJid, { main: false }); return reply('🚫 Menu utama *dimatikan* di grup ini. Yang jalan cuma menu RP (' + PREFIX + 'menurp) dan perintah admin.'); }
    if (mode === 'on' || mode === 'nyala') { store.setGroup(chatJid, { main: true }); return reply('✅ Menu utama *dinyalakan* di grup ini.'); }
    return reply(`Pakainya: ${PREFIX}utama on / ${PREFIX}utama off`);
  }
  if (isGroup && store.getGroup(chatJid).main === false && !RP_CMDS.has(cmd) && !MOD_CMDS.has(cmd)) {
    return reply('📋 Menu utama lagi *dimatikan* admin di grup ini (grup RP). Pakai ' + PREFIX + 'menurp ya — admin bisa nyalain lagi pakai ' + PREFIX + 'utama on.');
  }

  switch (cmd) {
    case 'menu': case 'help': case 'start':
      return reply(menuText(pushName));

    case 'ping':
      return reply('🏓 Pong! Bot hidup dan siap.');

    // ---------------- STICKER ----------------
    case 'sticker': case 's': case 'stiker': {
      const m = await getMediaBuffer();
      if (!m) return reply('Balas (reply) gambar atau video pakai perintah ini ya. 📸');
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const sticker = m.type === 'video' || m.type === 'sticker'
          ? await media.videoToSticker(m.buffer)
          : await media.imageToSticker(m.buffer);
        await sock.sendMessage(chatJid, { sticker }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal bikin stiker: ${e.message}`);
      }
      return;
    }

    case 'stickersuara': case 'ssuara': {
      // Animated sticker + its sound as a voice note.
      const m = await getMediaBuffer();
      if (!m || m.type !== 'video') return reply('Balas *video* pakai perintah ini — aku kirim stiker animasinya + suaranya. 🎬');
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const [sticker, audioMp3] = await Promise.all([media.videoToSticker(m.buffer), media.videoToAudio(m.buffer)]);
        await sock.sendMessage(chatJid, { sticker }, { quoted: msg });
        const audio = await media.toOpus(audioMp3);
        await sock.sendMessage(chatJid, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return;
    }

    case 'toaudio': case 'mp3': {
      const m = await getMediaBuffer();
      if (!m || m.type !== 'video') return reply('Balas *video* pakai perintah ini buat ambil audionya. 🎵');
      try {
        const audio = await media.videoToAudio(m.buffer);
        await sock.sendMessage(chatJid, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      } catch (e) {
        return reply(`Gagal ambil audio: ${e.message}`);
      }
      return;
    }

    case 'toimg': case 'gambar': {
      const m = await getMediaBuffer();
      if (!m || m.type !== 'sticker') return reply('Balas *stiker* pakai perintah ini buat jadiin gambar. 🖼️');
      const png = await media.stickerToImage(m.buffer);
      return sock.sendMessage(chatJid, { image: png, caption: 'Nih gambarnya. 🖼️' }, { quoted: msg });
    }

    // ---------------- TTS ----------------
    case 'tts': case 'suara': {
      if (!argText) return reply(`Contoh: ${PREFIX}tts halo semuanya! (atau ${PREFIX}tts en hello!)`);
      let lang = 'id';
      let text = argText;
      const firstWord = argText.split(' ')[0];
      if (/^[a-z]{2}$/i.test(firstWord) && argText.includes(' ')) {
        lang = firstWord.toLowerCase();
        text = argText.slice(firstWord.length).trim();
      }
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const mp3 = await media.tts(text, lang);
        const audio = await media.toOpus(mp3);
        await sock.sendMessage(chatJid, { audio, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`TTS-nya gagal: ${e.message}`);
      }
      return;
    }

    // ---------------- GAMES ----------------
    case 'tebak': {
      const r = games.startTebak(chatJid, senderJid);
      if (r.busy) return reply('Masih ada permainan tebak angka yang jalan di chat ini. Selesaikan dulu ya!');
      return reply('🎲 Aku udah milih angka 1–100. Tebak dengan kirim angkanya aja (tanpa titik/perintah).');
    }

    case 'kuis': {
      const r = games.startKuis(chatJid);
      if (r.busy) return reply(`Kuisnya masih jalan: berapa ${r.question}?`);
      return reply(`🧮 Kuis kilat (60 detik, +${config.points.kuisWin} poin): berapa *${r.question}*?`);
    }

    case 'suit': {
      const choice = (args[0] || '').toLowerCase();
      if (!games.SUIT[choice]) return reply(`Pilih salah satu: ${PREFIX}suit batu / gunting / kertas`);
      const r = games.playSuit(choice);
      let text = `Kamu: ${games.SUIT[choice]} vs Bot: ${games.SUIT[r.bot]}\n`;
      if (r.result === 'win') {
        const total = store.addPoints(senderJid, pushName, config.points.suitWin);
        text += `🎉 Kamu menang! +${config.points.suitWin} poin (total: ${total}).`;
      } else if (r.result === 'draw') text += '🤝 Seri!';
      else text += '😢 Kamu kalah. Coba lagi!';
      return reply(text);
    }

    case 'slot': {
      const r = games.playSlot();
      let text = `🎰 [ ${r.roll.join(' | ')} ]\n`;
      if (r.kind === 'jackpot') {
        const total = store.addPoints(senderJid, pushName, config.points.slotJackpot);
        text += `💎 JACKPOT! +${config.points.slotJackpot} poin (total: ${total})!`;
      } else if (r.kind === 'pair') {
        const total = store.addPoints(senderJid, pushName, 5);
        text += `✨ Lumayan, sepasang! +5 poin (total: ${total}).`;
      } else text += 'Belum beruntung. Putar lagi!';
      return reply(text);
    }

    case 'dadu':
      return reply(`🎲 Dadumu: *${games.rand(1, 6)}*`);

    case 'koin':
      return reply(`🪙 ${Math.random() < 0.5 ? '*Angka* (heads)' : '*Gambar* (tails)'}`);

    case '8ball': {
      if (!argText) return reply('Tanya dulu dong. Contoh: .8ball besok aku beruntung nggak?');
      return reply(`🔮 ${games.pick(games.EIGHTBALL)}`);
    }

    case 'truth':
      return reply(`🤫 *TRUTH*\n${games.pick(games.TRUTH)}`);

    case 'dare':
      return reply(`😈 *DARE*\n${games.pick(games.DARE)}`);

    case 'ttt': {
      if (!isGroup) return reply('Tic-tac-toe enaknya di grup. Ajak temanmu di grup ya!');
      const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
      const opponent = mentioned.find((j) => jidNormalizedUser(j) !== senderJid);
      if (!opponent) return reply(`Tag lawanmu: ${PREFIX}ttt @teman`);
      const r = games.startTTT(chatJid, senderJid, jidNormalizedUser(opponent));
      if (r.busy) return reply('Masih ada permainan tic-tac-toe yang jalan di grup ini.');
      return reply(
        `🎮 Tic-Tac-Toe!\n❌ @${num(senderJid)} vs ⭕ @${num(opponent)}\n\n${games.renderTTT(Array(9).fill(null))}\n\nGiliran ❌ — ketik ${PREFIX}main <1-9>. Berhenti: ${PREFIX}tttstop`,
        { mentions: [senderJid, opponent] }
      );
    }

    case 'main': {
      const pos = parseInt(args[0], 10);
      if (!pos) return reply(`Contoh: ${PREFIX}main 5`);
      const r = games.moveTTT(chatJid, senderJid, pos);
      if (!r) return reply('Nggak ada permainan tic-tac-toe yang jalan.');
      if (r.error === 'not-your-turn') return reply('Bukan giliranmu. Sabar ya. 😌');
      if (r.error === 'invalid') return reply('Kotak itu udah keisi / nomornya salah (1–9).');
      const board = games.renderTTT(r.board);
      if (r.win) {
        const total = store.addPoints(senderJid, pushName, config.points.tictactoeWin);
        return reply(`${board}\n\n🏆 @${num(senderJid)} menang! +${config.points.tictactoeWin} poin (total: ${total}).`, { mentions: [senderJid] });
      }
      if (r.draw) return reply(`${board}\n\n🤝 Seri! Nggak ada yang menang.`);
      return reply(`${board}\n\nGiliran @${num(r.next)} — ${PREFIX}main <1-9>`, { mentions: [r.next] });
    }

    case 'tttstop':
      games.stopTTT(chatJid);
      return reply('Permainan tic-tac-toe dihentikan.');

    case 'poin': case 'points':
      return reply(`💰 Poinmu: *${store.getPoints(senderJid)}*`);

    case 'top': case 'leaderboard': {
      const top = store.topPoints(10);
      if (!top.length) return reply('Belum ada yang punya poin. Main dulu sana! 🎮');
      const lines = top.map((u, i) => `${i + 1}. ${u.name || num(u.jid)} — *${u.points}*`);
      return reply(`🏆 *Papan Peringkat*\n\n${lines.join('\n')}`);
    }

    // ---------------- GROUP ADMIN ----------------
    case 'antilink': case 'welcome': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, senderPn);
      if (!isAdmin && !senderIsOwner) return reply('Cuma admin grup yang bisa ngatur ini.');
      const on = (args[0] || '').toLowerCase() === 'on';
      store.setGroup(chatJid, { [cmd]: on });
      return reply(`${cmd === 'antilink' ? '🚫 Antilink' : '👋 Welcome'} sekarang: *${on ? 'ON' : 'OFF'}*`);
    }

    case 'tagall': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { meta } = await groupAdmins(sock, chatJid, senderJid, senderPn);
      const members = meta.participants.map((p) => p.id);
      const note = argText || 'Panggilan buat semua!';
      return sock.sendMessage(chatJid, {
        text: `📣 ${note}\n\n${members.map((m) => `@${num(m)}`).join(' ')}`,
        mentions: members,
      }, { quoted: msg });
    }

    case 'kick': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, senderPn);
      const botJid = jidNormalizedUser(sock.user.id);
      const meta = groupMetaCache.get(chatJid) || await sock.groupMetadata(chatJid).catch(() => null);
      if (meta) groupMetaCache.set(chatJid, meta);
      const botIsAdmin = meta?.participants.some((p) => jidNormalizedUser(p.id) === botJid && p.admin);
      if (!botIsAdmin) return reply('Aku harus jadi admin grup dulu biar bisa ngeluarin orang.');
      if (!isAdmin && !senderIsOwner) return reply('Cuma admin grup yang bisa pakai ini.');
      const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
      if (!mentioned.length) return reply(`Tag orangnya: ${PREFIX}kick @orang`);
      await sock.groupParticipantsUpdate(chatJid, mentioned, 'remove');
      return reply('👋 Udah aku keluarkan.');
    }

    default: {
      const handled = await extra.handle({
        sock, msg, chatJid, senderJid, senderPn, isGroup, cmd, args, argText, reply,
        getMediaBuffer, groupAdmins, isOwner: (jid) => isOwner(jid) || senderIsOwner, PREFIX, pushName, quoted,
        startedAt: BOT_STARTED_AT, restartBot: () => { if (restartCurrent) restartCurrent(); },
      }).catch((e) => { console.error('extra error:', e); return false; });
      if (handled) return;
      return reply(`Perintah "${PREFIX}${cmd}" nggak aku kenal. Ketik ${PREFIX}menu ya.`);
    }
  }
}

// ── PO Token provider (bgutil) ─────────────────────────────────────────────
// YouTube returns an empty format list to server IPs unless yt-dlp presents
// a proof-of-origin token. A small local provider server mints those tokens;
// lib/download.js points yt-dlp at it via the bgutil plugin. Spawned here as
// a child process and kept alive with a slow restart backoff. The provider
// itself lives in pot/ and is carried over unchanged.
const { spawn } = require('child_process');
let potRestarts = [];
function startPotProvider() {
  const mainJs = path.join(__dirname, 'pot', 'server', 'build', 'main.js');
  if (!fs.existsSync(mainJs)) { console.log('[pot] provider tidak ditemukan, lewati.'); return; }
  const child = spawn(process.execPath, [mainJs], {
    cwd: path.join(__dirname, 'pot', 'server'),
    env: { ...process.env, PORT: '4416' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => process.stdout.write(`[pot] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[pot] ${d}`));
  child.on('exit', (code) => {
    console.error(`[pot] provider berhenti (code ${code}).`);
    const now = Date.now();
    potRestarts = potRestarts.filter((t) => now - t < 3_600_000);
    if (potRestarts.length >= 6) { console.error('[pot] terlalu sering mati — berhenti mencoba. YouTube mungkin gagal tanpa token.'); return; }
    potRestarts.push(now);
    setTimeout(startPotProvider, 5000);
  });
}
startPotProvider();

start().catch((e) => {
  console.error('Fatal:', e);
  process.exit(1);
});
