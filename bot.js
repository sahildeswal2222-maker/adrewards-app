/**
 * Telegram Bot for AdRewards Mini App
 * Pure Node.js (Zero external dependencies)
 */
const https = require('https');
const fs = require('fs');
const path = require('path');

const CONFIG_PATH = path.join(__dirname, 'config.json');
let config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));

const BOT_TOKEN = config.botToken || process.env.BOT_TOKEN;
const WEB_APP_URL = process.env.WEB_APP_URL || "https://your-domain-or-tunnel.ngrok-free.app";

if (!BOT_TOKEN) {
  console.log("ℹ️  BOT_TOKEN is not set in config.json. To enable Telegram bot commands, put your token from @BotFather.");
  process.exit(0);
}

function tgRequest(method, data) {
  return new Promise((resolve, reject) => {
    const postData = JSON.stringify(data);
    const options = {
      hostname: 'api.telegram.org',
      port: 443,
      path: `/bot${BOT_TOKEN}/${method}`,
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(postData)
      }
    };

    const req = https.request(options, (res) => {
      let body = '';
      res.on('data', chunk => body += chunk);
      res.on('end', () => {
        try {
          resolve(JSON.parse(body));
        } catch (e) {
          reject(e);
        }
      });
    });

    req.on('error', reject);
    req.write(postData);
    req.end();
  });
}

let offset = 0;
async function pollUpdates() {
  try {
    const res = await tgRequest('getUpdates', { offset, timeout: 30 });
    if (res.ok && res.result) {
      for (const update of res.result) {
        offset = update.update_id + 1;
        if (update.message && update.message.text) {
          await handleMessage(update.message);
        }
      }
    }
  } catch (err) {
    console.error("Polling error:", err.message);
    await new Promise(r => setTimeout(r, 3000));
  }
  setImmediate(pollUpdates);
}

async function handleMessage(msg) {
  const chatId = msg.chat.id;
  const text = msg.text || '';
  const from = msg.from;

  if (text.startsWith('/start')) {
    const parts = text.split(' ');
    let refUser = null;
    if (parts.length > 1 && parts[1].startsWith('ref_')) {
      refUser = parts[1].replace('ref_', '');
    }

    const appUrl = `${WEB_APP_URL}?ref=${refUser || ''}`;

    const welcomeText = `👋 Hello, *${from.first_name}*!\n\n` +
      `💰 Welcome to *${config.appName}*!\n\n` +
      `📺 Watch short 15s sponsor video ads\n` +
      `🎁 Earn real Coins for every ad watched\n` +
      `👥 Refer 10 friends to unlock instant UPI payouts\n` +
      `💸 Withdraw real cash directly to PhonePe, Google Pay, or Paytm!\n\n` +
      `👇 Tap the button below to launch the Mini App:`;

    await tgRequest('sendMessage', {
      chat_id: chatId,
      text: welcomeText,
      parse_mode: 'Markdown',
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "🚀 Open AdRewards App",
              web_app: { url: appUrl }
            }
          ],
          [
            {
              text: "👥 Invite Friends",
              switch_inline_query: `Join AdRewards and earn real cash: ${appUrl}`
            }
          ]
        ]
      }
    });
    return;
  }

  // /stats or /admin command for owner
  if (text === '/stats' || text === '/admin') {
    const DB_PATH = path.join(__dirname, 'data', 'db.json');
    const WITHDRAWALS_PATH = path.join(__dirname, 'data', 'withdrawals.json');

    let db = { users: {} };
    let withdrawals = { pending: [] };
    try {
      if (fs.existsSync(DB_PATH)) db = JSON.parse(fs.readFileSync(DB_PATH, 'utf8'));
      if (fs.existsSync(WITHDRAWALS_PATH)) withdrawals = JSON.parse(fs.readFileSync(WITHDRAWALS_PATH, 'utf8'));
    } catch(e){}

    const users = Object.keys(db.users || {});
    let totalAds = 0;
    let totalRefs = 0;
    let activeToday = 0;
    const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;

    users.forEach(k => {
      const u = db.users[k];
      totalAds += (u.adsWatched || 0);
      totalRefs += (u.referrals || 0);
      if (u.lastAdTime && u.lastAdTime > oneDayAgo) activeToday++;
    });

    const pendingCount = (withdrawals.pending || []).length;
    const pendingAmount = (withdrawals.pending || []).reduce((acc, w) => acc + (w.amountRupees || 0), 0);

    const statsMsg = `📊 *BOT LIVE TRAFFIC & MEMBER REPORT*\n\n` +
      `👥 *Total Members Added:* ${users.length}\n` +
      `🔥 *Active Users Today:* ${activeToday}\n` +
      `📺 *Total Ads Watched:* ${totalAds}\n` +
      `🔗 *Total Referrals Tracked:* ${totalRefs}\n` +
      `💸 *Pending Withdrawals:* ${pendingCount} Requests (₹${pendingAmount})\n\n` +
      `_Updated real-time from server database._`;

    await tgRequest('sendMessage', {
      chat_id: chatId,
      text: statsMsg,
      parse_mode: 'Markdown'
    });
    return;
  }
}

console.log(`🤖 Telegram Bot Polling started for @${config.botUsername}...`);
pollUpdates();
