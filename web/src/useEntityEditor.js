import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api.js';

const DRAFT_PREFIX = 'ngs-draft:';

function readDraft(key) {
  try { return JSON.parse(localStorage.getItem(DRAFT_PREFIX + key) || 'null'); } catch { return null; }
}
function writeDraft(key, v) {
  try { localStorage.setItem(DRAFT_PREFIX + key, JSON.stringify(v)); } catch {}
}
function clearDraft(key) {
  try { localStorage.removeItem(DRAFT_PREFIX + key); } catch {}
}

/**
 * 版番号つき自動保存エディタ。
 * - 入力から一定時間後に自動保存し、状態（saving/saved/error/offline/conflict）を返す
 * - 保存前の内容はブラウザに下書きとして退避し、通信エラー時は自動で再試行する
 * - 他のメンバーが先に更新していた場合はサーバーが 409 を返すので、競合として扱い黙って上書きしない
 * - 一定間隔で版番号を確認し、未編集なら最新内容に追従、編集中なら警告を出す
 *
 * @param pick (item) => 編集対象フィールドのみのオブジェクト
 */
export function useEntityEditor({ pid, type, id, pick, readOnly, onSaved }) {
  const url = `/projects/${pid}/${type}/${id}`;
  const key = `${pid}:${type}:${id}`;
  const [item, setItem] = useState(null);
  const [draft, setDraftState] = useState(null);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState(null);
  const [loadError, setLoadError] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [recovery, setRecovery] = useState(null);
  const [remoteChange, setRemoteChange] = useState(null);

  const r = useRef({ draft: null, base: 0, dirty: false, saving: false, serial: 0, timer: null, retry: null, alive: true, conflict: false });
  const pickRef = useRef(pick);
  pickRef.current = pick;
  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;

  const applyServer = useCallback((it) => {
    setItem(it);
    const d = pickRef.current(it);
    r.current.draft = d;
    r.current.base = it.version;
    r.current.dirty = false;
    setDraftState(d);
  }, []);

  const load = useCallback(async () => {
    setLoadError(null);
    try {
      const { item: it } = await api.get(url);
      if (!r.current.alive) return;
      applyServer(it);
      setStatus('saved');
      const saved = readDraft(key);
      if (saved && JSON.stringify(saved.payload) !== JSON.stringify(pickRef.current(it))) setRecovery({ ...saved, serverVersion: it.version });
      else if (saved) clearDraft(key);
    } catch (e) {
      setLoadError(e);
    }
  }, [url, key, applyServer]);

  const save = useCallback(async ({ force = false } = {}) => {
    const s = r.current;
    if (readOnly || !s.alive) return;
    if (s.saving) { s.pending = true; return; }
    if (!s.dirty && !force) return;
    clearTimeout(s.timer);
    s.saving = true;
    const serial = s.serial;
    setStatus('saving');
    try {
      const { item: it } = await api.put(url, { ...s.draft, version: s.base, force: force || undefined });
      if (!s.alive) return;
      s.base = it.version;
      setItem(it);
      setConflict(null);
      setRemoteChange(null);
      s.conflict = false;
      setError(null);
      if (s.serial === serial) {
        s.dirty = false;
        clearDraft(key);
        setStatus('saved');
      } else {
        setStatus('dirty');
        s.timer = setTimeout(() => save(), 600);
      }
      onSavedRef.current?.(it);
    } catch (e) {
      if (!s.alive) return;
      if (e.status === 409) {
        s.conflict = true;
        setConflict({ current: e.body.current, message: e.message });
        setStatus('conflict');
      } else if (e.status === 0 || e.status >= 500) {
        setStatus('offline');
        setError(e);
        clearTimeout(s.retry);
        s.retry = setTimeout(() => save(), 5000);
      } else {
        setStatus('error');
        setError(e);
      }
    } finally {
      s.saving = false;
      if (s.pending) {
        s.pending = false;
        if (s.dirty && !s.conflict) setTimeout(() => save(), 0);
      }
    }
  }, [url, key, readOnly]);

  const setDraft = useCallback((upd) => {
    if (readOnly) return;
    const s = r.current;
    const next = typeof upd === 'function' ? upd(s.draft) : { ...s.draft, ...upd };
    s.draft = next;
    s.dirty = true;
    s.serial++;
    setDraftState(next);
    writeDraft(key, { payload: next, baseVersion: s.base, at: Date.now() });
    if (s.conflict) return; // 競合解決までは自動保存しない
    setStatus('dirty');
    clearTimeout(s.timer);
    s.timer = setTimeout(() => save(), 1200);
  }, [key, save, readOnly]);

  // 初回読み込みとクリーンアップ（未保存があれば離脱時に送信）
  useEffect(() => {
    const s = r.current;
    s.alive = true;
    load();
    const onUnload = (e) => {
      if (s.dirty && !readOnly) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    const onOnline = () => s.dirty && save();
    window.addEventListener('beforeunload', onUnload);
    window.addEventListener('online', onOnline);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('online', onOnline);
      clearTimeout(s.timer);
      clearTimeout(s.retry);
      if (s.dirty && !s.conflict && !readOnly) {
        api.put(url, { ...s.draft, version: s.base }, { keepalive: true }).then(() => clearDraft(key), () => {});
      }
      s.alive = false;
    };
  }, [load, save, url, key, readOnly]);

  // 他メンバーの更新を確認するポーリング
  useEffect(() => {
    const t = setInterval(async () => {
      const s = r.current;
      if (document.hidden || s.saving || !s.base) return;
      try {
        const v = await api.get(`${url}/version`);
        if (v.version > s.base) {
          if (!s.dirty && !s.conflict) {
            const { item: it } = await api.get(url);
            if (!r.current.dirty) {
              applyServer(it);
              setRemoteChange({ by: v.updatedByName, auto: true, at: Date.now() });
            }
          } else {
            setRemoteChange({ by: v.updatedByName, auto: false, at: Date.now() });
          }
        }
      } catch {}
    }, 10000);
    return () => clearInterval(t);
  }, [url, applyServer]);

  const resolveConflict = useCallback(async (mode, mergedDraft) => {
    const s = r.current;
    const cur = conflict?.current;
    if (!cur) return;
    if (mode === 'reload') {
      applyServer(cur);
      clearDraft(key);
      s.conflict = false;
      setConflict(null);
      setStatus('saved');
    } else if (mode === 'overwrite') {
      s.conflict = false;
      s.dirty = true;
      await save({ force: true });
    } else if (mode === 'merge') {
      // 最新版を基準に、手動で統合した内容を保存する
      s.base = cur.version;
      s.draft = mergedDraft ?? s.draft;
      setDraftState(s.draft);
      s.conflict = false;
      setConflict(null);
      s.dirty = true;
      s.serial++;
      await save();
    }
  }, [conflict, applyServer, save, key]);

  const acceptRecovery = useCallback((use) => {
    if (use && recovery) setDraft(recovery.payload);
    else clearDraft(key);
    setRecovery(null);
  }, [recovery, setDraft, key]);

  const reloadFromServer = useCallback(async () => {
    const { item: it } = await api.get(url);
    applyServer(it);
    clearDraft(key);
    setRemoteChange(null);
    setStatus('saved');
  }, [url, key, applyServer]);

  return {
    item, draft, setDraft, status, error, loadError, conflict, resolveConflict, recovery, acceptRecovery,
    remoteChange, dismissRemote: () => setRemoteChange(null), reloadFromServer, saveNow: () => save(), reload: load,
    replaceItem: applyServer,
  };
}
