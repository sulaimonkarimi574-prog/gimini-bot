import express from 'express';
import pino from 'pino';
import baileys, { useMultiFileAuthState, DisconnectReason, downloadMediaMessage } from '@whiskeysockets/baileys';
const makeWASocket =
baileys.default || baileys;
const app = express();
app.get('/', (req, res) => res.send('Bot is alive'));
app.listen(process.env.PORT || 3000, () => console.log('Web server started'));

const KEY = process.env.GEMINI_API_KEY;
const PHONE = (process.env.PHONE_NUMBER || '').replace(/\D/g, '');
let enabled = true;

async function askGemini(parts) {
  const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent?key=${KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: 'You are a friendly assistant. Always reply in the same language as the user. If the user writes Tajik or Persian, reply in that language. Be short, clear and helpful.' }] },
      contents: [{ parts }]
    })
  });
  const data = await r.json();
  if (!r.ok) { console.log('Gemini error', JSON.stringify(data)); return 'Бубахш, ҳоло ҷавоб дода наметавонам. 🙏'; }
  return data.candidates?.[0]?.content?.parts?.map(p => p.text || '').join('') || '...';
}

async function start() {
  const { state, saveCreds } = await useMultiFileAuthState('auth');
  const sock = makeWASocket({ auth: state, logger: pino({ level: 'silent' }), markOnlineOnConnect: false });
  sock.ev.on('creds.update', saveCreds);

  if (!sock.authState.creds.registered && PHONE) {
    setTimeout(async () => {
      try { console.log('PAIRING CODE:', await sock.requestPairingCode(PHONE)); }
      catch (e) { console.log('Pairing error', e.message); }
    }, 3000);
  }

  sock.ev.on('connection.update', ({ connection, lastDisconnect }) => {
    if (connection === 'open') console.log('BOT CONNECTED ✅');
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      console.log('Closed', code);
      if (code !== DisconnectReason.loggedOut) start();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (type === 'append' && !messages[0]?.key?.fromMe) return;
    const msg = messages[0];
    const jid = msg.key.remoteJid;
    if (!jid || jid.endsWith('@g.us') || jid === 'status@broadcast') return;
    const m = msg.message;
    if (!m) return;
    const text = m.conversation || m.extendedTextMessage?.text || m.imageMessage?.caption || '';

    if (msg.key.fromMe) {
      if (text.trim() === '.off') { enabled = false; console.log('Bot OFF'); }
      if (text.trim() === '.on') { enabled = true; console.log('Bot ON'); }
      return;
    }
    if (!enabled) return;

    try {
      await sock.sendPresenceUpdate('composing', jid);
      let reply;
      const media = m.imageMessage || m.audioMessage;
      if (media) {
        const buf = await downloadMediaMessage(msg, 'buffer', {});
        const mime = media.mimetype || (m.imageMessage ? 'image/jpeg' : 'audio/ogg');
        const prompt = text || (m.imageMessage ? 'Ин суратро фаҳмон' : 'Гӯш кун ва ҷавоб деҳ');
        reply = await askGemini([{ text: prompt }, { inlineData: { mimeType: mime, data: buf.toString('base64') } }]);
      } else if (text) {
        reply = await askGemini([{ text: (memory.get(jid) || '') + '\nКорбар: ' + text }]); memory.set(jid, ((memory.get(jid) || '') + '\nКорбар: ' + text + '\nТу: ' + reply).slice(-4000));
      } else return;
      await sock.sendMessage(jid, { text: reply }, { quoted: msg });
    } catch (e) { console.log('Error', e.message); }
  });
}
const memory = new Map();
start();
start();
