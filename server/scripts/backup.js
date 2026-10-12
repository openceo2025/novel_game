// 手動バックアップ: npm run backup
import { db } from '../db.js';
import { createBackup, listBackups } from '../backup.js';

const dir = createBackup(db);
console.log(`バックアップを作成しました: ${dir}`);
console.log(`保存中のバックアップ: ${listBackups().length} 件`);
