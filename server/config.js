import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function int(name, def) {
  const v = parseInt(process.env[name] ?? '', 10);
  return Number.isFinite(v) ? v : def;
}
function bool(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(v.toLowerCase());
}

const dataDir = path.resolve(root, process.env.DATA_DIR || 'data');

export const config = {
  root,
  port: int('PORT', 3000),
  host: process.env.HOST || '0.0.0.0',
  // 公開URLを生成する際のベースURL（例: https://novel.example.com）。未設定時はリクエストのホストから推定
  publicBaseUrl: (process.env.PUBLIC_BASE_URL || '').replace(/\/$/, ''),
  dataDir,
  dbFile: path.join(dataDir, 'app.db'),
  storageDir: path.join(dataDir, 'storage'),
  tmpDir: path.join(dataDir, 'tmp'),
  backupDir: path.resolve(root, process.env.BACKUP_DIR || 'backups'),
  backupIntervalHours: int('BACKUP_INTERVAL_HOURS', 24),
  backupKeep: int('BACKUP_KEEP', 14),
  // 新規登録を誰でも可能にするか（false の場合、招待リンク経由のみ登録可。最初の1人目は常に登録可）
  allowSignup: bool('ALLOW_SIGNUP', true),
  // HTTPS配下で運用する場合は true（Cookie に Secure 属性を付与）
  secureCookies: bool('SECURE_COOKIES', process.env.NODE_ENV === 'production'),
  trustProxy: bool('TRUST_PROXY', false),
  sessionDays: int('SESSION_DAYS', 30),
  maxImageMB: int('MAX_IMAGE_MB', 10),
  maxAudioMB: int('MAX_AUDIO_MB', 30),
  maxImportMB: int('MAX_IMPORT_MB', 500),
  smtp: {
    host: process.env.SMTP_HOST || '',
    port: int('SMTP_PORT', 587),
    secure: bool('SMTP_SECURE', false),
    user: process.env.SMTP_USER || '',
    pass: process.env.SMTP_PASS || '',
    from: process.env.SMTP_FROM || '',
  },
  replicate: {
    token: process.env.REPLICATE_API_TOKEN || '',
    // MusicGen のモデルバージョン（Replicate の meta/musicgen）
    model: process.env.REPLICATE_MUSICGEN_MODEL || 'meta/musicgen',
    version: process.env.REPLICATE_MUSICGEN_VERSION || '',
  },
};
