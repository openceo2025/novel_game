import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { Modal, Spinner, ErrorBox, useAsync, useToast, useConfirm, copyText } from '../ui/ui.jsx';

export default function Publish() {
  const { pid, isAdmin, openPreview, reloadProject, tree } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const status = useAsync(() => api.get(`/projects/${pid}/publish`), [pid]);
  const check = useAsync(() => api.get(`/projects/${pid}/validate`), [pid, tree]);
  const [dialog, setDialog] = useState(false);

  const after = (r) => { status.setData(r); reloadProject(); };
  const unpublish = async () => {
    if (!(await confirm({ title: '公開の停止', message: '公開を停止すると、公開URLからゲームを遊べなくなります。再度公開すると同じURLで再開できます。', okLabel: '公開を停止', danger: true }))) return;
    try { after(await api.post(`/projects/${pid}/unpublish`)); toast.ok('公開を停止しました'); } catch (e) { toast.error(e); }
  };
  const regenerate = async () => {
    if (!(await confirm({ title: '公開URLの再発行', message: '新しいURLを発行し、現在のURLは無効になります（共有済みのURLでは遊べなくなります）。', okLabel: '再発行する', danger: true }))) return;
    try { after(await api.post(`/projects/${pid}/regenerate-url`)); toast.ok('新しいURLを発行しました'); } catch (e) { toast.error(e); }
  };

  if (status.error) return <div className="pad"><ErrorBox error={status.error} onRetry={status.reload} /></div>;
  if (!status.data) return <Spinner />;
  const s = status.data;
  const warnings = check.data?.warnings || [];
  const errors = warnings.filter((w) => w.level === 'error');
  const isPublic = s.visibility === 'public';

  return (
    <div className="pad page-narrow">
      <h1>公開設定</h1>
      <div className={`publish-status ${isPublic ? 'is-public' : ''}`}>
        <div className="publish-state">{isPublic ? '🌐 公開中' : '🔒 非公開'}</div>
        {isPublic ? (
          <>
            <div className="row"><input readOnly value={s.url} className="grow" onFocus={(e) => e.target.select()} /><button className="btn" onClick={() => { copyText(s.url); toast.ok('URLをコピーしました'); }}>コピー</button><a className="btn" href={s.url} target="_blank" rel="noreferrer">開く</a></div>
            <div className="small">最終公開: {fmtDate(s.publishedAt)}（{s.publishedByName}） ・ シーン {s.publishedSceneCount} ・ 素材 {s.publishedAssetCount}</div>
            {s.hasUnpublishedChanges && <div className="banner banner-warn"><span>公開後に作品が更新されています。最新の内容を公開URLに反映するには「再公開」してください。</span></div>}
          </>
        ) : <div className="small">現在、この作品は制作メンバーのみが閲覧できます。</div>}
      </div>

      {isAdmin ? (
        <div className="row wrap">
          <button className="btn" onClick={() => openPreview()}>▶ 公開前にプレビュー</button>
          <button className="btn btn-primary" onClick={() => setDialog(true)}>{isPublic ? '🔄 最新の内容で再公開' : '🌐 公開する'}</button>
          {isPublic && <button className="btn btn-danger-ghost" onClick={unpublish}>公開を停止</button>}
          {isPublic && <button className="btn btn-danger-ghost" onClick={regenerate}>URLを再発行（旧URLを無効化）</button>}
        </div>
      ) : <div className="info-box small">公開・公開停止は管理者のみ行えます。</div>}

      <h2>公開前チェック</h2>
      {!check.data ? <Spinner /> : warnings.length === 0 ? <div className="ok-box">✓ シナリオの構造に問題は見つかりませんでした</div> : (
        <div className="warn-list">
          {warnings.map((w, i) => (
            <div key={i} className={`warn warn-${w.level}`}>{w.level === 'error' ? '⛔' : '⚠'} {w.message} {w.sceneId && <Link to={`/p/${pid}/scene/${w.sceneId}`}>開く</Link>}</div>
          ))}
        </div>
      )}

      <h2>公開の仕組み</h2>
      <ul className="small">
        <li>公開すると、その時点のシナリオと使用中の素材だけを「公開版」として固定し、専用URLで配信します。公開後に編集しても、再公開するまで公開版は変わりません。</li>
        <li>プレイヤーには設定資料・キャラクタープロフィール・メモ・未使用の素材は配信されず、制作画面にもアクセスできません。</li>
        <li>公開URLはPC・スマートフォンのブラウザでそのまま遊べます（アプリのインストール不要）。</li>
        <li>公開停止やURLの再発行を行うと、ゲーム本体と素材の配信も同時に停止されます。</li>
      </ul>

      {dialog && (
        <PublishDialog
          isPublic={isPublic} warnings={warnings} errors={errors}
          onClose={() => setDialog(false)}
          onDone={(r) => { setDialog(false); after(r); toast.ok(isPublic ? '最新の内容で再公開しました' : '公開しました'); }}
          onPreview={() => { setDialog(false); openPreview(); }}
          pid={pid}
        />
      )}
    </div>
  );
}

function PublishDialog({ isPublic, warnings, errors, onClose, onDone, onPreview, pid }) {
  const toast = useToast();
  const [ack, setAck] = useState(false);
  const [ackErr, setAckErr] = useState(false);
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      onDone(await api.post(`/projects/${pid}/publish`, { confirm: true, acceptWarnings: ackErr }));
    } catch (e) { toast.error(e); setBusy(false); }
  };
  return (
    <Modal title={isPublic ? '再公開の確認' : '公開の確認'} onClose={onClose}
      footer={<><button className="btn" onClick={onPreview}>プレビューで確認</button><button className="btn" onClick={onClose}>キャンセル</button><button className="btn btn-primary" disabled={!ack || (errors.length > 0 && !ackErr) || busy} onClick={go}>{busy ? '公開中…' : isPublic ? '再公開する' : '公開する'}</button></>}>
      <ul className="small">
        <li>公開URLを知っている人は、誰でもログインなしでゲームを遊べるようになります。</li>
        <li>公開されるのはシナリオと、シナリオ・タイトル画面で使用している素材だけです。</li>
        <li>公開後はいつでも公開停止・URLの無効化ができます。</li>
      </ul>
      {warnings.length > 0 && <div className="warn-list">{warnings.slice(0, 8).map((w, i) => <div key={i} className={`warn warn-${w.level}`}>{w.message}</div>)}{warnings.length > 8 && <div className="small muted">ほか {warnings.length - 8} 件</div>}</div>}
      <label className="check"><input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} /> 上記を理解し、公開する内容をプレビューで確認しました</label>
      {errors.length > 0 && <label className="check text-danger"><input type="checkbox" checked={ackErr} onChange={(e) => setAckErr(e.target.checked)} /> エラーが {errors.length} 件ありますが、このまま公開します</label>}
    </Modal>
  );
}
