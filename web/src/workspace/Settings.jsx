import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useProject } from './context.js';
import { Field, useToast, useConfirm } from '../ui/ui.jsx';
import { AssetPicker } from './common.jsx';

export default function Settings() {
  const { pid, project, setProject, isAdmin, canEdit } = useProject();
  const toast = useToast();
  const confirm = useConfirm();
  const nav = useNavigate();
  const [f, setF] = useState(() => ({ title: project.title, genre: project.genre, synopsis: project.synopsis, thumbnailAssetId: project.thumbnailAssetId, settings: structuredClone(project.settings) }));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [backups, setBackups] = useState(null);
  useEffect(() => { api.get('/system/backups').then(setBackups, () => {}); }, []);

  const set = (patch) => { setF((x) => ({ ...x, ...patch })); setDirty(true); };
  const setS = (patch) => { setF((x) => ({ ...x, settings: { ...x.settings, ...patch } })); setDirty(true); };
  const vars = f.settings.variables || [];
  const setVar = (i, v) => setS({ variables: vars.map((x, j) => (j === i ? v : x)) });

  const save = async () => {
    setBusy(true);
    try {
      const r = await api.patch(`/projects/${pid}`, { ...f, version: project.version });
      setProject(r.project);
      setDirty(false);
      toast.ok('作品設定を保存しました');
    } catch (e) {
      if (e.status === 409) {
        if (await confirm({ title: '設定の競合', message: '他のメンバーが作品設定を更新しました。最新の設定を読み込みますか？（あなたの未保存の変更は破棄されます）', okLabel: '最新を読み込む' })) {
          const p = e.body.current;
          setProject(p);
          setF({ title: p.title, genre: p.genre, synopsis: p.synopsis, thumbnailAssetId: p.thumbnailAssetId, settings: structuredClone(p.settings) });
          setDirty(false);
        }
      } else toast.error(e);
    } finally { setBusy(false); }
  };

  const duplicate = async () => {
    try {
      const r = await api.post(`/projects/${pid}/duplicate`);
      toast.ok(`「${r.project.title}」を作成しました`);
      nav(`/p/${r.project.id}`);
    } catch (e) { toast.error(e); }
  };
  const remove = async () => {
    const ok = await confirm({ title: '作品の削除', danger: true, okLabel: '完全に削除する', typeToConfirm: project.title, message: '作品のすべてのデータ（資料・キャラクター・シナリオ・素材・公開ページ）を削除します。元に戻せません。必要なら先にエクスポートしてください。' });
    if (!ok) return;
    try {
      await api.del(`/projects/${pid}`, { confirmTitle: project.title });
      toast.ok('作品を削除しました');
      nav('/');
    } catch (e) { toast.error(e); }
  };

  const ro = !isAdmin;
  return (
    <div className="pad page-narrow settings">
      <div className="page-head sticky-head">
        <h1>作品設定</h1>
        {isAdmin && <button className="btn btn-primary" onClick={save} disabled={!dirty || busy}>{busy ? '保存中…' : dirty ? '変更を保存' : '保存済み'}</button>}
      </div>
      {ro && <div className="info-box small">作品設定の変更は管理者のみ可能です。</div>}

      <section>
        <h2>作品情報</h2>
        <Field label="作品タイトル"><input value={f.title} onChange={(e) => set({ title: e.target.value })} readOnly={ro} maxLength={100} /></Field>
        <Field label="ジャンル"><input value={f.genre} onChange={(e) => set({ genre: e.target.value })} readOnly={ro} maxLength={50} /></Field>
        <Field label="あらすじ"><textarea rows={5} value={f.synopsis} onChange={(e) => set({ synopsis: e.target.value })} readOnly={ro} /></Field>
        <Field label="サムネイル（作品一覧に表示）"><AssetPicker value={f.thumbnailAssetId} onChange={(v) => set({ thumbnailAssetId: v })} kinds={['image', 'background', 'sprite', 'expression']} disabled={ro} /></Field>
      </section>

      <section>
        <h2>ゲーム設定</h2>
        <div className="grid-2">
          <Field label="タイトル画面の背景"><AssetPicker value={f.settings.titleBgAssetId} onChange={(v) => setS({ titleBgAssetId: v })} kinds={['background', 'image']} disabled={ro} /></Field>
          <Field label="タイトル画面のBGM"><AssetPicker value={f.settings.titleBgmAssetId} onChange={(v) => setS({ titleBgmAssetId: v })} kinds={['bgm', 'audio']} disabled={ro} /></Field>
          <Field label={`標準の文字送り速度 ${f.settings.textSpeed}ms/文字`} hint="プレイヤーは設定画面で変更できます"><input type="range" min="0" max="120" step="5" value={f.settings.textSpeed} onChange={(e) => setS({ textSpeed: Number(e.target.value) })} disabled={ro} /></Field>
          <Field label={`オート待ち時間 ${(f.settings.autoWait / 1000).toFixed(1)}秒`}><input type="range" min="300" max="5000" step="100" value={f.settings.autoWait} onChange={(e) => setS({ autoWait: Number(e.target.value) })} disabled={ro} /></Field>
          <Field label="メッセージウィンドウ">
            <select value={f.settings.messageStyle} onChange={(e) => setS({ messageStyle: e.target.value })} disabled={ro}>
              <option value="dark">ダーク（半透明の黒）</option><option value="light">ライト（半透明の白）</option>
            </select>
          </Field>
        </div>
      </section>

      <section>
        <h2>変数（好感度・フラグ）</h2>
        <p className="muted small">選択肢の表示条件・条件分岐・パラメータ変化で使う変数です。「数値」は好感度など、「フラグ」はON/OFFの状態に使います。変数名は英数字・日本語が使えます。</p>
        <table className="table">
          <thead><tr><th>変数名</th><th>表示名</th><th>種類</th><th>初期値</th><th /></tr></thead>
          <tbody>
            {vars.map((v, i) => (
              <tr key={i}>
                <td><input className="input-sm" value={v.name} onChange={(e) => setVar(i, { ...v, name: e.target.value.replace(/\s/g, '') })} readOnly={ro} placeholder="affection_sakura" /></td>
                <td><input className="input-sm" value={v.label} onChange={(e) => setVar(i, { ...v, label: e.target.value })} readOnly={ro} placeholder="さくらの好感度" /></td>
                <td><select value={v.type} onChange={(e) => setVar(i, { ...v, type: e.target.value, initial: e.target.value === 'flag' ? false : 0 })} disabled={ro}><option value="number">数値</option><option value="flag">フラグ</option></select></td>
                <td>{v.type === 'flag'
                  ? <select value={String(v.initial)} onChange={(e) => setVar(i, { ...v, initial: e.target.value === 'true' })} disabled={ro}><option value="false">OFF</option><option value="true">ON</option></select>
                  : <input type="number" className="input-num" value={v.initial} onChange={(e) => setVar(i, { ...v, initial: Number(e.target.value) })} readOnly={ro} />}</td>
                <td>{!ro && <button className="icon-btn icon-btn-sm" onClick={() => setS({ variables: vars.filter((_, j) => j !== i) })} aria-label="削除">✕</button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!ro && <button className="btn btn-sm" onClick={() => setS({ variables: [...vars, { name: `var${vars.length + 1}`, label: '', type: 'number', initial: 0 }] })}>＋ 変数を追加</button>}
      </section>

      <section>
        <h2>バックアップと復元</h2>
        <div className="info-box small">
          <p><b>作品単位のバックアップ：</b>「エクスポート」で、作品のすべてのデータ（資料・キャラクター・シナリオ・分岐・素材ファイル）を1つのZIPファイルとして保存できます。作品一覧の「バックアップから復元」でZIPを読み込むと、新しい作品として復元されます。</p>
          <p><b>サーバー全体の自動バックアップ：</b>{backups ? <>サーバーは {backups.intervalHours > 0 ? `${backups.intervalHours}時間ごと` : '（自動バックアップ無効）'}にデータベースと素材ファイルを保存し、最新 {backups.keep} 件を保持します。現在 {backups.count} 件{backups.latest ? `（最新: ${backups.latest}）` : ''}。</> : '確認中…'}復元方法は README の「バックアップと復元」を参照してください（サーバー管理者の作業）。</p>
        </div>
        <div className="row wrap">
          {isAdmin && <a className="btn" href={`/api/projects/${pid}/export`} download>⬇ この作品をエクスポート（ZIP）</a>}
          {canEdit && <button className="btn" onClick={duplicate}>⧉ 作品を複製</button>}
        </div>
      </section>

      {isAdmin && (
        <section className="danger-zone">
          <h2>作品の削除</h2>
          <p className="small">作品と、そのすべての資料・素材・公開ページを完全に削除します。</p>
          <button className="btn btn-danger" onClick={remove}>作品を削除…</button>
        </section>
      )}
    </div>
  );
}
