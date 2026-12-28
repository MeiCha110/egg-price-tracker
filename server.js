import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sqlite3Module from 'sqlite3';

const sqlite3 = sqlite3Module.verbose();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const app = express();
const PORT = process.env.PORT || 3000;

// 解析 JSON 請求與提供 public 資料夾內的靜態網頁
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

// 初始化資料表；若為全新空資料庫，先寫入 4 筆預設蛋價資料方便展示變化
db.serialize(() => {
  db.run(`
    CREATE TABLE IF NOT EXISTS prices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      date TEXT NOT NULL,
      name TEXT NOT NULL,
      price REAL NOT NULL
    )
  `);

  db.get('SELECT COUNT(*) AS count FROM prices', (err, row) => {
    if (!err && row && row.count === 0) {
      const seedData = [
        ['2023-03-10', '白蛋（產地價／台斤）', 45.5],
        ['2024-06-15', '白蛋（產地價／台斤）', 28.5],
        ['2025-11-20', '白蛋（產地價／台斤）', 32.5],
        ['2026-12-20', '洗選白蛋（10入／盒）', 68]
      ];
      const stmt = db.prepare('INSERT INTO prices (date, name, price) VALUES (?, ?, ?)');
      seedData.forEach((item) => stmt.run(item[0], item[1], item[2]));
      stmt.finalize();
      console.log('已寫入 4 筆初始蛋價範例資料');
    }
  });
});

// 查詢物價紀錄（支援 ?keyword= 關鍵字篩選商品名稱或日期）
app.get('/api/prices', (req, res) => {
  const keyword = (req.query.keyword || '').trim();

  if (keyword) {
    const like = `%${keyword}%`;
    db.all(
      'SELECT id, date, name, price FROM prices WHERE name LIKE ? OR date LIKE ? ORDER BY date DESC, id DESC',
      [like, like],
      (err, rows) => {
        if (err) {
          return res.status(500).json({ error: '查詢資料庫失敗' });
        }
        res.json(rows);
      }
    );
  } else {
    db.all(
      'SELECT id, date, name, price FROM prices ORDER BY date DESC, id DESC',
      [],
      (err, rows) => {
        if (err) {
          return res.status(500).json({ error: '查詢資料庫失敗' });
        }
        res.json(rows);
      }
    );
  }
});

// 新增一筆物價紀錄
app.post('/api/prices', (req, res) => {
  const { date, name, price } = req.body;
  const cleanDate = (date || '').trim();
  const cleanName = (name || '').trim();
  const numericPrice = Number(price);

  if (!cleanDate || !cleanName || !Number.isFinite(numericPrice) || numericPrice <= 0) {
    return res.status(400).json({ error: '請填寫正確的日期、商品名稱與大於 0 的價格' });
  }

  db.run(
    'INSERT INTO prices (date, name, price) VALUES (?, ?, ?)',
    [cleanDate, cleanName, numericPrice],
    function (err) {
      if (err) {
        return res.status(500).json({ error: '寫入資料庫失敗' });
      }
      res.status(201).json({
        id: this.lastID,
        date: cleanDate,
        name: cleanName,
        price: numericPrice
      });
    }
  );
});

// 刪除一筆紀錄（方便測試時誤輸修正）
app.delete('/api/prices/:id', (req, res) => {
  db.run('DELETE FROM prices WHERE id = ?', [req.params.id], function (err) {
    if (err) {
      return res.status(500).json({ error: '刪除資料失敗' });
    }
    res.json({ deleted: this.changes });
  });
});

app.listen(PORT, () => {
  console.log(`台灣蛋價觀測站啟動成功：http://localhost:${PORT}`);
});
