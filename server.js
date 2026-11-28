/**
 * Telegram Rewarded Ad Mini App - Production Backend
 * Pure Node.js (Zero external dependencies required)
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const url = require('url');

const PORT = process.env.PORT || 3000;
const CONFIG_PATH = path.join(__dirname, 'config.json');
const DB_PATH = path.join(__dirname, 'data', 'db.json');
const WITHDRAWALS_PATH = path.join(__dirname, 'data', 'withdrawals.json');
const PUBLIC_DIR = path.join(__dirname, 'public');

// Load or initialize DB
function loadJSON(filePath, defaultData) {
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {
    console.error(`Error reading ${filePath}:`, e.message);
  }
  return defaultData;
}

function saveJSON(filePath, data) {
  try {
    fs.writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error(`Error writing ${filePath}:`, e.message);
  }
}

let config = loadJSON(CONFIG_PATH, {
  appName: "AdRewards Mini App",
  botUsername: "AdRewardEarn_Bot",
  botToken: "",
  adsgramBlockId: "YOUR_ADSGRAM_BLOCK_ID",
  rewardModel: {
    rewardPerAdRupees: 0.10,
    rewardPerAdCoins: 100,
    coinsToRupeesRate: 0.001,
    referralBonusRupees: 1.00,
    referralBonusCoins: 1000,
    dailyBonusRupees: 0.50,
    minWithdrawalRupees: 50,
    requiredReferrals: 10,
    adCooldownSeconds: 15
  }
});

let db = loadJSON(DB_PATH, { users: {}, referrals: {} });
let withdrawals = loadJSON(WITHDRAWALS_PATH, { pending: [], completed: [] });

// MIME types
const MIME_TYPES = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon'
};

// Helper to send JSON responses
function sendJSON(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

// Request Handler
const server = http.createServer((req, res) => {
  const parsedUrl = url.parse(req.url, true);
  const pathname = parsedUrl.pathname;

  // Handle CORS preflight
  if (req.method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    res.end();
    return;
  }

  // API ROUTES
  if (pathname === '/api/config' && req.method === 'GET') {
    return sendJSON(res, 200, {
      botUsername: config.botUsername,
      adsgramBlockId: config.adsgramBlockId,
      monetagSmartLinkUrl: config.monetagSmartLinkUrl,
      rewardModel: config.rewardModel,
      sponsorChannels: config.sponsorChannels,
      cpaOffers: config.cpaOffers
    });
  }

  // User sync
  if (pathname === '/api/user/sync' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const userId = payload.userId;
        if (!userId) return sendJSON(res, 400, { error: 'userId required' });

        if (!db.users[userId]) {
          db.users[userId] = {
            userId: userId,
            name: payload.name || 'Telegram User',
            coins: 500, // Starter bonus
            adsWatched: 0,
            referrals: 0,
            createdAt: new Date().toISOString(),
            lastAdTime: 0
          };

          // Check if referred by someone
          if (payload.referredBy && db.users[payload.referredBy]) {
            db.users[payload.referredBy].referrals = (db.users[payload.referredBy].referrals || 0) + 1;
            db.users[payload.referredBy].coins += config.rewardModel.referralBonusCoins;
            if (!db.referrals[payload.referredBy]) db.referrals[payload.referredBy] = [];
            db.referrals[payload.referredBy].push({
              friendId: userId,
              name: payload.name || 'User',
              joinedAt: new Date().toISOString()
            });
          }
          saveJSON(DB_PATH, db);
        }

        return sendJSON(res, 200, { success: true, user: db.users[userId] });
      } catch (err) {
        return sendJSON(res, 500, { error: err.message });
      }
    });
    return;
  }

  // Complete ad reward
  if (pathname === '/api/ads/complete' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const userId = payload.userId;
        const now = Date.now();

        if (!db.users[userId]) return sendJSON(res, 404, { error: 'User not found' });

        // Anti-Cheat: verify cooldown
        const lastAd = db.users[userId].lastAdTime || 0;
        const minGap = (config.rewardModel.adCooldownSeconds - 2) * 1000;
        if (now - lastAd < minGap) {
          return sendJSON(res, 429, { error: 'Ad cooldown active. Please wait.' });
        }

        db.users[userId].coins += config.rewardModel.rewardPerAdCoins;
        db.users[userId].adsWatched += 1;
        db.users[userId].lastAdTime = now;
        saveJSON(DB_PATH, db);

        return sendJSON(res, 200, {
          success: true,
          addedCoins: config.rewardModel.rewardPerAdCoins,
          currentCoins: db.users[userId].coins
        });
      } catch (err) {
        return sendJSON(res, 500, { error: err.message });
      }
    });
    return;
  }

  // Submit UPI withdrawal
  if (pathname === '/api/withdraw' && req.method === 'POST') {
    let body = '';
    req.on('data', chunk => body += chunk);
    req.on('end', () => {
      try {
        const payload = JSON.parse(body);
        const { userId, upiId, amountRupees } = payload;

        if (!db.users[userId]) return sendJSON(res, 404, { error: 'User not found' });
        const user = db.users[userId];

        // Validate Referral threshold
        if (user.referrals < config.rewardModel.requiredReferrals) {
          return sendJSON(res, 400, {
            error: `Referral requirement not met. Need ${config.rewardModel.requiredReferrals} active referrals.`
          });
        }

        // Validate balance
        const requiredCoins = amountRupees / config.rewardModel.coinsToRupeesRate;
        if (user.coins < requiredCoins) {
          return sendJSON(res, 400, { error: 'Insufficient coin balance.' });
        }

        // Deduct balance and queue payout
        user.coins -= requiredCoins;
        saveJSON(DB_PATH, db);

        const record = {
          txId: 'TXN_' + Date.now().toString().slice(-8),
          userId: userId,
          userName: user.name,
          upiId: upiId,
          amountRupees: amountRupees,
          coinsDeducted: requiredCoins,
          status: 'PENDING_APPROVAL',
          requestedAt: new Date().toISOString()
        };

        withdrawals.pending.unshift(record);
        saveJSON(WITHDRAWALS_PATH, withdrawals);

        return sendJSON(res, 200, { success: true, record });
      } catch (err) {
        return sendJSON(res, 500, { error: err.message });
      }
    });
    return;
  }

  // Admin view of pending withdrawals
  if (pathname === '/api/admin/withdrawals' && req.method === 'GET') {
    return sendJSON(res, 200, withdrawals);
  }

  // Admin live analytics & traffic stats
  if (pathname === '/api/admin/stats' && req.method === 'GET') {
    const userKeys = Object.keys(db.users || {});
    let totalAds = 0;
    let totalRefs = 0;
    let activeToday = 0;
    const now = Date.now();
    const oneDayAgo = now - 24 * 60 * 60 * 1000;

    userKeys.forEach(k => {
      const u = db.users[k];
      totalAds += (u.adsWatched || 0);
      totalRefs += (u.referrals || 0);
      if (u.lastAdTime && u.lastAdTime > oneDayAgo) {
        activeToday++;
      }
    });

    const pendingCount = (withdrawals.pending || []).length;
    const pendingAmount = (withdrawals.pending || []).reduce((acc, w) => acc + (w.amountRupees || 0), 0);
    const estRevenue = Math.round(totalAds * 0.12 + totalRefs * 2);

    return sendJSON(res, 200, {
      totalMembers: userKeys.length || 1,
      activeToday: activeToday || 1,
      totalAdsWatched: totalAds,
      totalTasksDone: 0,
      totalReferrals: totalRefs,
      pendingWithdrawalsCount: pendingCount,
      pendingWithdrawalsAmount: pendingAmount,
      estimatedRevenue: estRevenue
    });
  }

  // SERVE STATIC FILES
  let filePath = path.join(PUBLIC_DIR, pathname === '/' ? 'index.html' : pathname);
  if (!fs.existsSync(filePath)) {
    filePath = path.join(__dirname, pathname === '/' ? 'index.html' : pathname);
  }
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      if (err.code === 'ENOENT') {
        res.writeHead(404, { 'Content-Type': 'text/plain' });
        res.end('404 Not Found');
      } else {
        res.writeHead(500, { 'Content-Type': 'text/plain' });
        res.end('500 Server Error: ' + err.code);
      }
    } else {
      res.writeHead(200, { 'Content-Type': contentType });
      res.end(content, 'utf-8');
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`\n======================================================`);
  console.log(`🚀 Telegram Ad Reward Mini App Server Running!`);
  console.log(`👉 Local URL: http://localhost:${PORT}`);
  console.log(`👉 Config: ${CONFIG_PATH}`);
  console.log(`======================================================\n`);
});
