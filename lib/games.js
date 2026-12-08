'use strict';
// Minigames: number guessing, math quiz, tic-tac-toe, suit, slot, dice,
// coin flip, magic 8-ball, truth/dare. Sessions are per-chat, in memory.

const sessions = new Map(); // key -> session object

function key(chatJid, kind) { return `${chatJid}:${kind}`; }
function getSession(chatJid, kind) { return sessions.get(key(chatJid, kind)); }
function setSession(chatJid, kind, s) { sessions.set(key(chatJid, kind), s); return s; }
function clearSession(chatJid, kind) { sessions.delete(key(chatJid, kind)); }

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;

// ---------- Tebak Angka (guess 1-100) ----------
function startTebak(chatJid, userJid) {
  if (getSession(chatJid, 'tebak')) return { busy: true };
  setSession(chatJid, 'tebak', { answer: rand(1, 100), starter: userJid, tries: 0 });
  return { started: true };
}

function guessTebak(chatJid, n) {
  const s = getSession(chatJid, 'tebak');
  if (!s) return null;
  s.tries += 1;
  if (n === s.answer) {
    const tries = s.tries;
    clearSession(chatJid, 'tebak');
    return { win: true, tries };
  }
  return { win: false, hint: n < s.answer ? 'up' : 'down', tries: s.tries };
}

// ---------- Kuis Matematika ----------
function startKuis(chatJid) {
  if (getSession(chatJid, 'kuis')) return { busy: true, question: getSession(chatJid, 'kuis').question };
  const ops = ['+', '-', '×'];
  const op = pick(ops);
  let a = rand(2, 50), b = rand(2, 50), answer;
  if (op === '+') answer = a + b;
  else if (op === '-') { if (b > a) [a, b] = [b, a]; answer = a - b; }
  else { a = rand(2, 12); b = rand(2, 12); answer = a * b; }
  const question = `${a} ${op} ${b}`;
  setSession(chatJid, 'kuis', { answer, question, expires: Date.now() + 60_000 });
  return { started: true, question };
}

function answerKuis(chatJid, n) {
  const s = getSession(chatJid, 'kuis');
  if (!s) return null;
  if (Date.now() > s.expires) { clearSession(chatJid, 'kuis'); return { expired: true, answer: s.answer }; }
  if (n === s.answer) { clearSession(chatJid, 'kuis'); return { win: true }; }
  return { win: false };
}

// ---------- Suit (rock-paper-scissors) ----------
const SUIT = { batu: '🪨', gunting: '✂️', kertas: '📄' };
function playSuit(choice) {
  const bot = pick(Object.keys(SUIT));
  if (choice === bot) return { bot, result: 'draw' };
  const beats = { batu: 'gunting', gunting: 'kertas', kertas: 'batu' };
  return { bot, result: beats[choice] === bot ? 'win' : 'lose' };
}

// ---------- Slot ----------
const SLOT_SYMBOLS = ['🍒', '🍋', '🍇', '⭐', '💎', '🌙'];
function playSlot() {
  const roll = [pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS), pick(SLOT_SYMBOLS)];
  let kind = 'lose';
  if (roll[0] === roll[1] && roll[1] === roll[2]) kind = 'jackpot';
  else if (roll[0] === roll[1] || roll[1] === roll[2] || roll[0] === roll[2]) kind = 'pair';
  return { roll, kind };
}

// ---------- Tic-Tac-Toe (2 players, in one chat) ----------
const TTT_LINES = [[0,1,2],[3,4,5],[6,7,8],[0,3,6],[1,4,7],[2,5,8],[0,4,8],[2,4,6]];
function startTTT(chatJid, xJid, oJid) {
  if (getSession(chatJid, 'ttt')) return { busy: true };
  setSession(chatJid, 'ttt', { board: Array(9).fill(null), x: xJid, o: oJid, turn: xJid });
  return { started: true };
}
function renderTTT(board) {
  const cell = (v, i) => (v === 'X' ? '❌' : v === 'O' ? '⭕' : ['1️⃣','2️⃣','3️⃣','4️⃣','5️⃣','6️⃣','7️⃣','8️⃣','9️⃣'][i]);
  return [0, 1, 2].map(r => [0, 1, 2].map(c => cell(board[r * 3 + c], r * 3 + c)).join(' ')).join('\n');
}
function moveTTT(chatJid, userJid, pos) {
  const s = getSession(chatJid, 'ttt');
  if (!s) return null;
  if (s.turn !== userJid) return { error: 'not-your-turn' };
  if (pos < 1 || pos > 9 || s.board[pos - 1]) return { error: 'invalid' };
  const mark = userJid === s.x ? 'X' : 'O';
  s.board[pos - 1] = mark;
  for (const line of TTT_LINES) {
    if (line.every(i => s.board[i] === mark)) {
      clearSession(chatJid, 'ttt');
      return { win: true, mark, board: s.board };
    }
  }
  if (s.board.every(Boolean)) { clearSession(chatJid, 'ttt'); return { draw: true, board: s.board }; }
  s.turn = userJid === s.x ? s.o : s.x;
  return { ok: true, board: s.board, next: s.turn };
}
function stopTTT(chatJid) { clearSession(chatJid, 'ttt'); }

// ---------- Small stuff ----------
const EIGHTBALL = [
  'Iya, pasti. 🌙', 'Kemungkinan besar iya.', 'Tanda-tandanya bilang iya.',
  'Coba tanya lagi nanti.', 'Reyna lagi nggak bisa jawab itu.', 'Jangan terlalu berharap.',
  'Nggak. Bintang-bintang bilang nggak.', 'Iya dong, jelas.', 'Hmm… ragu, tapi condong ke iya.',
  'Nggak usah dipikirin, jawabannya nggak.',
];
const TRUTH = [
  'Siapa orang terakhir yang kamu chat selain di grup ini?',
  'Apa hal paling memalukan yang pernah kamu lakukan di sekolah/kantor?',
  'Siapa crush pertamamu, dan kenapa dia?',
  'Apa kebohongan terakhir yang kamu ucapkan?',
  'Kalau bisa menghapus satu kenangan, kenangan apa itu?',
  'Apa hal yang paling kamu takuti tapi nggak pernah kamu akui?',
  'Siapa di grup ini yang paling kamu percaya, dan kenapa?',
  'Apa pembelian paling nyesel yang pernah kamu lakukan?',
];
const DARE = [
  'Kirim voice note nyanyi lagu anak-anak sekarang juga.',
  'Ganti nama tampilanmu jadi "Aku Sayang KazeBot" selama 1 jam.',
  'Chat orang terakhir di daftarmu dan bilang "aku kangen" tanpa konteks.',
  'Kirim foto paling jelek di galerimu (yang masih sopan!).',
  'Bicara pakai bahasa daerahmu di 5 pesan berikutnya di grup ini.',
  'Tirukan suara hewan pilihan orang di sebelahmu, kirim sebagai voice note.',
  'Biarkan grup memilih emoji yang harus kamu pakai di setiap pesan selama 30 menit.',
];

module.exports = {
  startTebak, guessTebak,
  startKuis, answerKuis,
  playSuit, SUIT, playSlot,
  startTTT, moveTTT, stopTTT, renderTTT,
  EIGHTBALL, TRUTH, DARE, pick, rand,
  startScramble, guessScramble, stopScramble,
  startRiddle, answerRiddle, stopRiddle,
};

// ---------- Tebak Kata (scramble) ----------
const WORDS = [
  'kucing', 'sekolah', 'komputer', 'jendela', 'matahari', 'pelangi', 'sepeda',
  'bandara', 'perpustakaan', 'semangka', 'kecap', 'gunung', 'samudra', 'petir',
  'bintang', 'kacamata', 'telepon', 'kalender', 'payung', 'cokelat',
];
function scrambleWord(w) {
  const a = w.split('');
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  const s = a.join('');
  return s === w ? scrambleWord(w) : s;
}
function startScramble(chatJid) {
  if (getSession(chatJid, 'scramble')) return { busy: true, scrambled: getSession(chatJid, 'scramble').scrambled };
  const word = pick(WORDS);
  const scrambled = scrambleWord(word);
  setSession(chatJid, 'scramble', { answer: word, scrambled, expires: Date.now() + 90_000 });
  return { started: true, scrambled };
}
function guessScramble(chatJid, text) {
  const s = getSession(chatJid, 'scramble');
  if (!s) return null;
  if (Date.now() > s.expires) { clearSession(chatJid, 'scramble'); return { expired: true, answer: s.answer }; }
  if (String(text).toLowerCase().trim() === s.answer) { clearSession(chatJid, 'scramble'); return { win: true, answer: s.answer }; }
  return { win: false };
}
function stopScramble(chatJid) { const s = getSession(chatJid, 'scramble'); clearSession(chatJid, 'scramble'); return s?.answer; }

// ---------- Asah Otak (riddles) ----------
const RIDDLES = [
  { q: 'Aku punya kota tapi tak punya rumah, punya gunung tapi tak punya pohon, punya sungai tapi tak punya air. Apakah aku?', a: 'peta' },
  { q: 'Semakin banyak diambil, semakin besar aku. Apakah aku?', a: 'lubang' },
  { q: 'Aku selalu datang tapi tak pernah tiba. Apakah aku?', a: 'besok' },
  { q: 'Apa yang punya leher tapi tak punya kepala?', a: 'botol' },
  { q: 'Aku bisa berlari tapi tak pernah berjalan, punya mulut tapi tak pernah bicara, punya tempat tidur tapi tak pernah tidur. Apakah aku?', a: 'sungai' },
  { q: 'Apa yang naik tapi tak pernah turun?', a: 'umur' },
  { q: 'Aku punya banyak kunci tapi tak bisa membuka satu pintu pun. Apakah aku?', a: 'piano' },
  { q: 'Semakin kering, semakin basah aku. Apakah aku?', a: 'handuk' },
  { q: 'Apa yang milikmu, tapi orang lain lebih sering memakainya daripada kamu?', a: 'nama' },
  { q: 'Aku ringan seperti bulu, tapi orang terkuat pun tak bisa menahanku lebih dari beberapa menit. Apakah aku?', a: 'napas' },
];
function startRiddle(chatJid) {
  if (getSession(chatJid, 'riddle')) return { busy: true, question: getSession(chatJid, 'riddle').q };
  const r = pick(RIDDLES);
  setSession(chatJid, 'riddle', { ...r, expires: Date.now() + 120_000 });
  return { started: true, question: r.q };
}
function answerRiddle(chatJid, text) {
  const s = getSession(chatJid, 'riddle');
  if (!s) return null;
  if (Date.now() > s.expires) { clearSession(chatJid, 'riddle'); return { expired: true, answer: s.a }; }
  if (String(text).toLowerCase().includes(s.a)) { clearSession(chatJid, 'riddle'); return { win: true, answer: s.a }; }
  return { win: false };
}
function stopRiddle(chatJid) { const s = getSession(chatJid, 'riddle'); clearSession(chatJid, 'riddle'); return s?.a; }
