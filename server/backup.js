import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/**
 * データベース（VACUUM INTO による整合性のあるコピー）と素材ファイルを
 * backups/<日時>/ に保存する。サーバー稼働中でも安全に実行できる。
 */
export function createBackup(db) {
  fs.mkdirSync(config.backupDir, { recursive: true });
  const dir = path.join(config.backupDir, stamp());
  fs.mkdirSync(dir, { recursive: true });
  const dbOut = path.join(dir, 'app.db').replace(/'/g, "''");
  db.exec(`VACUUM INTO '${dbOut}'`);
  if (fs.existsSync(config.storageDir)) fs.cpSync(config.storageDir, path.join(dir, 'storage'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'backup.json'), JSON.stringify({ createdAt: new Date().toISOString(), app: 'novel-game-studio' }, null, 2));
  pruneBackups();
  return dir;
}

export function listBackups() {
  if (!fs.existsSync(config.backupDir)) return [];
  return fs
    .readdirSync(config.backupDir)
    .filter((n) => /^\d{8}-\d{6}$/.test(n) && fs.existsSync(path.join(config.backupDir, n, 'app.db')))
    .sort()
    .reverse();
}

function pruneBackups() {
  const list = listBackups();
  for (const n of list.slice(Math.max(1, config.backupKeep))) fs.rmSync(path.join(config.backupDir, n), { recursive: true, force: true });
}

export function scheduleBackups(db) {
  if (config.backupIntervalHours <= 0) return;
  const ms = config.backupIntervalHours * 3600_000;
  const run = () => {
    try {
      const dir = createBackup(db);
      console.log(`[backup] created ${dir}`);
    } catch (e) {
      console.error('[backup] failed:', e);
    }
  };
  // 起動時、最新バックアップが間隔より古ければすぐ取得
  const latest = listBackups()[0];
  const latestTime = latest ? fs.statSync(path.join(config.backupDir, latest)).mtimeMs : 0;
  if (Date.now() - latestTime > ms) setTimeout(run, 10_000).unref();
  setInterval(run, ms).unref();
}
