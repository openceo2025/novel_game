import { get } from './db.js';
import { HttpError, notFound, forbidden } from './util.js';

// 作品単位のロール。数値が大きいほど強い権限
export const ROLES = { viewer: 1, editor: 2, admin: 3 };
export const ROLE_LABELS = { admin: '管理者', editor: '編集メンバー', viewer: '閲覧メンバー' };

export function getRole(projectId, userId) {
  if (!userId) return null;
  return get('SELECT role FROM members WHERE project_id = ? AND user_id = ?', projectId, userId)?.role ?? null;
}

/**
 * ルートパラメータ :pid の作品に対して、ログインユーザーが最低限 minRole を持つか検証する。
 * 非メンバーには作品の存在自体を知らせないため 404 を返す。
 */
export function requireRole(minRole) {
  return (req, _res, next) => {
    if (!req.user) return next(new HttpError(401, 'ログインが必要です'));
    const pid = req.params.pid;
    const project = get('SELECT * FROM projects WHERE id = ?', pid);
    const role = project ? getRole(pid, req.user.id) : null;
    if (!project || !role) return next(notFound('作品が見つからないか、アクセス権がありません'));
    if (ROLES[role] < ROLES[minRole]) return next(forbidden());
    req.project = project;
    req.role = role;
    next();
  };
}

/** エンティティが :pid の作品に属するか確認して取得（ID差し替えによる他作品データ取得を防ぐ） */
export function getOwned(table, id, projectId) {
  const allowed = ['documents', 'characters', 'scenes', 'assets', 'folders', 'invites', 'revisions', 'bgm_jobs'];
  if (!allowed.includes(table)) throw new Error('invalid table');
  const row = get(`SELECT * FROM ${table} WHERE id = ? AND project_id = ?`, id, projectId);
  if (!row) throw notFound();
  return row;
}
