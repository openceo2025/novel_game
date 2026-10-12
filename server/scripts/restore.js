// バックアップからの復元: npm run restore -- <バックアップ名 | latest>
// ※ 必ずサーバーを停止してから実行してください。
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { listBackups } from '../backup.js';

const arg = process.argv[2];
const list = listBackups();
if (!arg) {
  console.log('使い方: npm run restore -- <バックアップ名 | latest>\n');
  console.log('利用可能なバックアップ:');
  for (const n of list) console.log(`  ${n}`);
  if (!list.length) console.log('  (なし)');
  process.exit(0);
}
const name = arg === 'latest' ? list[0] : arg;
const src = name && path.join(config.backupDir, name);
if (!src || !fs.existsSync(path.join(src, 'app.db'))) {
  console.error(`バックアップが見つかりません: ${arg}`);
  process.exit(1);
}

// 現在のデータは念のため退避してから置き換える
const t = new Date().toISOString().replace(/[:.]/g, '-');
const aside = path.join(config.dataDir, `before-restore-${t}`);
fs.mkdirSync(aside, { recursive: true });
for (const f of ['app.db', 'app.db-wal', 'app.db-shm']) {
  const p = path.join(config.dataDir, f);
  if (fs.existsSync(p)) fs.renameSync(p, path.join(aside, f));
}
if (fs.existsSync(config.storageDir)) fs.renameSync(config.storageDir, path.join(aside, 'storage'));

fs.copyFileSync(path.join(src, 'app.db'), config.dbFile);
if (fs.existsSync(path.join(src, 'storage'))) fs.cpSync(path.join(src, 'storage'), config.storageDir, { recursive: true });
else fs.mkdirSync(config.storageDir, { recursive: true });

console.log(`復元しました: ${name}`);
console.log(`復元前のデータは ${aside} に退避しています。問題がなければ削除して構いません。`);
