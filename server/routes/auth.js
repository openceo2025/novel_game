import { Router } from 'express';
import { config } from '../config.js';
import { get, run, newId, now, tx } from '../db.js';
import { hashPassword, verifyPassword, createSession, destroySession, publicUser, sha256, requireUser } from '../auth.js';
import { h, bad, HttpError, requireStr, isEmail, rateLimiter, str } from '../util.js';
import { acceptInvite } from './members.js';
import { mailEnabled } from '../mailer.js';
import { providers as bgmProviders } from '../bgm/index.js';

const r = Router();
const limitAuth = rateLimiter({ windowMs: 15 * 60_000, max: 30 });

r.get('/config', (req, res) => {
  const userCount = get('SELECT COUNT(*) c FROM users').c;
  res.json({
    allowSignup: config.allowSignup || userCount === 0,
    mailEnabled: mailEnabled(),
    maxImageMB: config.maxImageMB,
    maxAudioMB: config.maxAudioMB,
    bgmProviders: bgmProviders().map(({ id, label, available, note, terms }) => ({ id, label, available, note, terms })),
  });
});

r.get('/auth/me', (req, res) => res.json({ user: publicUser(req.user) }));

r.post('/auth/register', h((req, res) => {
  limitAuth(`reg:${req.ip}`);
  const email = requireStr(req.body.email, 'メールアドレス', 200).toLowerCase();
  const name = requireStr(req.body.name, '表示名', 50);
  const password = str(req.body.password, 200);
  const inviteToken = str(req.body.inviteToken, 200);
  if (!isEmail(email)) throw bad('メールアドレスの形式が正しくありません');
  if (password.length < 8) throw bad('パスワードは8文字以上にしてください');

  const userCount = get('SELECT COUNT(*) c FROM users').c;
  let invite = null;
  if (inviteToken) {
    invite = get('SELECT * FROM invites WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?', sha256(inviteToken), now());
    if (!invite) throw bad('招待リンクが無効か、期限切れです');
  }
  if (!config.allowSignup && userCount > 0 && !invite) {
    throw new HttpError(403, '現在、新規登録は招待されたユーザーのみ可能です');
  }
  if (get('SELECT 1 FROM users WHERE email = ?', email)) throw bad('このメールアドレスは既に登録されています');

  const id = newId();
  tx(() => {
    run('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?,?,?,?,?)', id, email, name, hashPassword(password), now());
    if (invite) acceptInvite(invite, { id, email, name });
  });
  createSession(res, id);
  res.json({ user: { id, email, name }, projectId: invite?.project_id ?? null });
}));

r.post('/auth/login', h((req, res) => {
  const email = str(req.body.email, 200).trim().toLowerCase();
  limitAuth(`login:${req.ip}`);
  limitAuth(`login:${email}`);
  const u = get('SELECT * FROM users WHERE email = ?', email);
  if (!u || !verifyPassword(str(req.body.password, 200), u.password_hash)) {
    throw new HttpError(401, 'メールアドレスまたはパスワードが正しくありません');
  }
  createSession(res, u.id);
  res.json({ user: publicUser(u) });
}));

r.post('/auth/logout', (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});

r.patch('/auth/me', requireUser, h((req, res) => {
  const name = requireStr(req.body.name, '表示名', 50);
  run('UPDATE users SET name = ? WHERE id = ?', name, req.user.id);
  res.json({ user: { ...req.user, name } });
}));

r.post('/auth/password', requireUser, h((req, res) => {
  limitAuth(`pw:${req.user.id}`);
  const u = get('SELECT * FROM users WHERE id = ?', req.user.id);
  if (!verifyPassword(str(req.body.current, 200), u.password_hash)) throw bad('現在のパスワードが正しくありません');
  const next = str(req.body.next, 200);
  if (next.length < 8) throw bad('パスワードは8文字以上にしてください');
  tx(() => {
    run('UPDATE users SET password_hash = ? WHERE id = ?', hashPassword(next), u.id);
    run('DELETE FROM sessions WHERE user_id = ?', u.id);
  });
  createSession(res, u.id);
  res.json({ ok: true });
}));

export default r;
