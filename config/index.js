// ============================================================
//  CONFIG — edit this file to make the bot yours.
// ============================================================
module.exports = {
  // Bot name shown in menus.
  botName: 'KazeBot',

  // Command prefix.
  prefix: '.',

  // Owner number in international format, digits only (no +, no spaces).
  // Example for Indonesia: '6281234567890'. The owner can use every command
  // and is the only one who can use .restart / .broadcast.
  // You can also set it later with the OWNER_NUMBER environment variable.
  ownerNumber: process.env.OWNER_NUMBER || '',

  // Pairing: if you don't want to scan a QR code, set this to the bot's
  // WhatsApp number (digits only, e.g. '6281234567890') and the bot will
  // print an 8-character pairing code in the console instead.
  // Can also be set with the PAIRING_NUMBER environment variable.
  pairingNumber: process.env.PAIRING_NUMBER || '',

  // Pairing mode: 'code' = 8-character pairing code, 'qr' = QR printed in console.
  pairingMode: 'qr',

  // Sticker pack metadata written into every sticker the bot makes.
  stickerPack: "KazeBot",
  stickerAuthor: "Kaze",

  // Max video length (seconds) accepted for animated stickers.
  maxStickerVideoSeconds: 10,

  // Points
  points: {
    tebakAngkaWin: 50,
    kuisWin: 30,
    suitWin: 10,
    slotJackpot: 100,
    tictactoeWin: 40,
  },
};
