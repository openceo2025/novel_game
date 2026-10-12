import { useEffect, useState } from 'react';
import { Modal, DiffView, AutoTextarea, Spinner, ErrorBox, copyText, useToast } from '../ui/ui.jsx';
import { fmtDate } from '../api.js';
import { useProject } from './context.js';

/**
 * 各エディタ共通の枠: 保存状態の通知、下書き復元、他メンバー更新の警告、競合解決ダイアログ
 * @param toText 内容を比較用テキストへ変換する関数
 * @param mergeField 手動マージ可能な長文フィールド名（資料の本文など）
 */
export function EditorShell({ ed, toText, mergeField, children }) {
  const { setSaveStatus, canEdit } = useProject();
  const toast = useToast();

  useEffect(() => {
    setSaveStatus(canEdit ? ed.status : 'readonly', ed.error?.message);
  }, [ed.status, ed.error, canEdit, setSaveStatus]);
  useEffect(() => () => setSaveStatus('idle'), [setSaveStatus]);
  useEffect(() => {
    if (ed.remoteChange?.auto) toast.info(`${ed.remoteChange.by || '他のメンバー'}さんの変更を読み込みました`);
  }, [ed.remoteChange, toast]);

  if (ed.loadError) return <div className="pad"><ErrorBox error={ed.loadError} onRetry={ed.reload} /></div>;
  if (!ed.draft) return <Spinner />;

  return (
    <>
      {ed.recovery && (
        <div className="banner banner-warn">
          <span>
            このブラウザに未保存の下書き（{fmtDate(ed.recovery.at)}）が残っています。
            {ed.recovery.baseVersion !== ed.recovery.serverVersion && ' ※その後、サーバー側の内容も更新されています。'}
          </span>
          <span className="banner-actions">
            <button className="btn btn-sm btn-primary" onClick={() => ed.acceptRecovery(true)}>下書きを復元</button>
            <button className="btn btn-sm" onClick={() => ed.acceptRecovery(false)}>破棄</button>
          </span>
        </div>
      )}
      {ed.remoteChange && !ed.remoteChange.auto && !ed.conflict && (
        <div className="banner banner-warn">
          <span>⚠ {ed.remoteChange.by || '他のメンバー'}さんがこの項目を更新しました。このまま保存すると競合として確認画面が表示されます。</span>
          <span className="banner-actions">
            <button className="btn btn-sm" onClick={ed.dismissRemote}>閉じる</button>
          </span>
        </div>
      )}
      {(ed.status === 'error' || ed.status === 'offline') && (
        <div className="banner banner-error">
          <span>⚠ 保存できませんでした：{ed.error?.message}。入力内容はこのブラウザに一時保存されています。{ed.status === 'offline' && '自動で再試行します。'}</span>
          <span className="banner-actions"><button className="btn btn-sm" onClick={ed.saveNow}>今すぐ再試行</button></span>
        </div>
      )}
      {ed.conflict && <ConflictDialog ed={ed} toText={toText} mergeField={mergeField} />}
      {children}
    </>
  );
}

function ConflictDialog({ ed, toText, mergeField }) {
  const toast = useToast();
  const [mode, setMode] = useState('compare');
  const current = ed.conflict.current;
  const serverDraft = { ...ed.draft, ...pickLike(ed.draft, current) };
  const [merged, setMerged] = useState(mergeField ? ed.draft[mergeField] : '');
  return (
    <Modal title="編集の競合" wide onClose={null}
      footer={
        <>
          <button className="btn" onClick={() => { copyText(toText(ed.draft)); toast.ok('自分の変更内容をクリップボードにコピーしました'); }}>自分の変更をコピー</button>
          <button className="btn" onClick={() => ed.resolveConflict('reload')}>最新版を読み込む（自分の変更を破棄）</button>
          {mergeField && mode !== 'merge' && <button className="btn" onClick={() => setMode('merge')}>手動で統合する</button>}
          {mode === 'merge'
            ? <button className="btn btn-primary" onClick={() => ed.resolveConflict('merge', { ...serverDraft, [mergeField]: merged })}>統合した内容で保存</button>
            : <button className="btn btn-danger" onClick={() => ed.resolveConflict('overwrite')}>自分の変更で上書き</button>}
        </>
      }>
      <p>{ed.conflict.message}（{fmtDate(current.updatedAt)}）。あなたの変更はまだ保存されていません。内容を比較して対応を選んでください。</p>
      {mode === 'compare' && <DiffView before={toText(serverDraft)} after={toText(ed.draft)} beforeLabel="サーバーの最新版" afterLabel="あなたの変更" />}
      {mode === 'merge' && (
        <div className="merge">
          <DiffView before={serverDraft[mergeField]} after={ed.draft[mergeField]} beforeLabel="サーバーの最新版" afterLabel="あなたの変更" />
          <label className="field"><span className="field-label">統合後の内容（最新版を基準に保存されます）</span>
            <AutoTextarea value={merged} onChange={setMerged} minRows={8} />
          </label>
        </div>
      )}
    </Modal>
  );
}

// サーバー側アイテムから、ドラフトと同じキーだけを取り出す
function pickLike(draft, item) {
  const out = {};
  for (const k of Object.keys(draft)) if (k in item) out[k] = item[k];
  return out;
}
