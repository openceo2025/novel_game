import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { Spinner, ErrorBox, useAsync, useToast, useConfirm } from '../ui/ui.jsx';

const TYPE_LABEL = { documents: '資料', characters: 'キャラクター', scenes: 'シーン' };

export default function History() {
  const { pid, canEdit, reloadTree, reloadCharacters } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const [tab, setTab] = useState('activity');
  const [items, setItems] = useState(null);
  const [more, setMore] = useState(true);
  const act = useAsync(() => api.get(`/projects/${pid}/activity`).then((r) => { setItems(r.items); setMore(r.items.length === 100); return r; }), [pid]);
  const trash = useAsync(() => api.get(`/projects/${pid}/trash`).then((r) => r.items), [pid]);

  const loadMore = async () => {
    const last = items[items.length - 1];
    const r = await api.get(`/projects/${pid}/activity?before=${last.createdAt}`);
    setItems([...items, ...r.items]);
    setMore(r.items.length === 100);
  };
  const restore = async (t) => {
    if (!(await confirm({ title: '削除した項目の復元', message: `${TYPE_LABEL[t.type]}「${t.name}」を削除前の内容で復元します。`, okLabel: '復元' }))) return;
    try {
      await api.post(`/projects/${pid}/revisions/${t.revisionId}/restore`);
      toast.ok('復元しました');
      trash.reload();
      act.reload();
      reloadTree();
      if (t.type === 'characters') reloadCharacters();
    } catch (e) { toast.error(e); }
  };

  const linkFor = (a) => {
    const map = { document: 'doc', documents: 'doc', character: 'character', characters: 'character', scene: 'scene', scenes: 'scene' };
    return map[a.targetType] ? `/p/${pid}/${map[a.targetType]}/${a.targetId}` : null;
  };

  return (
    <div className="pad page-narrow">
      <h1>編集履歴</h1>
      <div className="tabs">
        <button className={`tab ${tab === 'activity' ? 'on' : ''}`} onClick={() => setTab('activity')}>変更の記録</button>
        <button className={`tab ${tab === 'trash' ? 'on' : ''}`} onClick={() => setTab('trash')}>削除した項目{trash.data?.length ? <span className="tab-count">{trash.data.length}</span> : null}</button>
      </div>
      {tab === 'activity' && (
        <>
          <p className="muted small">誰が・いつ・何を変更したかを記録しています（自動保存の連続した編集は5分ごとにまとめて記録）。各資料・シーンの「版の履歴」から過去の内容の確認と復元ができます。</p>
          <ErrorBox error={act.error} onRetry={act.reload} />
          {!items ? <Spinner /> : (
            <div className="timeline">
              {items.map((a) => {
                const to = linkFor(a);
                return (
                  <div key={a.id} className="tl-item">
                    <div className="tl-time">{fmtDate(a.createdAt)}</div>
                    <div className="tl-body">
                      <b>{a.userName}</b> が {a.action}
                      {a.targetLabel && <> ：{to ? <Link to={to}>{a.targetLabel}</Link> : a.targetLabel}</>}
                      {a.detail && <span className="muted small">（{a.detail}）</span>}
                    </div>
                  </div>
                );
              })}
              {more && <button className="btn btn-sm" onClick={loadMore}>さらに読み込む</button>}
            </div>
          )}
        </>
      )}
      {tab === 'trash' && (
        <>
          <p className="muted small">削除した資料・キャラクター・シーンは、削除時点の内容で復元できます。</p>
          {!trash.data ? <Spinner /> : trash.data.length === 0 ? <p className="muted">削除した項目はありません。</p> : (
            <table className="table">
              <tbody>
                {trash.data.map((t) => (
                  <tr key={t.revisionId}>
                    <td>{TYPE_LABEL[t.type]}</td>
                    <td><b>{t.name}</b></td>
                    <td className="small">{fmtDate(t.deletedAt)} {t.userName}</td>
                    <td>{canEdit && <button className="btn btn-xs" onClick={() => restore(t)}>復元</button>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
