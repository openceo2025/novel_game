import { Router } from 'express';
import { config } from '../config.js';
import { get, all, run, newId, now, tx } from '../db.js';
import { requireUser, sha256, randomToken } from '../auth.js';
import { requireRole, getOwned, ROLES, ROLE_LABELS } from '../permissions.js';
import { h, bad, str, isEmail, HttpError, rateLimiter } from '../util.js';
import { logActivity } from '../history.js';
import { sendMail, mailEnabled } from '../mailer.js';

const r = Router();
const limitInvite = rateLimiter({ windowMs: 60 * 60_000, max: 60 });

export function baseUrl(req) {
  return config.publicBaseUrl || `${req.protocol}://${req.get('host')}`;
}

/** 招待を受諾してメンバーに追加する（tx内で呼ぶ） */
export function acceptInvite(invite, user) {
  if (invite.email.toLowerCase() !== user.email.toLowerCase()) {
    throw new HttpError(403, `この招待は ${invite.email} 宛てです。招待されたメールアドレスのアカウントでログインしてください`);
  }
  const existing = get('SELECT role FROM members WHERE project_id = ? AND user_id = ?', invite.project_id, user.id);
  if (!existing) {
    run('INSERT INTO members (project_id, user_id, role, created_at) VALUES (?,?,?,?)', invite.project_id, user.id, invite.role, now());
  } else if (ROLES[invite.role] > ROLES[existing.role]) {
    run('UPDATE members SET role = ? WHERE project_id = ? AND user_id = ?', invite.role, invite.project_id, user.id);
  }
  run('UPDATE invites SET accepted_at = ?, accepted_by = ? WHERE id = ?', now(), user.id, invite.id);
  logActivity(invite.project_id, user.id, '招待を受諾して参加', 'member', user.id, user.name, ROLE_LABELS[invite.role]);
}

function inviteOut(i) {
  return { id: i.id, email: i.email, role: i.role, roleLabel: ROLE_LABELS[i.role], createdAt: i.created_at, expiresAt: i.expires_at, invitedByName: i.invited_by_name };
}

r.get('/projects/:pid/members', requireRole('viewer'), (req, res) => {
  const pid = req.project.id;
  const members = all(
    'SELECT u.id, u.name, u.email, m.role, m.created_at FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? ORDER BY m.created_at',
    pid,
  ).map((m) => ({ ...m, roleLabel: ROLE_LABELS[m.role], email: req.role === 'admin' || m.id === req.user.id ? m.email : undefined }));
  const invites = req.role === 'admin'
    ? all(
        `SELECT i.*, u.name invited_by_name FROM invites i LEFT JOIN users u ON u.id = i.invited_by
         WHERE i.project_id = ? AND i.accepted_at IS NULL AND i.expires_at > ? ORDER BY i.created_at DESC`,
        pid, now(),
      ).map(inviteOut)
    : [];
  res.json({ members, invites, mailEnabled: mailEnabled() });
});

r.post('/projects/:pid/invites', requireRole('admin'), h(async (req, res) => {
  limitInvite(req.user.id);
  const pid = req.project.id;
  const email = str(req.body.email, 200).trim().toLowerCase();
  const role = str(req.body.role, 20);
  if (!isEmail(email)) throw bad('メールアドレスの形式が正しくありません');
  if (!ROLES[role]) throw bad('権限が不正です');
  const already = get('SELECT 1 FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND u.email = ?', pid, email);
  if (already) throw bad('このユーザーは既にメンバーです。権限を変更する場合はメンバー一覧から変更してください');
  const token = randomToken();
  const id = newId();
  const t = now();
  tx(() => {
    // 同じ宛先への未使用の招待は置き換える
    run('DELETE FROM invites WHERE project_id = ? AND email = ? AND accepted_at IS NULL', pid, email);
    run(
      'INSERT INTO invites (id, project_id, email, role, token_hash, invited_by, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?)',
      id, pid, email, role, sha256(token), req.user.id, t, t + 7 * 86400_000,
    );
    logActivity(pid, req.user.id, 'メンバーを招待', 'invite', id, email, ROLE_LABELS[role]);
  });
  const link = `${baseUrl(req)}/invite/${token}`;
  const mail = await sendMail({
    to: email,
    subject: `「${req.project.title}」の制作メンバーに招待されました`,
    text: `${req.user.name} さんから、ノベルゲーム「${req.project.title}」の${ROLE_LABELS[role]}として招待されました。\n\n以下のリンクから参加してください（7日間有効）:\n${link}\n\n心当たりがない場合はこのメールを破棄してください。`,
  });
  // 招待リンクはこのレスポンスでのみ返す（DBにはハッシュのみ保存）
  res.json({ invite: inviteOut(get('SELECT * FROM invites WHERE id = ?', id)), link, mail });
}));

r.delete('/projects/:pid/invites/:id', requireRole('admin'), h((req, res) => {
  const inv = getOwned('invites', req.params.id, req.project.id);
  run('DELETE FROM invites WHERE id = ?', inv.id);
  logActivity(req.project.id, req.user.id, '招待を取り消し', 'invite', inv.id, inv.email);
  res.json({ ok: true });
}));

function adminCount(pid) {
  return get("SELECT COUNT(*) c FROM members WHERE project_id = ? AND role = 'admin'", pid).c;
}

r.patch('/projects/:pid/members/:uid', requireRole('admin'), h((req, res) => {
  const pid = req.project.id;
  const role = str(req.body.role, 20);
  if (!ROLES[role]) throw bad('権限が不正です');
  const m = get('SELECT m.role, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND m.user_id = ?', pid, req.params.uid);
  if (!m) throw bad('メンバーが見つかりません');
  if (m.role === 'admin' && role !== 'admin' && adminCount(pid) <= 1) throw bad('管理者が1人もいなくなるため変更できません');
  run('UPDATE members SET role = ? WHERE project_id = ? AND user_id = ?', role, pid, req.params.uid);
  logActivity(pid, req.user.id, '権限を変更', 'member', req.params.uid, m.name, `${ROLE_LABELS[m.role]} → ${ROLE_LABELS[role]}`);
  res.json({ ok: true });
}));

// メンバーの削除（作品データやそのメンバーが作成した資料は削除しない）
r.delete('/projects/:pid/members/:uid', requireRole('viewer'), h((req, res) => {
  const pid = req.project.id;
  const self = req.params.uid === req.user.id;
  if (!self && req.role !== 'admin') throw new HttpError(403, 'メンバーの削除は管理者のみ可能です');
  const m = get('SELECT m.role, u.name FROM members m JOIN users u ON u.id = m.user_id WHERE m.project_id = ? AND m.user_id = ?', pid, req.params.uid);
  if (!m) throw bad('メンバーが見つかりません');
  if (m.role === 'admin' && adminCount(pid) <= 1) throw bad('最後の管理者は削除・脱退できません。先に別のメンバーを管理者にしてください');
  run('DELETE FROM members WHERE project_id = ? AND user_id = ?', pid, req.params.uid);
  logActivity(pid, req.user.id, self ? '作品から脱退' : 'メンバーを削除', 'member', req.params.uid, m.name);
  res.json({ ok: true });
}));

// ---- 招待リンク（受け取る側） ----
r.get('/invites/:token', h((req, res) => {
  const inv = get(
    `SELECT i.*, p.title, u.name invited_by_name FROM invites i JOIN projects p ON p.id = i.project_id LEFT JOIN users u ON u.id = i.invited_by WHERE i.token_hash = ?`,
    sha256(str(req.params.token, 200)),
  );
  if (!inv || inv.accepted_at || inv.expires_at < now()) throw new HttpError(404, '招待リンクが無効か、期限切れです');
  const hasAccount = Boolean(get('SELECT 1 FROM users WHERE email = ?', inv.email));
  res.json({ invite: { projectTitle: inv.title, email: inv.email, role: inv.role, roleLabel: ROLE_LABELS[inv.role], invitedByName: inv.invited_by_name, expiresAt: inv.expires_at, hasAccount } });
}));

r.post('/invites/:token/accept', requireUser, h((req, res) => {
  const inv = get('SELECT * FROM invites WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > ?', sha256(str(req.params.token, 200)), now());
  if (!inv) throw new HttpError(404, '招待リンクが無効か、期限切れです');
  tx(() => acceptInvite(inv, req.user));
  res.json({ projectId: inv.project_id });
}));

// ログイン中ユーザー宛ての未受諾の招待（ホーム画面で表示）
r.get('/my-invites', requireUser, (req, res) => {
  const rows = all(
    `SELECT i.id, i.role, i.expires_at, p.title, u.name invited_by_name FROM invites i JOIN projects p ON p.id = i.project_id LEFT JOIN users u ON u.id = i.invited_by
     WHERE i.email = ? AND i.accepted_at IS NULL AND i.expires_at > ?`,
    req.user.email.toLowerCase(), now(),
  );
  res.json({ invites: rows.map((i) => ({ id: i.id, projectTitle: i.title, roleLabel: ROLE_LABELS[i.role], invitedByName: i.invited_by_name, expiresAt: i.expires_at })) });
});

r.post('/my-invites/:id/accept', requireUser, h((req, res) => {
  const inv = get('SELECT * FROM invites WHERE id = ? AND accepted_at IS NULL AND expires_at > ?', str(req.params.id, 64), now());
  if (!inv) throw new HttpError(404, '招待が見つからないか、期限切れです');
  tx(() => acceptInvite(inv, req.user));
  res.json({ projectId: inv.project_id });
}));

r.post('/my-invites/:id/decline', requireUser, h((req, res) => {
  const inv = get('SELECT * FROM invites WHERE id = ? AND accepted_at IS NULL', str(req.params.id, 64));
  if (!inv || inv.email.toLowerCase() !== req.user.email.toLowerCase()) throw new HttpError(404, '招待が見つかりません');
  run('DELETE FROM invites WHERE id = ?', inv.id);
  logActivity(inv.project_id, req.user.id, '招待を辞退', 'invite', inv.id, req.user.email);
  res.json({ ok: true });
}));

export default r;
