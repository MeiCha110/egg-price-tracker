const express = require('express');
const fs = require('fs');
const path = require('path');
const sqlite3 = require('sqlite3').verbose();

const app = express();
const PORT = process.env.PORT || 3000;
const MOA_API_URL = 'https://data.moa.gov.tw/Service/OpenData/FromM/PoultryTransBoiledChickenData.aspx';
const PRODUCT_NAME = '雞蛋（產地價／台斤）';

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// 資料庫路徑：本機存在專案資料夾，若部署到 Azure 則存在持久化的 /home/data
const isAzure = !!process.env.WEBSITE_SITE_NAME;
const dataDir = isAzure ? '/home/data' : __dirname;
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

const dbPath = path.join(dataDir, 'data.db');
const db = new sqlite3.Database(dbPath, (err) => {
  if (err) {
    console.error('無法開啟 SQLite 資料庫:', err.message);
  } else {
    console.log('已連線至 SQLite 資料庫:', dbPath);
  }
});

// 將 2026/12/27 格式統一轉成 2026-12-27
function normalizeDate(raw) {
  return String(raw || '').trim().replaceAll('/', '-');
}

// 寫入一筆（若同日期同商品已存在則跳過，避免重複）
function insertIfNotExists(date, name, price) {
  return new Promise((resolve, reject) => {
    db.get(
      'SELECT id FROM prices WHERE date = ? AND name = ?',
      [date, name],
      (err, row) => {
        if (err) return reject(err);
        if (row) return resolve(false);

        db.run(
          'INSERT INTO prices (date, name, price) VALUES (?, ?, ?)',
          [date, name, price],
          (insertErr) => {
            if (insertErr) return reject(insertErr);
            resolve(true);
          }
        );
      }
    );
  });
}

// 從農業部 Open Data JSON 同步最新蛋價（預設取最新 30 筆）
async function syncFromMoa(limit = 30) {
  const res = await fetch(MOA_API_URL);
  if (!res.ok) {
    throw new Error(`農業部 API 回應異常（HTTP ${res.status}）`);
  }

  const data = await res.json();
  if (!Array.isArray(data)) {
    throw new Error('農業部 API 回傳格式非預期陣列');
  }

  const recentRows = data.slice(0, limit);
  let added = 0;

  for (const item of recentRows) {
    const rawDate = item['日期'];
    const rawPrice = item['雞蛋(產地)'] ?? item['雞蛋(產地價)'] ?? item['雞蛋(產地價)(元/台斤)'];
    const date = normalizeDate(rawDate);
    const price = Number(rawPrice);

    if (!date || !Number.isFinite(price) || price <= 0) {
      continue;
    }

    const inserted = await insertIfNotExists(date, PRODUCT_NAME, price);
    if (inserted) added++;
  }

  return { checked: recentRows.length, added };
}

// 初始化資料表；若資料庫為空，啟動時自動同步農業部資料
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL
    )
  `, () => {
    db.get('SELECT COUNT(*) AS count FROM prices', async (err, row) => {
      if (err || !row || row.count > 0) return;

      try {
        const result = await syncFromMoa(30);
        console.log(`已從農業部 Open Data 同步完成：新增 ${result.added} 筆真實蛋價`);
      } catch (syncErr) {
        console.error('啟動自動同步農業部資料失敗，請稍後在網頁按「同步」按鈕:', syncErr.message);
      }
    });
  });
});

// API：查詢物價紀錄（支援 ?keyword=）
app.get('/api/prices', (req, res) => {
  const keyword = (req.query.keyword || '').trim();

  if (keyword) {
    const like = `%${keyword}%`;
    db.all(
      'SELECT id, date, name, price FROM prices WHERE name LIKE ? OR date LIKE ? ORDER BY date DESC, id DESC',
      [like, like],
      (err, rows) => {
        if (err) return res.status(500).json({ error: '查詢資料庫失敗' });
        res.json(rows);
      }
    );
  } else {
    db.all(
      'SELECT id, date, name, price FROM prices ORDER BY date DESC, id DESC',
      [],
      (err, rows) => {
        if (err) return res.status(500).json({ error: '查詢資料庫失敗' });
        res.json(rows);
      }
    );
  }
});

// API：新增一筆物價紀錄
app.post('/api/prices', (req, res) => {
  const { date, name, price } = req.body;
  const cleanDate = normalizeDate(date);
  const cleanName = String(name || '').trim();
  const numericPrice = Number(price);

  if (!cleanDate || !cleanName || !Number.isFinite(numericPrice) || numericPrice <= 0) {
    return res.status(400).json({ error: '請填寫正確的日期、商品名稱與大於 0 的價格' });
  }

  db.run(
    'INSERT INTO prices (date, name, price) VALUES (?, ?, ?)',
    [cleanDate, cleanName, numericPrice],
    function (err) {
      if (err) return res.status(500).json({ error: '寫入資料庫失敗' });
      res.status(201).json({
        id: this.lastID,
        date: cleanDate,
        name: cleanName,
        price: numericPrice
      });
    }
  );
});

// API：手動觸發同步農業部最新蛋價
app.post('/api/sync', async (req, res) => {
  try {
    const result = await syncFromMoa(30);
    res.json({
      message: `同步完成：檢查最新 ${result.checked} 筆，新增 ${result.added} 筆`,
      ...result
    });
  } catch (err) {
    res.status(502).json({ error: `同步失敗：${err.message}` });
  }
});

// API：刪除一筆紀錄
app.delete('/api/prices/:id', (req, res) => {
  db.run('DELETE FROM prices WHERE id = ?', [req.params.id], function (err) {
    if (err) return res.status(500).json({ error: '刪除資料失敗' });
    res.json({ deleted: this.changes });
  });
});

app.listen(PORT, () => {
  console.log(`台灣蛋價觀測站啟動成功：http://localhost:${PORT}`);
});
