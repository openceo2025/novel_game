import { run, newId, now, all } from './db.js';

export function logActivity(projectId, userId, action, targetType = '', targetId = '', targetLabel = '', detail = '') {
  run(
    'INSERT INTO activity (id, project_id, user_id, action, target_type, target_id, target_label, detail, created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    newId(), projectId, userId, action, targetType, targetId, String(targetLabel).slice(0, 200), String(detail).slice(0, 500), now(),
  );
}

/**
 * 保存後の版を記録する。同じユーザーが5分以内に連続保存した場合は
 * 直近の版を上書きして間引く（自動保存で履歴が膨れ上がらないように）。
 * 記録対象は資料・キャラクター・シーンのみで、パスワード等の秘密情報は含まれない。
 */
export function saveRevision(projectId, entityType, entityId, version, snapshot, userId) {
  const last = all(
    'SELECT id, user_id, created_at FROM revisions WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC LIMIT 1',
    entityType, entityId,
  )[0];
  const t = now();
  if (last && last.user_id === userId && t - last.created_at < 5 * 60_000) {
    run('UPDATE revisions SET version = ?, snapshot = ? WHERE id = ?', version, JSON.stringify(snapshot), last.id);
    return;
  }
  run(
    'INSERT INTO revisions (id, project_id, entity_type, entity_id, version, snapshot, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)',
    newId(), projectId, entityType, entityId, version, JSON.stringify(snapshot), userId, t,
  );
  // 1エンティティあたり最大100版まで保持
  run(
    `DELETE FROM revisions WHERE entity_type = ? AND entity_id = ? AND id NOT IN (
      SELECT id FROM revisions WHERE entity_type = ? AND entity_id = ? ORDER BY created_at DESC LIMIT 100)`,
    entityType, entityId, entityType, entityId,
  );
}
