import { useRef, useState } from 'react';
import { api, upload, assetUrl, fmtDate, fmtSize } from '../api.js';
import { useProject } from './context.js';
import { Modal, ProgressBar, DiffView, Spinner, useToast, useConfirm, Lightbox } from '../ui/ui.jsx';

export const KIND_LABELS = {
  sprite: 'キャラクター立ち絵', expression: '表情差分', background: '背景画像', image: 'その他の画像', bgm: 'BGM', se: '効果音', audio: 'その他の音声',
};
export const IMAGE_KINDS = ['sprite', 'expression', 'background', 'image'];
export const AUDIO_KINDS = ['bgm', 'se', 'audio'];
export const EXPRESSIONS = ['通常', '笑顔', '怒り', '悲しみ', '驚き', '照れ', '困惑', '真剣'];

export const isImage = (a) => a?.mime?.startsWith('image/');

/** ファイル選択→アップロード（複数可、進捗表示、エラー表示） */
export function UploadButton({ kind, kinds, characterId, expression, label = 'ファイルを追加', multiple = true, onUploaded, className = 'btn', accept }) {
  const { pid, reloadAssets, canEdit } = useProject();
  const toast = useToast();
  const ref = useRef(null);
  const [selKind, setSelKind] = useState(kind || kinds?.[0] || 'image');
  const [progress, setProgress] = useState(null);
  if (!canEdit) return null;
  const k = kind || selKind;
  const acc = accept || (IMAGE_KINDS.includes(k) ? 'image/png,image/jpeg,image/webp' : 'audio/mpeg,audio/ogg,audio/wav,audio/x-wav,audio/mp4,audio/x-m4a,.mp3,.ogg,.wav,.m4a');
  const go = async (files) => {
    const list = [...files];
    const done = [];
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      setProgress({ name: f.name, value: 0, index: i + 1, total: list.length });
      try {
        const r = await upload(`/projects/${pid}/assets`, f, { kind: k, characterId, expression }, { onProgress: (v) => setProgress((p) => ({ ...p, value: v })) });
        done.push(r.item);
      } catch (e) {
        toast.error(`${f.name}: ${e.message}`);
      }
    }
    setProgress(null);
    ref.current.value = '';
    if (done.length) {
      toast.ok(`${done.length}件アップロードしました`);
      reloadAssets();
      onUploaded?.(done);
    }
  };
  return (
    <span className="upload">
      {!kind && kinds?.length > 1 && (
        <select value={selKind} onChange={(e) => setSelKind(e.target.value)} aria-label="素材の種類">
          {kinds.map((x) => <option key={x} value={x}>{KIND_LABELS[x]}</option>)}
        </select>
      )}
      <button type="button" className={className} onClick={() => ref.current.click()} disabled={Boolean(progress)}>{progress ? 'アップロード中…' : label}</button>
      <input ref={ref} type="file" hidden multiple={multiple} accept={acc} onChange={(e) => e.target.files.length && go(e.target.files)} />
      {progress && (
        <span className="upload-progress">
          <span className="small">{progress.total > 1 ? `${progress.index}/${progress.total} ` : ''}{progress.name}</span>
          <ProgressBar value={progress.value} />
        </span>
      )}
    </span>
  );
}

export function AssetThumb({ asset, size = 56, onClick }) {
  const { pid } = useProject();
  if (!asset) return <span className="thumb thumb-empty" style={{ width: size, height: size }}>なし</span>;
  if (isImage(asset)) return <img className="thumb" src={assetUrl(pid, asset)} alt={asset.name} style={{ width: size, height: size }} onClick={onClick} loading="lazy" />;
  return <span className="thumb thumb-audio" style={{ width: size, height: size }}>♪</span>;
}

/** 素材選択（サムネイル一覧から選ぶ／その場でアップロード） */
export function AssetPicker({ value, onChange, kinds, characterId, placeholder = '選択してください', disabled }) {
  const { assets, pid } = useProject();
  const [open, setOpen] = useState(false);
  const [onlyChar, setOnlyChar] = useState(Boolean(characterId));
  const cur = assets.find((a) => a.id === value);
  const list = assets.filter((a) => kinds.includes(a.kind) && (!onlyChar || !characterId || a.characterId === characterId));
  return (
    <div className="asset-picker">
      <button type="button" className="asset-picker-btn" onClick={() => !disabled && setOpen(true)} disabled={disabled}>
        <AssetThumb asset={cur} size={40} />
        <span className="asset-picker-name">{cur ? `${cur.name}${cur.expression ? `（${cur.expression}）` : ''}` : value ? '⚠ 削除された素材' : placeholder}</span>
      </button>
      {value && !disabled && <button type="button" className="icon-btn icon-btn-sm" onClick={() => onChange(null)} title="解除">✕</button>}
      {open && (
        <Modal title="素材を選択" wide onClose={() => setOpen(false)}>
          <div className="row wrap">
            {characterId && <label className="check"><input type="checkbox" checked={onlyChar} onChange={(e) => setOnlyChar(e.target.checked)} /> このキャラクターの画像のみ</label>}
            <div className="spacer" />
            <UploadButton kinds={kinds} characterId={characterId} label="新しくアップロード" multiple={false} onUploaded={(items) => { onChange(items[0].id); setOpen(false); }} />
          </div>
          {list.length === 0 ? <p className="muted pad-sm">該当する素材がありません。「新しくアップロード」から追加できます。</p> : (
            <div className="picker-grid">
              {list.map((a) => (
                <button key={a.id} type="button" className={`picker-item ${a.id === value ? 'selected' : ''}`} onClick={() => { onChange(a.id); setOpen(false); }}>
                  {isImage(a) ? <img src={assetUrl(pid, a)} alt="" loading="lazy" /> : <span className="picker-audio">♪</span>}
                  <span className="picker-name">{a.name}{a.expression ? `（${a.expression}）` : ''}</span>
                  <span className="picker-kind">{KIND_LABELS[a.kind]}</span>
                  {!isImage(a) && <audio src={assetUrl(pid, a)} controls preload="none" onClick={(e) => e.stopPropagation()} />}
                </button>
              ))}
            </div>
          )}
        </Modal>
      )}
    </div>
  );
}

/** 版の履歴（過去の版との比較・復元） */
export function RevisionsButton({ type, id, current, toText, onRestored }) {
  const { pid, canEdit } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const [open, setOpen] = useState(false);
  const [list, setList] = useState(null);
  const [sel, setSel] = useState(null);
  const show = async () => {
    setOpen(true);
    setList(null);
    try {
      const r = await api.get(`/projects/${pid}/revisions?type=${type}&id=${id}`);
      setList(r.revisions);
      setSel(r.revisions[1] || r.revisions[0] || null);
    } catch (e) { toast.error(e); setOpen(false); }
  };
  const restore = async () => {
    if (!(await confirm({ title: '過去の版に戻す', message: `${fmtDate(sel.createdAt)} の版（${sel.userName}）の内容に戻します。現在の内容も履歴に残るので、後から元に戻せます。`, okLabel: 'この版に戻す' }))) return;
    try {
      const r = await api.post(`/projects/${pid}/revisions/${sel.id}/restore`);
      toast.ok('過去の版に戻しました');
      setOpen(false);
      onRestored?.(r.item);
    } catch (e) { toast.error(e); }
  };
  return (
    <>
      <button type="button" className="btn btn-sm" onClick={show}>🕘 版の履歴</button>
      {open && (
        <Modal title="版の履歴" wide onClose={() => setOpen(false)}
          footer={canEdit && sel && <button className="btn btn-primary" onClick={restore}>選択した版に戻す</button>}>
          {!list ? <Spinner /> : list.length === 0 ? <p>履歴はまだありません。</p> : (
            <div className="rev">
              <div className="rev-list">
                {list.map((r, i) => (
                  <button key={r.id} className={`rev-item ${sel?.id === r.id ? 'selected' : ''}`} onClick={() => setSel(r)}>
                    <b>{fmtDate(r.createdAt)}</b>
                    <span>{r.userName}{i === 0 ? '（最新）' : ''}{r.snapshot.deleted ? '（削除時）' : ''}</span>
                  </button>
                ))}
              </div>
              <div className="rev-diff">
                {sel && <DiffView before={toText(sel.snapshot)} after={toText(current)} beforeLabel={`${fmtDate(sel.createdAt)} の版`} afterLabel="現在の内容" />}
              </div>
            </div>
          )}
        </Modal>
      )}
    </>
  );
}

/** 画像の一覧（クリックで拡大） */
export function ImageGallery({ items }) {
  const { pid } = useProject();
  const [big, setBig] = useState(null);
  return (
    <>
      <div className="gallery">
        {items.map((a) => (
          <figure key={a.id} className="gallery-item" onClick={() => setBig(a)}>
            <img src={assetUrl(pid, a)} alt={a.name} loading="lazy" />
            <figcaption>{a.name}</figcaption>
          </figure>
        ))}
      </div>
      {big && <Lightbox src={assetUrl(pid, big)} alt={big.name} onClose={() => setBig(null)} />}
    </>
  );
}

export function assetLabel(a) {
  return a ? `${a.name}${a.expression ? `（${a.expression}）` : ''} · ${KIND_LABELS[a.kind]} · ${fmtSize(a.size)}` : '';
}
