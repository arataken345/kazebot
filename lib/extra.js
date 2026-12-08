'use strict';
// Extra commands: downloaders, audio FX, text stickers, more games,
// fun, info (weather / earthquake / prayer times / wiki), group tools.
// Called from index.js with a shared context object.
const { jidNormalizedUser } = require('@whiskeysockets/baileys');
const QRCode = require('qrcode');
const config = require('../config');
const store = require('./store');
const fx = require('./fx');
const dl = require('./download');
const games = require('./games');

const num = (jid) => (jid || '').split('@')[0].split(':')[0];
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

// ---------- plain-text game answers (tebak kata & asah otak) ----------
async function handlePlain(ctx) {
  const { chatJid, senderJid, pushName, body, reply } = ctx;
  if (!body || body.length > 40) return false;
  const sg = games.guessScramble(chatJid, body);
  if (sg) {
    if (sg.win) {
      const total = store.addPoints(senderJid, pushName, 25);
      await reply(`🎉 Betul! Katanya: *${sg.answer}*. @${num(senderJid)} +25 poin (total: ${total}).`, { mentions: [senderJid] });
    } else if (sg.expired) await reply(`⏰ Waktu habis! Katanya tadi: *${sg.answer}*`);
    return true;
  }
  const rg = games.answerRiddle(chatJid, body);
  if (rg) {
    if (rg.win) {
      const total = store.addPoints(senderJid, pushName, 35);
      await reply(`🧠 Pintar! Jawabannya: *${rg.answer}*. @${num(senderJid)} +35 poin (total: ${total}).`, { mentions: [senderJid] });
    } else if (rg.expired) await reply(`⏰ Waktu habis! Jawabannya tadi: *${rg.answer}*`);
    return true;
  }
  return false;
}

// ---------- fun data ----------
const PANTUN = [
  'Pergi ke pasar membeli duku,\nDuku dimakan di tepi kali.\nKalau kamu lagi rindu aku,\nChat aja, jangan dipendam sendiri. 🌙',
  'Jalan-jalan ke Kota Tua,\nPulangnya mampir beli roti.\nSenyummu itu bikin bahagia,\nSeharian nempel di hati.',
  'Burung camar terbang ke pantai,\nHinggap sebentar di atas perahu.\nHari ini jangan sampai lalai,\nAda KazeBot selalu menemanimu.',
  'Ke kebun memetik jambu,\nJambunya jatuh di rerumputan.\nKalau harimu terasa kelabu,\nIngat ada yang sayang tanpa alasan.',
];
const QUOTES = [
  '"Hidup itu seperti bersepeda. Untuk menjaga keseimbangan, kamu harus terus bergerak." — Albert Einstein',
  '"Cara terbaik memprediksi masa depan adalah menciptakannya." — Peter Drucker',
  '"Jangan menunggu. Waktunya tidak akan pernah tepat." — Napoleon Hill',
  '"Kesuksesan biasanya datang kepada mereka yang terlalu sibuk untuk mencarinya." — Henry David Thoreau',
  '"Satu-satunya cara melakukan pekerjaan hebat adalah mencintai apa yang kamu lakukan." — Steve Jobs',
];
const FAKTA = [
  'Gurita punya tiga jantung dan darah berwarna biru. 🐙',
  'Madu tidak pernah basi — madu berusia 3.000 tahun ditemukan masih layak makan. 🍯',
  'Pisang secara botani adalah buah beri, sedangkan stroberi bukan. 🍌',
  'Otak manusia menghasilkan listrik yang cukup untuk menyalakan bola lampu kecil. 🧠',
  'Satu hari di Venus lebih lama daripada satu tahun di Venus. 🪐',
  'Kucing menghabiskan sekitar 70% hidupnya untuk tidur. 🐱',
  'Indonesia adalah negara kepulauan terbesar di dunia, dengan lebih dari 17.000 pulau. 🇮🇩',
  'Sambaran petir 5 kali lebih panas dari permukaan matahari. ⚡',
];
const MOTIVASI = [
  'Hari ini mungkin berat, tapi kamu sudah melewati semua hari terberatmu sejauh ini. Teruskan. 💪',
  'Kecil-kecil lama-lama jadi bukit. Satu langkah hari ini lebih baik dari seribu rencana besok.',
  'Kamu nggak harus sempurna. Kamu cuma harus mulai.',
  'Istirahat itu bukan menyerah. Isi tenaga, lalu lanjut lagi. 🌙',
];

// ---------- helpers ----------
function lovePercent(a, b) {
  const s = (a + '❤️' + b).toLowerCase();
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return 25 + (h % 76); // 25–100, always positive vibes
}
function zodiac(day, month) {
  const z = [
    ['Capricorn', 19], ['Aquarius', 18], ['Pisces', 20], ['Aries', 19], ['Taurus', 20],
    ['Gemini', 20], ['Cancer', 22], ['Leo', 22], ['Virgo', 22], ['Libra', 22], ['Scorpio', 21], ['Sagittarius', 21], ['Capricorn', 31],
  ];
  return day < z[month - 1][1] ? z[month - 1][0] : z[month][0];
}
const PASARAN = ['Legi', 'Pahing', 'Pon', 'Wage', 'Kliwon'];
const NEPTU_DAY = { 0: 5, 1: 4, 2: 3, 3: 7, 4: 8, 5: 6, 6: 9 }; // Sun..Sat
const NEPTU_PASARAN = { Legi: 5, Pahing: 9, Pon: 7, Wage: 4, Kliwon: 8 };
const DAY_ID = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
function weton(date) {
  // Anchor: 17 Aug 1945 = Jumat Legi.
  const anchor = Date.UTC(1945, 7, 17);
  const days = Math.floor((Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - anchor) / 86400000);
  const pasaran = PASARAN[((days % 5) + 5) % 5];
  const dayName = DAY_ID[date.getDay()];
  const neptu = NEPTU_DAY[date.getDay()] + NEPTU_PASARAN[pasaran];
  return { text: `${dayName} ${pasaran}`, neptu };
}
function safeCalc(expr) {
  const clean = String(expr).replace(/\s+/g, '');
  if (!/^[0-9+\-*/().%^]+$/.test(clean) || clean.length > 60) throw new Error('Ekspresi tidak valid.');
  const js = clean.replace(/\^/g, '**').replace(/%/g, '/100*');
  const val = Function(`"use strict"; return (${js})`)();
  if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error('Hasilnya tidak valid.');
  return Math.round(val * 1e10) / 1e10;
}
const WMO = { 0: 'Cerah ☀️', 1: 'Cerah berawan 🌤️', 2: 'Berawan ⛅', 3: 'Mendung ☁️', 45: 'Berkabut 🌫️', 48: 'Berkabut 🌫️', 51: 'Gerimis ringan 🌦️', 53: 'Gerimis 🌦️', 55: 'Gerimis lebat 🌦️', 61: 'Hujan ringan 🌧️', 63: 'Hujan sedang 🌧️', 65: 'Hujan lebat 🌧️', 71: 'Salju ❄️', 80: 'Hujan lokal 🌦️', 81: 'Hujan lokal 🌧️', 82: 'Hujan badai ⛈️', 95: 'Badai petir ⛈️', 96: 'Badai petir + es ⛈️', 99: 'Badai petir + es ⛈️' };

async function handle(ctx) {
  const { sock, msg, chatJid, senderJid, isGroup, cmd, args, argText, reply, getMediaBuffer, groupAdmins, isOwner, PREFIX } = ctx;

  // Roleplay system (.menurp family) gets first pass on its commands.
  if (await require('./rp').handle(ctx)) return true;

  // Batch 18 group features (.poll/.warn/.afk/toggles family).
  if (await require('./groupx').handle(ctx)) return true;

  switch (cmd) {
    // ================= DOWNLOADER =================
    case 'play': {
      if (!argText) return reply(`Mau lagu apa? Contoh: ${PREFIX}play dewa 19 separuh nafas`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const info = await dl.ytInfo(argText, true).catch(() => null);
        const audio = await dl.ytAudioBuffer(argText, true);
        await sock.sendMessage(chatJid, {
          audio, mimetype: 'audio/mpeg', ptt: false,
          fileName: `${(info?.title || argText).slice(0, 60)}.mp3`,
        }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
        if (info?.title) await reply(`🎵 *${info.title}*\nDurasi: ${Math.floor((info.duration || 0) / 60)}:${String(Math.floor((info.duration || 0) % 60)).padStart(2, '0')} • ${info.uploader || ''}`);
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal download lagu: ${e.message}`);
      }
      return true;
    }
    case 'ytmp3': {
      if (!dl.isYouTubeUrl(argText)) return reply(`Kirim link YouTube-nya: ${PREFIX}ytmp3 <link>`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const audio = await dl.ytAudioBuffer(argText, false);
        await sock.sendMessage(chatJid, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }
    case 'ytmp4': case 'ytvideo': {
      if (!dl.isYouTubeUrl(argText)) return reply(`Kirim link YouTube-nya: ${PREFIX}ytmp4 <link>`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const video = await dl.ytVideoBuffer(argText);
        if (video.length > 64 * 1024 * 1024) return reply('Videonya kegedean buat dikirim lewat WA (>64MB). Coba video yang lebih pendek ya.');
        await sock.sendMessage(chatJid, { video, mimetype: 'video/mp4', caption: 'Nih videonya. 🎬' }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }
    case 'tiktok': case 'tt': {
      if (!/tiktok\.com/i.test(argText)) return reply(`Kirim link TikTok-nya: ${PREFIX}tiktok <link>`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const t = await dl.tiktok(argText);
        const video = await dl.fetchBuffer(t.nowm);
        await sock.sendMessage(chatJid, { video, mimetype: 'video/mp4', caption: `🎵 ${t.title}${t.author ? `\n— ${t.author}` : ''}` }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }
    case 'tiktokmp3': case 'ttmp3': {
      if (!/tiktok\.com/i.test(argText)) return reply(`Kirim link TikTok-nya: ${PREFIX}tiktokmp3 <link>`);
      try {
        const t = await dl.tiktok(argText);
        const audio = await dl.fetchBuffer(t.music);
        await sock.sendMessage(chatJid, { audio, mimetype: 'audio/mpeg', ptt: false }, { quoted: msg });
      } catch (e) {
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }
    // ---- universal video downloader: bot detects the platform itself ----
    case 'viddl': case 'dl': case 'unduh': {
      const url = (argText.match(/https?:\/\/[^\s]+/) || [])[0];
      if (!url) return reply(`Kirim link videonya: ${PREFIX}viddl <link>\nBisa YouTube, TikTok, Twitter/X, Instagram, Facebook, dan banyak situs lain.`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const sendVideo = async (buf, caption) => {
          if (buf.length > 64 * 1024 * 1024) return reply('Videonya kegedean buat dikirim lewat WA (>64MB).');
          await sock.sendMessage(chatJid, { video: buf, mimetype: 'video/mp4', caption }, { quoted: msg });
        };
        if (/tiktok\.com/i.test(url)) {
          const t = await dl.tiktok(url);
          await sendVideo(await dl.fetchBuffer(t.nowm), `🎵 ${t.title}${t.author ? `\n— ${t.author}` : ''}`);
        } else if (/(twitter\.com|x\.com)\//i.test(url)) {
          let t = null;
          try { t = await dl.twitter(url); } catch {}
          if (t && t.media.length) {
            let first = true;
            for (const md of t.media.slice(0, 4)) {
              const buf = await dl.fetchBuffer(md.url);
              const caption = first ? `🐦 @${t.author}${t.text ? `\n${t.text.slice(0, 300)}` : ''}` : undefined;
              if (md.type === 'video') await sendVideo(buf, caption);
              else await sock.sendMessage(chatJid, { image: buf, caption }, { quoted: msg });
              first = false;
            }
          } else {
            await sendVideo(await dl.genericVideoBuffer(url), '🐦 Nih video dari tweet-nya.');
          }
        } else if (/(youtube\.com|youtu\.be)\//i.test(url)) {
          await sendVideo(await dl.genericVideoBuffer(url), '▶️ Nih videonya dari YouTube.');
        } else if (/instagram\.com\//i.test(url)) {
          await sendVideo(await dl.genericVideoBuffer(url), '📸 Nih videonya dari Instagram.');
        } else if (/(facebook\.com|fb\.watch|fb\.com)\//i.test(url)) {
          await sendVideo(await dl.genericVideoBuffer(url), '📘 Nih videonya dari Facebook.');
        } else {
          return reply('Hmm, link dari situs itu belum aku kenali. 🤔\nYang udah aku bisa: YouTube, TikTok, Twitter/X, Instagram, Facebook.\nKalau mau situs itu ditambahin, tanya admin grup / owner bot ya.');
        }
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal download dari link itu: ${e.message}`);
      }
      return true;
    }
    case 'twitter': case 'x': case 'twit': {
      if (!/(twitter\.com|x\.com)\//i.test(argText)) return reply(`Kirim link tweet-nya: ${PREFIX}twitter <link>`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        let t = null;
        try { t = await dl.twitter(argText); } catch {}
        if (t && t.media.length) {
          let first = true;
          for (const md of t.media.slice(0, 4)) {
            const buf = await dl.fetchBuffer(md.url);
            const caption = first ? `🐦 @${t.author}${t.text ? `\n${t.text.slice(0, 300)}` : ''}` : undefined;
            if (md.type === 'video') await sock.sendMessage(chatJid, { video: buf, mimetype: 'video/mp4', caption }, { quoted: msg });
            else await sock.sendMessage(chatJid, { image: buf, caption }, { quoted: msg });
            first = false;
          }
        } else {
          // Embed APIs gave nothing (or were blocked) — fall back to yt-dlp.
          const video = await dl.genericVideoBuffer(argText);
          await sock.sendMessage(chatJid, { video, mimetype: 'video/mp4', caption: '🐦 Nih video dari tweet-nya.' }, { quoted: msg });
        }
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }
    case 'ig': case 'instagram': {
      if (!/instagram\.com\//i.test(argText)) return reply(`Kirim link Instagram-nya: ${PREFIX}ig <link>`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        const video = await dl.genericVideoBuffer(argText);
        if (video.length > 64 * 1024 * 1024) return reply('Videonya kegedean buat dikirim lewat WA (>64MB).');
        await sock.sendMessage(chatJid, { video, mimetype: 'video/mp4', caption: 'Nih dari Instagram-nya. 📸' }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal: ${e.message}`);
      }
      return true;
    }

    // ================= MEDIA FX =================
    case 'tovideo': {
      const m = await getMediaBuffer();
      if (!m || m.type !== 'sticker') return reply('Balas *stiker animasi* pakai perintah ini buat jadiin video. 🎞️');
      try {
        const video = await fx.stickerToVideo(m.buffer);
        await sock.sendMessage(chatJid, { video, mimetype: 'video/mp4', caption: 'Nih videonya. 🎞️' }, { quoted: msg });
      } catch (e) { return reply(`Gagal: ${e.message}`); }
      return true;
    }
    case 'ttp': case 'attp': {
      if (!argText) return reply(`Contoh: ${PREFIX}${cmd} halo semuanya`);
      try {
        const png = await fx.textSticker(argText, cmd);
        const sticker = await require('./sticker').imageToSticker(png);
        await sock.sendMessage(chatJid, { sticker }, { quoted: msg });
      } catch (e) { return reply(`Gagal: ${e.message}`); }
      return true;
    }
    case 'smeme': {
      const m = await getMediaBuffer();
      if (!m || m.type !== 'image') return reply(`Balas *gambar* pakai: ${PREFIX}smeme teks atas | teks bawah`);
      const [top, bottom] = argText.split('|').map((s) => (s || '').trim());
      try {
        const png = await fx.memeSticker(m.buffer, top, bottom);
        const sticker = await require('./sticker').imageToSticker(png);
        await sock.sendMessage(chatJid, { sticker }, { quoted: msg });
      } catch (e) { return reply(`Gagal: ${e.message}`); }
      return true;
    }
    case 'bass': case 'blown': case 'deep': case 'slow': case 'fast': case 'reverse': case 'echo': case 'robot': case 'nightcore': {
      const m = await getMediaBuffer();
      if (!m || (m.type !== 'audio' && m.type !== 'video')) return reply(`Balas *audio / voice note / video* pakai ${PREFIX}${cmd} buat kasih efek suara. 🔊`);
      try {
        await sock.sendMessage(chatJid, { react: { text: '⏳', key: msg.key } });
        let src = m.buffer;
        if (m.type === 'video') src = await require('./sticker').videoToAudio(m.buffer);
        const effected = await fx.audioEffect(src, cmd);
        const out = await require('./sticker').toOpus(effected);
        await sock.sendMessage(chatJid, { audio: out, mimetype: 'audio/ogg; codecs=opus', ptt: true }, { quoted: msg });
        await sock.sendMessage(chatJid, { react: { text: '✅', key: msg.key } });
      } catch (e) {
        await sock.sendMessage(chatJid, { react: { text: '❌', key: msg.key } });
        return reply(`Gagal kasih efek: ${e.message}`);
      }
      return true;
    }

    // ================= MORE GAMES =================
    case 'tebakkata': {
      const r = games.startScramble(chatJid);
      if (r.busy) return reply(`Masih ada tebak kata yang jalan: *${r.scrambled}* — susun jadi kata yang benar!`);
      return reply(`🔤 *Tebak Kata* (90 detik, +25 poin)\nSusun huruf ini jadi kata yang benar: *${r.scrambled}*\nJawab langsung di chat ya. Nyerah? ${PREFIX}nyerah`);
    }
    case 'asahotak': {
      const r = games.startRiddle(chatJid);
      if (r.busy) return reply(`Masih ada teka-teki yang jalan:\n${r.question}`);
      return reply(`🧠 *Asah Otak* (2 menit, +35 poin)\n${r.question}\nJawab langsung di chat. Nyerah? ${PREFIX}nyerah`);
    }
    case 'nyerah': {
      const a = games.stopScramble(chatJid);
      const b = games.stopRiddle(chatJid);
      games.stopTTT(chatJid);
      if (a) return reply(`🏳️ Nyerah! Katanya tadi: *${a}*`);
      if (b) return reply(`🏳️ Nyerah! Jawabannya tadi: *${b}*`);
      return reply('Nggak ada permainan kata/teka-teki yang lagi jalan. (Tic-tac-toe juga aku stop kalau ada.)');
    }

    // ================= FUN =================
    case 'jodoh': {
      const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
      const names = args.filter((a) => !a.startsWith('@'));
      let a, b;
      if (mentioned.length >= 2) { a = num(mentioned[0]); b = num(mentioned[1]); }
      else if (mentioned.length === 1) { a = ctx.pushName; b = num(mentioned[0]); }
      else if (names.length >= 2) { a = names[0]; b = names.slice(1).join(' '); }
      else return reply(`Contoh: ${PREFIX}jodoh @orang atau ${PREFIX}jodoh Nama1 Nama2`);
      const pct = lovePercent(a, b);
      const verdict = pct > 85 ? 'Jodoh banget ini mah. Kapan nikah? 💍' : pct > 65 ? 'Cocok! Tinggal keberanian aja. 💕' : pct > 45 ? 'Lumayan, ada peluang kalau sama-sama usaha. 🌱' : 'Hmm… berat, tapi bukan mustahil. 😅';
      return reply(`💘 *Cek Jodoh*\n${a} ❤️ ${b}\nKecocokan: *${pct}%*\n${verdict}`);
    }
    case 'artinama': {
      if (!argText) return reply(`Contoh: ${PREFIX}artinama Budi`);
      const traits = ['pemimpin alami', 'hati yang lembut', 'pikirannya tajam', 'jiwa petualang', 'pembawa ketenangan', 'semangatnya menular', 'setia kawan', 'kreatif tanpa batas'];
      let h = 0; for (const c of argText.toLowerCase()) h = (h * 31 + c.charCodeAt(0)) >>> 0;
      return reply(`✨ *${argText}*\nDi balik nama itu ada ${traits[h % traits.length]} dan ${traits[(h >> 3) % traits.length]}. Nama yang bagus, dijaga baik-baik ya.`);
    }
    case 'zodiak': {
      const m = argText.match(/(\d{1,2})[\/\- ](\d{1,2})/);
      if (!m) return reply(`Contoh: ${PREFIX}zodiak 17-08 (tanggal-bulan lahir)`);
      return reply(`♈ Zodiakmu: *${zodiac(parseInt(m[1], 10), parseInt(m[2], 10))}*`);
    }
    case 'weton': {
      const m = argText.match(/(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
      const d = m ? new Date(parseInt(m[3], 10), parseInt(m[2], 10) - 1, parseInt(m[1], 10)) : new Date();
      const w = weton(d);
      return reply(`🗓️ Weton ${m ? argText : 'hari ini'}: *${w.text}* (neptu ${w.neptu})`);
    }
    case 'pantun': return reply(`🎤 ${pick(PANTUN)}`);
    case 'quotes': case 'quote': return reply(pick(QUOTES));
    case 'fakta': return reply(`💡 ${pick(FAKTA)}`);
    case 'motivasi': return reply(pick(MOTIVASI));

    // ================= INFO =================
    case 'cuaca': {
      if (!argText) return reply(`Contoh: ${PREFIX}cuaca Jakarta`);
      try {
        const geo = await (await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(argText)}&count=1&language=id`)).json();
        const place = geo.results?.[0];
        if (!place) return reply(`Kota "${argText}" nggak ketemu.`);
        const w = await (await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&daily=temperature_2m_max,temperature_2m_min&timezone=auto`)).json();
        const c = w.current;
        return reply(`🌦️ *Cuaca ${place.name}${place.country ? ', ' + place.country : ''}*\nKondisi: ${WMO[c.weather_code] || '—'}\nSuhu: ${c.temperature_2m}°C (hari ini ${w.daily.temperature_2m_min[0]}–${w.daily.temperature_2m_max[0]}°C)\nKelembapan: ${c.relative_humidity_2m}% • Angin: ${c.wind_speed_10m} km/j`);
      } catch (e) { return reply(`Gagal ambil cuaca: ${e.message}`); }
    }
    case 'gempa': {
      try {
        const j = await (await fetch('https://data.bmkg.go.id/DataMKG/TEWS/autogempa.json')).json();
        const g = j.Infogempa.gempa;
        return reply(`🌏 *Gempa Terbaru (BMKG)*\n${g.Tanggal}, ${g.Jam}\nMagnitudo: *${g.Magnitude}* • Kedalaman: ${g.Kedalaman}\nWilayah: ${g.Wilayah}\nPotensi: ${g.Potensi}`);
      } catch (e) { return reply(`Gagal ambil info gempa: ${e.message}`); }
    }
    case 'sholat': case 'jadwalsholat': {
      const city = argText || 'Jakarta';
      try {
        const j = await (await fetch(`https://api.aladhan.com/v1/timingsByCity?city=${encodeURIComponent(city)}&country=Indonesia&method=20`)).json();
        const t = j.data.timings;
        return reply(`🕌 *Jadwal Sholat — ${city}*\nSubuh: ${t.Fajr}\nDzuhur: ${t.Dhuhr}\nAshar: ${t.Asr}\nMaghrib: ${t.Maghrib}\nIsya: ${t.Isha}`);
      } catch (e) { return reply(`Gagal ambil jadwal sholat: ${e.message}`); }
    }
    case 'wiki': {
      if (!argText) return reply(`Contoh: ${PREFIX}wiki Soekarno`);
      try {
        const j = await (await fetch(`https://id.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(argText.replace(/\s+/g, '_'))}`, { headers: { 'User-Agent': 'KazeBot/1.0' } })).json();
        if (!j.extract) return reply('Nggak ketemu di Wikipedia Indonesia.');
        return reply(`📖 *${j.title}*\n\n${j.extract.slice(0, 900)}`);
      } catch (e) { return reply(`Gagal: ${e.message}`); }
    }
    case 'translate': case 'tr': {
      const lang = (args[0] || '').toLowerCase();
      const text = args.slice(1).join(' ');
      if (!/^[a-z]{2}$/.test(lang) || !text) return reply(`Contoh: ${PREFIX}tr en selamat pagi (kode bahasa tujuan + teksnya)`);
      try {
        const j = await (await fetch(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${lang}&dt=t&q=${encodeURIComponent(text)}`)).json();
        const out = j[0].map((s) => s[0]).join('');
        return reply(`🌐 ${out}`);
      } catch (e) { return reply(`Gagal translate: ${e.message}`); }
    }
    case 'qr': {
      if (!argText) return reply(`Contoh: ${PREFIX}qr https://example.com`);
      try {
        const png = await QRCode.toBuffer(argText, { width: 512, margin: 2 });
        await sock.sendMessage(chatJid, { image: png, caption: 'QR-nya jadi. 📷' }, { quoted: msg });
      } catch (e) { return reply(`Gagal bikin QR: ${e.message}`); }
      return true;
    }
    case 'calc': case 'hitung': {
      if (!argText) return reply(`Contoh: ${PREFIX}calc 12*8+5`);
      try { return reply(`🧮 ${argText} = *${safeCalc(argText)}*`); }
      catch (e) { return reply(`Nggak bisa ngitung itu: ${e.message}`); }
    }
    case 'waktu': {
      const now = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', dateStyle: 'full', timeStyle: 'medium' });
      return reply(`🕒 Sekarang: ${now} (WIB)`);
    }
    case 'whoami': {
      const keyFields = Object.keys(msg.key || {})
        .filter((k) => /lid|pn|alt|participant|remote/i.test(k))
        .map((k) => `${k} = ${msg.key[k]}`);
      return reply([
        '🪪 *Whoami*',
        `chatJid: ${chatJid}`,
        `senderJid: ${senderJid}`,
        `senderPn: ${ctx.senderPn || '—'}`,
        `ownerNumber (config): ${config.ownerNumber}`,
        'Key fields:',
        ...(keyFields.length ? keyFields : ['(tidak ada field lid/pn/alt)']),
      ].join('\n'));
    }
    case 'ytdiag': {
      if (!isOwner(senderJid)) return reply('Cuma owner yang bisa pakai ini.');
      await reply('🔍 Diagnosa YouTube jalan... bisa makan 1-4 menit (termasuk cetak token). Tunggu ya.');
      const report = await dl.ytDiagnose().catch((e) => `Diagnosa error: ${e.message}`);
      return reply(`🩺 *Hasil Diagnosa YouTube*\n\n${report}`);
    }
    case 'uptime': {
      const startedAt = ctx.startedAt || Date.now();
      let s = Math.floor((Date.now() - startedAt) / 1000);
      const d = Math.floor(s / 86400); s -= d * 86400;
      const h = Math.floor(s / 3600); s -= h * 3600;
      const m = Math.floor(s / 60); s -= m * 60;
      const parts = [d && `${d} hari`, h && `${h} jam`, m && `${m} menit`, `${s} detik`].filter(Boolean);
      return reply(`⏱️ Bot udah online ${parts.join(' ')}.\nSejak: ${new Date(startedAt).toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`);
    }
    case 'restart': {
      if (!isOwner(senderJid)) return reply('Cuma owner yang bisa pakai ini.');
      if (!ctx.restartBot) return reply('Fungsi restart belum tersedia.');
      await reply('🔄 Oke, bot restart — balik lagi dalam beberapa detik.');
      setTimeout(() => { try { ctx.restartBot(); } catch (e) { console.error('restart gagal:', e); } }, 800);
      return;
    }
    case 'owner':
      if (!isOwner(senderJid)) return reply('Cuma owner yang bisa lihat kontak owner.');
      return reply(config.ownerNumber ? `👑 Owner bot ini: wa.me/${config.ownerNumber}` : 'Owner belum diatur di config.');

    // ================= GROUP TOOLS =================
    case 'hidetag': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { meta } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      const members = meta.participants.map((p) => p.id);
      return sock.sendMessage(chatJid, { text: argText || '📣 Halo semuanya!', mentions: members }, { quoted: msg });
    }
    case 'add': case 'kick2': {
      return reply('Fitur add manual dinonaktifkan demi keamanan (WhatsApp sering membatasi). Pakai link grup aja ya.');
    }
    case 'promote': case 'demote': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { isAdmin, meta } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      const botJid = jidNormalizedUser(sock.user.id);
      const botIsAdmin = meta?.participants.some((p) => jidNormalizedUser(p.id) === botJid && p.admin);
      if (!botIsAdmin) return reply('Aku harus jadi admin grup dulu.');
      if (!isAdmin && !isOwner(senderJid)) return reply('Cuma admin grup yang bisa pakai ini.');
      const mentioned = msg.message?.extendedTextMessage?.contextInfo?.mentionedJid || [];
      if (!mentioned.length) return reply(`Tag orangnya: ${PREFIX}${cmd} @orang`);
      await sock.groupParticipantsUpdate(chatJid, mentioned, cmd);
      return reply(cmd === 'promote' ? '⬆️ Udah aku jadikan admin.' : '⬇️ Udah aku turunkan dari admin.');
    }
    case 'grupinfo': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { meta } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      return reply(`👥 *${meta.subject}*\nAnggota: ${meta.participants.length}\nDibuat: ${new Date(meta.creation * 1000).toLocaleDateString('id-ID')}\nDeskripsi: ${meta.desc || '—'}`);
    }
    case 'linkgrup': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      try {
        const code = await sock.groupInviteCode(chatJid);
        return reply(`🔗 https://chat.whatsapp.com/${code}`);
      } catch { return reply('Gagal ambil link — aku harus jadi admin grup dulu.'); }
    }
    case 'revoke': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      if (!isAdmin && !isOwner(senderJid)) return reply('Cuma admin grup yang bisa pakai ini.');
      try {
        const code = await sock.groupRevokeInvite(chatJid);
        return reply(`🔗 Link lama dicabut. Link baru: https://chat.whatsapp.com/${code}`);
      } catch { return reply('Gagal — aku harus jadi admin grup dulu.'); }
    }
    case 'buka': case 'tutup': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      if (!isAdmin && !isOwner(senderJid)) return reply('Cuma admin grup yang bisa pakai ini.');
      await sock.groupSettingUpdate(chatJid, cmd === 'buka' ? 'not_announcement' : 'announcement');
      return reply(cmd === 'buka' ? '🔓 Grup dibuka — semua bisa kirim pesan.' : '🔒 Grup ditutup — cuma admin yang bisa kirim pesan.');
    }
    case 'setnama': {
      if (!isGroup || !argText) return reply(`Contoh: ${PREFIX}setnama Nama Grup Baru`);
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      if (!isAdmin && !isOwner(senderJid)) return reply('Cuma admin grup yang bisa pakai ini.');
      await sock.groupUpdateSubject(chatJid, argText.slice(0, 100));
      return reply('✅ Nama grup diganti.');
    }
    case 'setdesc': {
      if (!isGroup || !argText) return reply(`Contoh: ${PREFIX}setdesc Deskripsi baru`);
      const { isAdmin } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      if (!isAdmin && !isOwner(senderJid)) return reply('Cuma admin grup yang bisa pakai ini.');
      await sock.groupUpdateDescription(chatJid, argText.slice(0, 500));
      return reply('✅ Deskripsi grup diganti.');
    }
    case 'delete': case 'del': {
      const quoted = ctx.quoted;
      if (!quoted?.stanzaId) return reply('Balas pesan yang mau dihapus pakai perintah ini.');
      const key = { remoteJid: chatJid, id: quoted.stanzaId, participant: quoted.participant, fromMe: quoted.participant === jidNormalizedUser(sock.user.id) };
      await sock.sendMessage(chatJid, { delete: key }).catch(() => {});
      return true;
    }
    case 'listadmin': {
      if (!isGroup) return reply('Perintah ini khusus grup.');
      const { admins } = await groupAdmins(sock, chatJid, senderJid, ctx.senderPn);
      return reply(`👮 *Admin grup*\n${admins.map((a) => `• @${num(a)}`).join('\n')}`, { mentions: admins });
    }
  }
  return false;
}

module.exports = { handle, handlePlain };
