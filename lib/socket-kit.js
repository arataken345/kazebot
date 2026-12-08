'use strict';
// Socket support kit — the production plumbing Baileys expects the app to
// provide (see baileys.wiki "Socket config" / "Troubleshooting"):
//  - a message store + getMessage source, so WhatsApp retries and poll-vote
//    decryption can find the original message again;
//  - a msgRetryCounterCache (CacheStore interface) so retries cannot loop;
//  - a group-metadata cache, so sending to a group does not trigger a live
//    metadata request to WhatsApp for every single message;
//  - a reconnect delay schedule (exponential backoff + jitter).

function createMessageStore(maxEntries = 500) {
  const map = new Map();
  const keyOf = (remoteJid, id) => `${remoteJid}|${id}`;
  return {
    put(waMsg) {
      const k = waMsg && waMsg.key;
      if (!k || !k.id || !k.remoteJid || !waMsg.message) return;
      const key = keyOf(k.remoteJid, k.id);
      if (map.has(key)) map.delete(key);
      map.set(key, waMsg.message);
      while (map.size > maxEntries) map.delete(map.keys().next().value);
    },
    // Baileys getMessage signature: (key) => proto.IMessage | undefined.
    // Must return undefined (never an empty placeholder) when unknown.
    get(key) {
      if (!key || !key.id || !key.remoteJid) return undefined;
      return map.get(keyOf(key.remoteJid, key.id));
    },
    getById(remoteJid, id) {
      return map.get(keyOf(remoteJid, id));
    },
    get size() { return map.size; },
  };
}

function createRetryCache(ttlMs = 5 * 60 * 1000) {
  const map = new Map(); // key -> { value, exp }
  const alive = (e) => e && e.exp > Date.now();
  return {
    async get(key) {
      const e = map.get(key);
      if (!alive(e)) { if (e) map.delete(key); return undefined; }
      return e.value;
    },
    async set(key, value) { map.set(key, { value, exp: Date.now() + ttlMs }); },
    async del(key) { map.delete(key); },
    async flushAll() { map.clear(); },
  };
}

function createGroupMetadataCache() {
  const map = new Map();
  return {
    get: (jid) => map.get(jid),
    set: (jid, meta) => { if (jid && meta) map.set(jid, meta); },
    del: (jid) => map.delete(jid),
    get size() { return map.size; },
  };
}

// attempt is 1-based: ~1-2s, 2-3s, 4-5s, 8-9s, 16-17s, then capped ~30s.
function reconnectDelayMs(attempt) {
  const base = Math.min(30_000, 1000 * 2 ** Math.max(0, attempt - 1));
  return base + Math.floor(Math.random() * 1000);
}

module.exports = { createMessageStore, createRetryCache, createGroupMetadataCache, reconnectDelayMs };
