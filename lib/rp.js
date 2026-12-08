'use strict';
// Roleplay system: profiles, jobs, daily claims, shop, titles, marriage,
// adventures and gacha — all revolving around the shared points balance.
// Points themselves live in store.js (addPoints/getPoints); RP state lives
// in store's rp.json (getRp/setRp).
const store = require('./store');

const num = (jid) => String(jid || '').split('@')[0];
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

function levelOf(xp) { return 1 + Math.floor(Math.sqrt((xp || 0) / 150)); }
function fmtDur(ms) {
  const s = Math.ceil(ms / 1000);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), d = s % 60;
  if (h > 0) return `${h} jam ${m} menit`;
  if (m > 0) return `${m} menit ${d} detik`;
  return `${d} detik`;
}

// ---------- catalogues ----------
const JOBS = {
  ojol:      { nama: 'Ojol',      emoji: '🛵', harga: 0,    gaji: [20, 50],   cd: 15 * 60_000, cerita: ['nganter penumpang ke stasiun', 'ngirim paket same-day', 'dapet orderan food pas hujan'] },
  petani:    { nama: 'Petani',    emoji: '🌾', harga: 0,    gaji: [25, 55],   cd: 15 * 60_000, cerita: ['panen cabai di ladang', 'jual sayur ke pasar pagi', 'nyiram kebun seharian'] },
  nelayan:   { nama: 'Nelayan',   emoji: '🎣', harga: 300,  gaji: [55, 130],  cd: 15 * 60_000, boostItem: 'pancing', cerita: ['nangkep kakap gede di laut lepas', 'jaringnya penuh udang', 'dapet cumi sekapal kecil'] },
  penambang: { nama: 'Penambang', emoji: '⛏️', harga: 300,  gaji: [60, 120],  cd: 15 * 60_000, boostItem: 'beliung', cerita: ['nemu urat emas di tambang', 'galian batu baranya laku keras', 'nemu kristal langka'] },
  streamer:  { nama: 'Streamer',  emoji: '🎮', harga: 1000, gaji: [120, 260], cd: 15 * 60_000, cerita: ['live-nya tembus 10 ribu penonton', 'dapet donasi dari sultan chat', 'klipnya viral semalaman'] },
  pengusaha: { nama: 'Pengusaha', emoji: '💼', harga: 3000, gaji: [260, 520], cd: 15 * 60_000, cerita: ['deal bisnisnya gol', 'cabang barunya rame terus', 'investasinya naik daun'] },
};

const TITLES = {
  warga:     { nama: 'Warga',     harga: 0 },
  juragan:   { nama: 'Juragan',   harga: 500 },
  sultan:    { nama: 'Sultan',    harga: 2000 },
  bangsawan: { nama: 'Bangsawan', harga: 5000 },
  legenda:   { nama: 'Legenda',   harga: 15000 },
};

const ITEMS = {
  pancing: { nama: 'Pancing Pro',    emoji: '🎣', harga: 250,  desc: 'Gaji Nelayan +30%, petualangan lebih hoki' },
  beliung: { nama: 'Beliung Emas',   emoji: '⛏️', harga: 400,  desc: 'Gaji Penambang +30%' },
  ramuan:  { nama: 'Ramuan Mujarab', emoji: '🧪', harga: 150,  desc: 'Sekali pakai: nyelametin kamu dari apes pas petualangan' },
  tiket:   { nama: 'Tiket Gacha',    emoji: '🎫', harga: 200,  desc: 'Tukar pakai .gacha buat hadiah acak' },
  cincin:  { nama: 'Cincin Nikah',   emoji: '💍', harga: 1500, desc: 'Buat ngelamar pakai .nikah @orang' },
};

const pendingProposals = new Map(); // targetJid -> { from, expires }

function mentionsOf(msg) {
  const out = [];
  const m = msg?.message || {};
  for (const k of Object.keys(m)) {
    const ci = m[k]?.contextInfo;
    if (ci?.mentionedJid) out.push(...ci.mentionedJid);
  }
  return [...new Set(out)];
}

function invCount(p, key) { return p.inv[key] || 0; }
function invAdd(p, key, n = 1) { p.inv[key] = (p.inv[key] || 0) + n; if (p.inv[key] <= 0) delete p.inv[key]; }
function invTake(p, key, n = 1) { if (invCount(p, key) < n) return false; invAdd(p, key, -n); return true; }

function gain(ctx, p, amount) {
  // Award points + RP xp together so levels track real earnings.
  const total = store.addPoints(ctx.senderJid, ctx.pushName, amount);
  if (amount > 0) { p.xp = (p.xp || 0) + amount; }
  return total;
}

function menuRpText(pushName, PREFIX) {
  const p = PREFIX;
  return [
    `╭──「 🎭 *MENU ROLEPLAY* 」`,
    `│ Halo, *${pushName || 'kamu'}*`,
    `│ Main, kerja, kumpulin poin, jadi legenda.`,
    `╰┬──────────────`,
    `╭┴─ 📇 *PROFIL & POIN*`,
    `│ \`${p}profil\` — kartu RP kamu`,
    `│ \`${p}poin\` \`${p}top\` — saldo & peringkat`,
    `│ \`${p}transfer @orang <jml>\` — kirim poin`,
    `│ \`${p}daily\` — klaim poin harian + streak`,
    `╰──────────────`,
    `╭─ 💼 *KERJA*`,
    `│ \`${p}kerja\` — kerja sesuai profesimu`,
    `│ \`${p}profesi\` — daftar profesi`,
    `│ \`${p}ambilkerja <nama>\` — ambil/beli profesi`,
    `╰──────────────`,
    `╭─ 🛒 *TOKO & GELAR*`,
    `│ \`${p}shop\` \`${p}buy <item>\` \`${p}tas\` — toko & inventaris`,
    `│ \`${p}gelar\` — beli & pakai gelar`,
    `│ \`${p}gacha\` — putar tiket gacha`,
    `╰──────────────`,
    `╭─ 💍 *SOSIAL & PETUALANG*`,
    `│ \`${p}nikah @orang\` — lamar pakai cincin`,
    `│ \`${p}terima\` \`${p}tolak\` \`${p}cerai\``,
    `│ \`${p}petualang\` — jelajah cari harta (10 mnt)`,
    `╰──────────────`,
    `Game berpoin lain ada di \`${p}menu\` bagian MINIGAME.`,
    `Admin grup bisa matiin/nyalain menu ini: \`${p}rp off\` / \`${p}rp on\``,
  ].join('\n');
}

async function handle(ctx) {
  const { sock, msg, chatJid, senderJid, cmd, args, argText, reply, PREFIX, pushName } = ctx;
  const p = store.getRp(senderJid);
  const now = Date.now();

  // ---- per-group RP toggle (admin): .rp on / .rp off / .rp ----
  if (cmd === 'rp') {
    if (!ctx.isGroup) { await reply('Pengaturan RP per grup cuma berlaku di dalam grup. Di chat pribadi RP selalu nyala.'); return true; }
    const cur = store.getGroup(chatJid).rp !== false;
    const mode = (args[0] || '').toLowerCase();
    if (!mode) { await reply(`🎭 Menu RP di grup ini sekarang: *${cur ? 'NYALA ✅' : 'MATI 🚫'}*\nAdmin bisa ganti pakai ${PREFIX}rp on / ${PREFIX}rp off`); return true; }
    const { isAdmin } = await ctx.groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
    if (!isAdmin && !ctx.isOwner(senderJid)) { await reply('Cuma admin grup yang bisa ngatur menu RP.'); return true; }
    if (mode === 'off' || mode === 'mati') { store.setGroup(chatJid, { rp: false }); await reply('🚫 Menu RP *dimatikan* di grup ini. Semua perintah RP nggak akan jalan di sini.'); return true; }
    if (mode === 'on' || mode === 'nyala') { store.setGroup(chatJid, { rp: true }); await reply('✅ Menu RP *dinyalakan* di grup ini. Gas main pakai ' + PREFIX + 'menurp'); return true; }
    await reply(`Pakainya: ${PREFIX}rp on / ${PREFIX}rp off`);
    return true;
  }

  // ---- gate: RP disabled in this group (RP commands only — never block
  // unrelated commands that merely pass through the same handler) ----
  const RP_CMDS = new Set(['menurp', 'rpmenu', 'profil', 'profile', 'me', 'daily', 'klaim', 'profesi', 'jobs', 'ambilkerja', 'kerja', 'work', 'shop', 'toko', 'buy', 'beli', 'tas', 'inv', 'inventory', 'gelar', 'title', 'gacha', 'petualang', 'jelajah', 'adventure', 'nikah', 'marry', 'terima', 'tolak', 'cerai', 'divorce', 'transfer', 'tf']);
  if (ctx.isGroup && RP_CMDS.has(cmd) && store.getGroup(chatJid).rp === false) {
    await reply('🎭 Menu RP lagi *dimatikan* admin di grup ini. Minta admin nyalain pakai ' + PREFIX + 'rp on ya.');
    return true;
  }

  switch (cmd) {
    case 'menurp': case 'rpmenu':
      await reply(menuRpText(pushName, PREFIX));
      return true;

    case 'profil': case 'profile': case 'me': {
      const bal = store.getPoints(senderJid);
      const invList = Object.entries(p.inv).map(([k, n]) => `${ITEMS[k]?.emoji || '•'} ${ITEMS[k]?.nama || k} ×${n}`).join(', ') || 'kosong';
      const lines = [
        `╭──「 📇 *PROFIL RP* 」`,
        `│ 👤 *${pushName || num(senderJid)}*`,
        `│ 🏅 Gelar: *${p.title}*`,
        `│ ⭐ Level ${levelOf(p.xp)} (${p.xp} XP)`,
        `│ 💰 Poin: *${bal}*`,
        `│ 💼 Profesi: ${p.job ? `${JOBS[p.job].emoji} ${JOBS[p.job].nama}` : '— (ambil pakai .ambilkerja)'}`,
        `│ 💍 Pasangan: ${p.partner ? `@${num(p.partner)}` : '—'}`,
        `│ 🔥 Streak daily: ${p.dailyStreak} hari`,
        `│ 🎒 Tas: ${invList}`,
        `╰──────────────`,
      ];
      await sock.sendMessage(chatJid, { text: lines.join('\n'), mentions: p.partner ? [p.partner] : [] }, { quoted: msg });
      return true;
    }

    case 'daily': case 'klaim': {
      const WAIT = 20 * 3600_000;
      if (now - (p.lastDaily || 0) < WAIT) return reply(`⏳ Daily-nya udah diambil. Balik lagi dalam *${fmtDur(WAIT - (now - p.lastDaily))}* ya.`);
      const streak = now - (p.lastDaily || 0) < 44 * 3600_000 ? (p.dailyStreak || 0) + 1 : 1;
      const reward = 100 + Math.min(streak - 1, 10) * 10;
      p.dailyStreak = streak; p.lastDaily = now;
      const total = gain(ctx, p, reward); store.saveRp();
      return reply(`🎁 Daily *+${reward} poin*! (streak ${streak} hari 🔥)\nSaldo sekarang: *${total}*`);
    }

    case 'profesi': case 'jobs': {
      const lines = [`╭──「 💼 *DAFTAR PROFESI* 」`];
      for (const [k, j] of Object.entries(JOBS)) {
        const owned = j.harga === 0 || p.jobsOwned.includes(k);
        lines.push(`│ ${j.emoji} *${j.nama}* (\`${k}\`) — gaji ${j.gaji[0]}–${j.gaji[1]}${j.harga ? ` • harga ${j.harga}` : ' • gratis'}${owned ? ' ✅' : ''}`);
      }
      lines.push(`╰─ Ambil: \`${PREFIX}ambilkerja <nama>\`, kerja: \`${PREFIX}kerja\``);
      return reply(lines.join('\n'));
    }

    case 'ambilkerja': {
      const key = (args[0] || '').toLowerCase();
      const job = JOBS[key];
      if (!job) return reply(`Profesinya nggak ada. Lihat daftar: ${PREFIX}profesi`);
      if (job.harga > 0 && !p.jobsOwned.includes(key)) {
        const bal = store.getPoints(senderJid);
        if (bal < job.harga) return reply(`Poinmu kurang buat profesi ${job.nama}. Harganya ${job.harga}, poinmu ${bal}.`);
        store.addPoints(senderJid, pushName, -job.harga);
        p.jobsOwned.push(key);
      }
      p.job = key; store.saveRp();
      return reply(`${job.emoji} Siap! Profesi kamu sekarang *${job.nama}*. Gas kerja pakai ${PREFIX}kerja`);
    }

    case 'kerja': case 'work': {
      if (!p.job) return reply(`Kamu belum punya profesi. Lihat ${PREFIX}profesi terus ${PREFIX}ambilkerja <nama> ya.`);
      const job = JOBS[p.job];
      if (now - (p.lastWork || 0) < job.cd) return reply(`😮‍💨 Kamu masih capek. Istirahat dulu, bisa kerja lagi dalam *${fmtDur(job.cd - (now - p.lastWork))}*.`);
      let gaji = rand(job.gaji[0], job.gaji[1]);
      let bonusNote = '';
      if (job.boostItem && invCount(p, job.boostItem) > 0) { const b = Math.round(gaji * 0.3); gaji += b; bonusNote = ` (+${b} bonus ${ITEMS[job.boostItem].nama})`; }
      p.lastWork = now;
      const total = gain(ctx, p, gaji); store.saveRp();
      return reply(`${job.emoji} Kamu ${pick(job.cerita)} dan dapet *+${gaji} poin*${bonusNote}.\nSaldo: *${total}*`);
    }

    case 'shop': case 'toko': {
      const lines = [`╭──「 🛒 *TOKO RP* 」`, `│ Saldo kamu: *${store.getPoints(senderJid)} poin*`];
      for (const [k, it] of Object.entries(ITEMS)) lines.push(`│ ${it.emoji} *${it.nama}* (\`${k}\`) — ${it.harga} poin\n│    ${it.desc}`);
      lines.push(`╰─ Beli: \`${PREFIX}buy <kode>\``);
      return reply(lines.join('\n'));
    }

    case 'buy': case 'beli': {
      const key = (args[0] || '').toLowerCase();
      const it = ITEMS[key];
      if (!it) return reply(`Itemnya nggak ada. Lihat: ${PREFIX}shop`);
      const bal = store.getPoints(senderJid);
      if (bal < it.harga) return reply(`Poinmu kurang. ${it.nama} harganya ${it.harga}, poinmu ${bal}.`);
      store.addPoints(senderJid, pushName, -it.harga);
      invAdd(p, key); store.saveRp();
      return reply(`${it.emoji} *${it.nama}* masuk tas! Sisa poin: *${bal - it.harga}*`);
    }

    case 'tas': case 'inv': case 'inventory': {
      const entries = Object.entries(p.inv);
      if (!entries.length) return reply(`🎒 Tas kamu kosong. Belanja di ${PREFIX}shop yuk.`);
      const lines = [`🎒 *Tas ${pushName || num(senderJid)}*`];
      for (const [k, n] of entries) lines.push(`• ${ITEMS[k]?.emoji || ''} ${ITEMS[k]?.nama || k} ×${n}`);
      return reply(lines.join('\n'));
    }

    case 'gelar': case 'title': {
      const key = (args[0] || '').toLowerCase();
      if (!key) {
        const lines = [`╭──「 🏅 *GELAR* 」`, `│ Gelarmu sekarang: *${p.title}*`];
        for (const [k, t] of Object.entries(TITLES)) lines.push(`│ ${t.nama} (\`${k}\`) — ${t.harga ? `${t.harga} poin` : 'bawaan'}${p.titlesOwned.includes(t.nama) ? ' ✅' : ''}`);
        lines.push(`╰─ Beli/pakai: \`${PREFIX}gelar <nama>\``);
        return reply(lines.join('\n'));
      }
      const t = TITLES[key];
      if (!t) return reply(`Gelarnya nggak ada. Lihat: ${PREFIX}gelar`);
      if (!p.titlesOwned.includes(t.nama)) {
        const bal = store.getPoints(senderJid);
        if (bal < t.harga) return reply(`Poinmu kurang buat gelar ${t.nama} (${t.harga}). Poinmu ${bal}.`);
        store.addPoints(senderJid, pushName, -t.harga);
        p.titlesOwned.push(t.nama);
      }
      p.title = t.nama; store.saveRp();
      return reply(`🏅 Gelar kamu sekarang: *${t.nama}*! Pamer di ${PREFIX}profil`);
    }

    case 'gacha': {
      if (!invTake(p, 'tiket')) return reply(`Kamu nggak punya 🎫 Tiket Gacha. Beli di ${PREFIX}shop (200 poin).`);
      store.saveRp();
      const roll = Math.random();
      if (roll < 0.40) { const w = rand(50, 150); const total = gain(ctx, p, w); store.saveRp(); return reply(`🎰 Gacha… *+${w} poin!* Saldo: *${total}*`); }
      if (roll < 0.65) { const w = rand(200, 400); const total = gain(ctx, p, w); store.saveRp(); return reply(`🎰 Gacha… JACKPOT kecil! *+${w} poin!* Saldo: *${total}*`); }
      if (roll < 0.75) { const w = rand(500, 800); const total = gain(ctx, p, w); store.saveRp(); return reply(`🎰 Gacha… 💥 *JACKPOT BESAR +${w} poin!!* Saldo: *${total}*`); }
      if (roll < 0.85) { invAdd(p, 'ramuan'); store.saveRp(); return reply(`🎰 Gacha… dapet 🧪 *Ramuan Mujarab*! Udah masuk tas.`); }
      if (roll < 0.93) { invAdd(p, 'tiket'); store.saveRp(); return reply(`🎰 Gacha… dapet 🎫 *Tiket Gacha* lagi. Putar lagi?`); }
      if (roll < 0.95) { invAdd(p, 'cincin'); store.saveRp(); return reply(`🎰 Gacha… 💍 *CINCIN NIKAH!!* Gila, hoki banget. Simpen baik-baik di tas.`); }
      return reply(`🎰 Gacha… zonk. Angin doang isinya. 🍃`);
    }

    case 'petualang': case 'jelajah': case 'adventure': {
      const CD = 10 * 60_000;
      if (now - (p.lastAdventure || 0) < CD) return reply(`🧭 Kamu baru balik dari petualangan. Istirahat dulu *${fmtDur(CD - (now - p.lastAdventure))}* lagi.`);
      p.lastAdventure = now;
      const roll = Math.random();
      const lucky = invCount(p, 'pancing') > 0 ? 0.03 : 0;
      if (roll < 0.30 + lucky) {
        let w = rand(80, 220); if (invCount(p, 'pancing') > 0) w = Math.round(w * 1.25);
        const total = gain(ctx, p, w); store.saveRp();
        return reply(`🗺️ Kamu nemu peti harta di reruntuhan tua… *+${w} poin!*\nSaldo: *${total}*`);
      }
      if (roll < 0.50) {
        const loss = rand(40, 100);
        if (invTake(p, 'ramuan')) { store.saveRp(); return reply(`🗺️ Monster hutan nyergap kamu! Untung 🧪 *Ramuan Mujarab* di tasmu pecah dan nyelametin kamu. Nggak jadi rugi.`); }
        const bal = store.getPoints(senderJid);
        const realLoss = Math.min(loss, bal);
        store.addPoints(senderJid, pushName, -realLoss); store.saveRp();
        return reply(`🗺️ Monster hutan nyergap kamu dan ngerampas *${realLoss} poin*! Lari terbirit-birit deh. 😱`);
      }
      if (roll < 0.65) {
        const item = Math.random() < 0.5 ? 'ramuan' : 'tiket';
        invAdd(p, item); store.saveRp();
        return reply(`🗺️ Di balik semak kamu nemu ${ITEMS[item].emoji} *${ITEMS[item].nama}*! Masuk tas.`);
      }
      if (roll < 0.80) {
        const w = rand(20, 60);
        const total = gain(ctx, p, w); store.saveRp();
        return reply(`🗺️ Pemandangannya indah banget, kamu jual foto-fotonya… *+${w} poin*.\nSaldo: *${total}*`);
      }
      if (roll < 0.90) {
        if (invTake(p, 'ramuan')) { store.saveRp(); return reply(`🗺️ Badai gede datang! 🧪 *Ramuan Mujarab* bikin kamu kuat jalan terus. Aman.`); }
        const loss = rand(20, 60);
        const bal = store.getPoints(senderJid);
        const realLoss = Math.min(loss, bal);
        store.addPoints(senderJid, pushName, -realLoss); store.saveRp();
        return reply(`🗺️ Badai nyapu perbekalanmu… *-${realLoss} poin*. Basah kuyup pula. 🌧️`);
      }
      store.saveRp();
      return reply(`🗺️ Jalan-jalan doang hari ini, nggak nemu apa-apa. Tapi udaranya seger. 🍃`);
    }

    case 'nikah': case 'marry': {
      const target = mentionsOf(msg)[0];
      if (!target) return reply(`Tag orangnya: ${PREFIX}nikah @orang 💍`);
      if (target === senderJid) return reply('Nggak bisa nikah sama diri sendiri. 🪞');
      if (p.partner) return reply(`Kamu udah punya pasangan. Setia dulu, cerai pakai ${PREFIX}cerai kalau mau pisah.`);
      const tp = store.getRp(target);
      if (tp.partner) return reply('Dia udah punya pasangan. 💔 Cari yang lain ya.');
      if (!invCount(p, 'cincin')) return reply(`Kamu butuh 💍 *Cincin Nikah* dulu. Beli di ${PREFIX}shop (1500 poin) — atau hoki di gacha.`);
      pendingProposals.set(target, { from: senderJid, expires: now + 120_000 });
      await sock.sendMessage(chatJid, {
        text: `💍 @${num(senderJid)} ngelamar @${num(target)}!\n\n@${num(target)}, jawab pakai ${PREFIX}terima atau ${PREFIX}tolak (2 menit).`,
        mentions: [senderJid, target],
      }, { quoted: msg });
      return true;
    }

    case 'terima': {
      const prop = pendingProposals.get(senderJid);
      if (!prop || prop.expires < now) { pendingProposals.delete(senderJid); return reply('Nggak ada lamaran yang nunggu jawaban dari kamu.'); }
      const fromP = store.getRp(prop.from);
      if (fromP.partner || p.partner) { pendingProposals.delete(senderJid); return reply('Yah, salah satu udah punya pasangan sekarang. Lamaran batal.'); }
      if (!invTake(fromP, 'cincin')) { pendingProposals.delete(senderJid); return reply('Cincin pelamarnya hilang dari tas. Lamaran batal. 💔'); }
      fromP.partner = senderJid; p.partner = prop.from;
      pendingProposals.delete(senderJid); store.saveRp();
      await sock.sendMessage(chatJid, {
        text: `🎉 SAH! @${num(prop.from)} dan @${num(senderJid)} sekarang pasangan resmi di RP ini! 💍💕\nSemoga langgeng (dan makin rajin kerja).`,
        mentions: [prop.from, senderJid],
      }, { quoted: msg });
      return true;
    }

    case 'tolak': {
      const prop = pendingProposals.get(senderJid);
      if (!prop || prop.expires < now) { pendingProposals.delete(senderJid); return reply('Nggak ada lamaran yang nunggu jawaban dari kamu.'); }
      pendingProposals.delete(senderJid);
      await sock.sendMessage(chatJid, {
        text: `💔 @${num(senderJid)} menolak lamaran @${num(prop.from)}. Yang tabah ya…`,
        mentions: [prop.from, senderJid],
      }, { quoted: msg });
      return true;
    }

    case 'cerai': case 'divorce': {
      if (!p.partner) return reply('Kamu belum punya pasangan kok.');
      const ex = p.partner;
      const exP = store.getRp(ex);
      if (exP.partner === senderJid) exP.partner = null;
      p.partner = null; store.saveRp();
      await sock.sendMessage(chatJid, {
        text: `📃 @${num(senderJid)} dan @${num(ex)} resmi berpisah. Semoga jadi keputusan terbaik buat berdua.`,
        mentions: [senderJid, ex],
      }, { quoted: msg });
      return true;
    }

    case 'transfer': case 'tf': {
      const target = mentionsOf(msg)[0];
      const amount = parseInt(args.find((a) => /^\d+$/.test(a)) || '0', 10);
      if (!target || !amount) return reply(`Format: ${PREFIX}transfer @orang <jumlah>`);
      if (target === senderJid) return reply('Transfer ke diri sendiri mah percuma. 🪞');
      const bal = store.getPoints(senderJid);
      if (amount > bal) return reply(`Poinmu kurang. Saldo kamu ${bal}.`);
      store.addPoints(senderJid, pushName, -amount);
      store.addPoints(target, '', amount);
      await sock.sendMessage(chatJid, {
        text: `💸 @${num(senderJid)} ngirim *${amount} poin* ke @${num(target)}. Saldo kamu sekarang *${bal - amount}*.`,
        mentions: [senderJid, target],
      }, { quoted: msg });
      return true;
    }

    default:
      return false;
  }
}

module.exports = { handle, menuRpText };
