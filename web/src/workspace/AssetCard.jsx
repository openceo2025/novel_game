import { useEffect, useRef, useState } from 'react';
import { api, upload, assetUrl, fmtDate, fmtSize } from '../api.js';
import { useProject } from './context.js';
import { useToast, useConfirm, Lightbox, Modal, ProgressBar } from '../ui/ui.jsx';
import { KIND_LABELS, IMAGE_KINDS, AUDIO_KINDS, EXPRESSIONS, isImage } from './common.jsx';

/** 素材1件の表示と編集（名前・種類・用途・メモ・表情・立ち絵位置・音量など） */
export default function AssetCard({ asset, showCharacter = true }) {
  const { pid, canEdit, characters, setAssets, reloadAssets } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const [a, setA] = useState(asset);
  const [big, setBig] = useState(false);
  const [progress, setProgress] = useState(null);
  const [posOpen, setPosOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const timer = useRef(null);
  const fileRef = useRef(null);
  const pendingRef = useRef(0);
  // 入力中（未送信・送信中の変更がある間）はサーバーからの値で上書きしない
  useEffect(() => { if (!pendingRef.current) setA(asset); }, [asset]);

  const patch = (changes) => {
    const next = { ...a, ...changes, meta: changes.meta ? { ...a.meta, ...changes.meta } : a.meta };
    setA(next);
    if (!timer.current) pendingRef.current++;
    clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      setSaving(true);
      try {
        const r = await api.patch(`/projects/${pid}/assets/${a.id}`, changes.meta ? { ...changes, meta: next.meta } : changes);
        setAssets((list) => list.map((x) => (x.id === r.item.id ? r.item : x)));
      } catch (e) {
        toast.error(e);
        setA(asset);
      } finally {
        setSaving(false);
        pendingRef.current--;
      }
    }, 600);
  };

  const replace = async (file) => {
    setProgress(0);
    try {
      const r = await upload(`/projects/${pid}/assets/${a.id}/file`, file, {}, { method: 'PUT', onProgress: setProgress });
      setAssets((list) => list.map((x) => (x.id === r.item.id ? r.item : x)));
      toast.ok('ファイルを差し替えました（使用中のシーンにもそのまま反映されます）');
    } catch (e) { toast.error(e); }
    finally { setProgress(null); fileRef.current.value = ''; }
  };

  const remove = async () => {
    try {
      const { usage } = await api.get(`/projects/${pid}/assets/${a.id}/usage`);
      const ok = await confirm({
        title: '素材の削除',
        danger: true,
        okLabel: usage.length ? '使用中だが削除する' : '削除',
        message: usage.length ? (
          <>「{a.name}」は次の箇所で使用されています。削除するとこれらの箇所で表示・再生されなくなります（シナリオ検証で警告が出ます）。差し替えたい場合は「ファイル差し替え」を使ってください。
            <ul className="usage-list">{usage.map((u, i) => <li key={i}>{u.label}</li>)}</ul></>
        ) : <>「{a.name}」を削除します。この操作は元に戻せません。</>,
      });
      if (!ok) return;
      await api.del(`/projects/${pid}/assets/${a.id}`, { force: true });
      toast.ok('素材を削除しました');
      reloadAssets();
    } catch (e) { toast.error(e); }
  };

  const showUsage = async () => {
    try {
      const { usage } = await api.get(`/projects/${pid}/assets/${a.id}/usage`);
      await confirm({ title: `「${a.name}」の使用箇所`, message: usage.length ? <ul className="usage-list">{usage.map((u, i) => <li key={i}>{u.label}</li>)}</ul> : 'どこでも使用されていません。', okLabel: '閉じる' });
    } catch (e) { toast.error(e); }
  };

  const img = isImage(a);
  const url = assetUrl(pid, a);
  const kinds = img ? IMAGE_KINDS : AUDIO_KINDS;
  const isSprite = a.kind === 'sprite' || a.kind === 'expression';
  const lic = a.meta?.license;

  return (
    <div className="asset-card">
      <div className="asset-preview">
        {img ? <img src={url} alt={a.name} onClick={() => setBig(true)} loading="lazy" title="クリックで拡大" /> : <div className="asset-audio"><span>♪</span><audio src={url} controls preload="none" loop={a.meta?.loop} /></div>}
        {saving && <span className="asset-saving">保存中…</span>}
      </div>
      <div className="asset-fields">
        <input className="asset-name" value={a.name} onChange={(e) => patch({ name: e.target.value })} readOnly={!canEdit} aria-label="名前" />
        <div className="row wrap small">
          <select value={a.kind} onChange={(e) => patch({ kind: e.target.value })} disabled={!canEdit} aria-label="種類">
            {kinds.map((k) => <option key={k} value={k}>{KIND_LABELS[k]}</option>)}
          </select>
          {showCharacter && img && (
            <select value={a.characterId || ''} onChange={(e) => patch({ characterId: e.target.value || null })} disabled={!canEdit} aria-label="キャラクター">
              <option value="">（キャラクター未設定）</option>
              {characters.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          )}
          {isSprite && (
            <>
              <input list={`expr-${a.id}`} className="input-sm" value={a.expression} onChange={(e) => patch({ expression: e.target.value })} placeholder="表情（例: 笑顔）" readOnly={!canEdit} aria-label="表情" />
              <datalist id={`expr-${a.id}`}>{EXPRESSIONS.map((x) => <option key={x} value={x} />)}</datalist>
            </>
          )}
        </div>
        <input className="input-sm" value={a.purpose} onChange={(e) => patch({ purpose: e.target.value })} placeholder="用途（例: 1章の教室シーン）" readOnly={!canEdit} aria-label="用途" />
        <textarea className="input-sm" rows={2} value={a.memo} onChange={(e) => patch({ memo: e.target.value })} placeholder="メモ" readOnly={!canEdit} aria-label="メモ" />
        {(a.kind === 'bgm' || a.kind === 'se' || a.kind === 'audio') && (
          <div className="row wrap small">
            {a.kind === 'bgm' && <label className="check"><input type="checkbox" checked={a.meta?.loop !== false} onChange={(e) => patch({ meta: { loop: e.target.checked } })} disabled={!canEdit} /> ループ再生</label>}
            <label className="row">音量 <input type="range" min="0" max="100" value={a.meta?.volume ?? 100} onChange={(e) => patch({ meta: { volume: Number(e.target.value) } })} disabled={!canEdit} /> {a.meta?.volume ?? 100}%</label>
          </div>
        )}
        {lic && (
          <div className={`license ${lic.commercial ? 'license-ok' : 'license-warn'}`}>
            <b>{a.meta.generator}</b>：{lic.commercial ? '商用利用可' : '商用利用に制限あり'}
            <div>{lic.summary}{lic.url && <> <a href={lic.url} target="_blank" rel="noreferrer noopener">規約を確認</a></>}</div>
          </div>
        )}
        <div className="asset-meta small muted">{a.originalName} · {fmtSize(a.size)} · 登録 {fmtDate(a.createdAt)}</div>
        {progress !== null && <ProgressBar value={progress} />}
        <div className="row wrap">
          {isSprite && <button className="btn btn-xs" onClick={() => setPosOpen(true)}>立ち絵の位置・サイズ</button>}
          <button className="btn btn-xs" onClick={showUsage}>使用箇所</button>
          {canEdit && <button className="btn btn-xs" onClick={() => fileRef.current.click()}>ファイル差し替え</button>}
          {canEdit && <button className="btn btn-xs btn-danger-ghost" onClick={remove}>削除</button>}
          <input ref={fileRef} type="file" hidden accept={img ? 'image/png,image/jpeg,image/webp' : 'audio/*,.mp3,.ogg,.wav,.m4a'} onChange={(e) => e.target.files[0] && replace(e.target.files[0])} />
        </div>
      </div>
      {big && <Lightbox src={url} alt={a.name} onClose={() => setBig(false)} />}
      {posOpen && <SpritePositionModal a={a} url={url} canEdit={canEdit} onChange={(meta) => patch({ meta })} onClose={() => setPosOpen(false)} />}
    </div>
  );
}

/** 立ち絵の既定の表示位置・サイズ（シーンで個別に上書き可能） */
function SpritePositionModal({ a, url, canEdit, onChange, onClose }) {
  const { assets, pid } = useProject();
  const bgs = assets.filter((x) => x.kind === 'background');
  const [bg, setBg] = useState(bgs[0]?.id || '');
  const bgA = bgs.find((x) => x.id === bg);
  const x = a.meta?.x ?? 50, y = a.meta?.y ?? 0, scale = a.meta?.scale ?? 90;
  return (
    <Modal title={`「${a.name}」の表示位置・サイズ`} wide onClose={onClose}>
      <div className="stage-preview-box">
        <div className="stage">
          {bgA ? <img className="stage-bg" src={assetUrl(pid, bgA)} alt="" /> : <div className="stage-bg stage-bg-empty" />}
          <img className="sprite" src={url} alt="" style={{ left: `${x}%`, bottom: `${y}%`, height: `${scale}%` }} />
        </div>
      </div>
      <div className="pos-controls">
        <label>横位置 {x}%<input type="range" min="0" max="100" value={x} onChange={(e) => onChange({ x: Number(e.target.value) })} disabled={!canEdit} /></label>
        <label>縦位置（下端からの距離） {y}%<input type="range" min="-50" max="50" value={y} onChange={(e) => onChange({ y: Number(e.target.value) })} disabled={!canEdit} /></label>
        <label>大きさ（画面の高さに対して） {scale}%<input type="range" min="10" max="200" value={scale} onChange={(e) => onChange({ scale: Number(e.target.value) })} disabled={!canEdit} /></label>
        <div className="row wrap">
          {[['左', 25], ['中央', 50], ['右', 75]].map(([l, v]) => <button key={l} className="btn btn-sm" onClick={() => onChange({ x: v })} disabled={!canEdit}>{l}</button>)}
          {bgs.length > 0 && (
            <select value={bg} onChange={(e) => setBg(e.target.value)} aria-label="確認用の背景">
              {bgs.map((b) => <option key={b.id} value={b.id}>背景: {b.name}</option>)}
            </select>
          )}
        </div>
        <p className="muted small">ここで設定した値は、この画像を使う全シーンの既定値になります。シーンごとに「左・中央・右」や数値で個別に変更することもできます。</p>
      </div>
    </Modal>
  );
}
