import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import multer from 'multer';
import { config } from './config.js';
import { db } from './db.js';
import { loadUser, purgeExpiredSessions, requireUser } from './auth.js';
import { HttpError } from './util.js';
import { scheduleBackups, listBackups } from './backup.js';
import authRoutes from './routes/auth.js';
import projectRoutes from './routes/projects.js';
import contentRoutes from './routes/content.js';
import assetRoutes from './routes/assets.js';
import memberRoutes from './routes/members.js';
import publishRoutes from './routes/publish.js';
import bgmRoutes, { cleanupBgmJobs } from './routes/bgm.js';

const app = express();
app.disable('x-powered-by');
if (config.trustProxy) app.set('trust proxy', 1);

app.use(
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'img-src': ["'self'", 'data:', 'blob:'],
        'media-src': ["'self'", 'blob:'],
        'style-src': ["'self'", "'unsafe-inline'"],
        'upgrade-insecure-requests': config.secureCookies ? [] : null,
      },
    },
    crossOriginEmbedderPolicy: false,
    hsts: config.secureCookies,
  }),
);
app.use(cookieParser());
app.use(express.json({ limit: '4mb' }));
app.use(loadUser);

// CSRF対策: 状態を変更するAPIはカスタムヘッダー付きのリクエストのみ受け付ける
// （別サイトのフォームからは送れないため、SameSite Cookie と合わせて二重に防御）
app.use('/api', (req, _res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.get('X-Requested-With') !== 'novel-game-studio') return next(new HttpError(403, '不正なリクエストです'));
  next();
});

app.get('/api/health', (_req, res) => res.json({ ok: true }));
app.get('/api/system/backups', requireUser, (_req, res) => {
  const list = listBackups();
  res.json({ count: list.length, latest: list[0] ?? null, intervalHours: config.backupIntervalHours, keep: config.backupKeep });
});

app.use('/api', authRoutes);
app.use('/api', projectRoutes);
app.use('/api', contentRoutes);
app.use('/api', assetRoutes);
app.use('/api', memberRoutes);
app.use('/api', publishRoutes);
app.use('/api', bgmRoutes);
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'APIが見つかりません')));

// ビルド済みフロントエンドの配信（SPA）
const dist = path.join(config.root, 'web', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist, { index: false, maxAge: '1h', setHeaders: (res, p) => { if (p.includes(`${path.sep}assets${path.sep}`)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable'); } }));
  app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(dist, 'index.html')));
} else {
  app.get('/', (_req, res) => res.type('text').send('フロントエンドが未ビルドです。`npm run build` を実行するか、開発時は `npm run dev:web` を使用してください。'));
}

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, _next) => {
  if (err instanceof multer.MulterError) {
    const msg = err.code === 'LIMIT_FILE_SIZE' ? `ファイルサイズが上限を超えています（画像 ${config.maxImageMB}MB / 音声 ${config.maxAudioMB}MB まで）` : `アップロードエラー: ${err.message}`;
    return res.status(400).json({ error: msg });
  }
  if (err?.type === 'entity.too.large') return res.status(413).json({ error: 'データが大きすぎます' });
  if (err?.type === 'entity.parse.failed') return res.status(400).json({ error: 'リクエストの形式が不正です' });
  if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
  if (err?.status === 404 || err?.code === 'ENOENT') return res.status(404).json({ error: 'ファイルが見つかりません' });
  console.error(err);
  res.status(500).json({ error: 'サーバーでエラーが発生しました。時間をおいて再試行してください' });
});

purgeExpiredSessions();
setInterval(() => { purgeExpiredSessions(); cleanupBgmJobs(); }, 3600_000).unref();
scheduleBackups(db);

app.listen(config.port, config.host, () => {
  console.log(`Novel Game Studio: http://localhost:${config.port}`);
  console.log(`データ保存先: ${config.dataDir}`);
});
