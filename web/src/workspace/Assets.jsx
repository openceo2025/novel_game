import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { Empty, Field, Spinner, useToast } from '../ui/ui.jsx';
import { UploadButton, KIND_LABELS, IMAGE_KINDS, AUDIO_KINDS } from './common.jsx';
import AssetCard from './AssetCard.jsx';

const TABS = [
  ['all', 'すべて'],
  ['sprite', '立ち絵'],
  ['expression', '表情差分'],
  ['background', '背景'],
  ['bgm', 'BGM'],
  ['se', '効果音'],
  ['other', 'その他'],
  ['generate', '🎵 BGM生成'],
];

export default function Assets() {
  const { assets, canEdit } = useProject();
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') || 'all';
  const [q, setQ] = useState('');
  const setTab = (t) => setSp(t === 'all' ? {} : { tab: t }, { replace: true });
  const list = assets.filter((a) => (tab === 'all' || a.kind === tab || (tab === 'other' && (a.kind === 'image' || a.kind === 'audio'))) && (!q || `${a.name} ${a.purpose} ${a.memo} ${a.expression}`.includes(q)));
  const uploadKinds = tab === 'all' || tab === 'other' ? [...IMAGE_KINDS, ...AUDIO_KINDS] : [tab];
  return (
    <div className="pad">
      <div className="page-head">
        <h1>素材管理</h1>
        {tab !== 'generate' && <input className="search" placeholder="🔍 名前・用途・メモで検索" value={q} onChange={(e) => setQ(e.target.value)} />}
        {tab !== 'generate' && canEdit && <UploadButton key={tab} kinds={uploadKinds} kind={uploadKinds.length === 1 ? uploadKinds[0] : undefined} label="＋ アップロード" className="btn btn-primary" />}
      </div>
      <div className="tabs">
        {TABS.map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'on' : ''}`} onClick={() => setTab(k)}>
            {l}{k !== 'generate' && <span className="tab-count">{k === 'all' ? assets.length : assets.filter((a) => a.kind === k || (k === 'other' && (a.kind === 'image' || a.kind === 'audio'))).length}</span>}
          </button>
        ))}
      </div>
      {tab === 'generate' ? <BgmGenerator /> : list.length === 0 ? (
        <Empty icon="🖼" title={q ? '該当する素材がありません' : 'この種類の素材はまだありません'}>
          画像は PNG / JPG / JPEG / WebP、音声は MP3 / OGG / WAV / M4A をアップロードできます。登録した素材はシナリオの背景・立ち絵・BGM・効果音として何度でも再利用できます。<br />
          削除や差し替えの前に「使用箇所」で利用中のシーンを確認できます。
        </Empty>
      ) : (
        <div className="asset-grid">
          {list.map((a) => <AssetCard key={a.id} asset={a} />)}
        </div>
      )}
    </div>
  );
}

function BgmGenerator() {
  const { pid, canEdit, tree, reloadAssets } = useProject();
  const toast = useToast();
  const [opts, setOpts] = useState(null);
  const [form, setForm] = useState({ provider: 'builtin', prompt: '', genre: 'piano', mood: 'calm', tempo: 90, duration: 30, seed: '', genreExplicit: false, moodExplicit: false, tempoExplicit: false });
  const [jobs, setJobs] = useState([]);
  const [busy, setBusy] = useState(false);
  const [sceneId, setSceneId] = useState('');
  const pollRef = useRef(null);

  useEffect(() => {
    api.get(`/projects/${pid}/bgm/options`).then(setOpts, (e) => toast.error(e));
    api.get(`/projects/${pid}/bgm/jobs`).then((r) => setJobs(r.jobs), () => {});
  }, [pid, toast]);

  // 生成中のジョブを定期確認（外部サービス）
  useEffect(() => {
    const running = jobs.filter((j) => j.status === 'running');
    clearInterval(pollRef.current);
    if (!running.length) return;
    pollRef.current = setInterval(async () => {
      for (const j of running) {
        try {
          const r = await api.get(`/projects/${pid}/bgm/jobs/${j.id}`);
          if (r.job.status !== 'running') setJobs((list) => list.map((x) => (x.id === j.id ? r.job : x)));
        } catch {}
      }
    }, 3000);
    return () => clearInterval(pollRef.current);
  }, [jobs, pid]);

  if (!opts) return <Spinner />;
  if (!canEdit) return <p className="muted">BGMの生成は編集メンバー以上が利用できます。</p>;
  const prov = opts.providers.find((p) => p.id === form.provider);
  const set = (k, v, explicit) => setForm((f) => ({ ...f, [k]: v, ...(explicit ? { [explicit]: true } : {}) }));

  const suggest = async () => {
    try {
      const r = await api.post(`/projects/${pid}/bgm/suggest`, { sceneId: sceneId || undefined, text: form.prompt });
      setForm((f) => ({ ...f, genre: r.genre, mood: r.mood, tempo: r.tempo, prompt: f.provider === 'replicate' ? r.prompt : f.prompt, genreExplicit: true, moodExplicit: true, tempoExplicit: true }));
      toast.ok(`雰囲気「${opts.moods[r.mood]}」・ジャンル「${opts.genres[r.genre]}」・テンポ${r.tempo}を提案しました`);
    } catch (e) { toast.error(e); }
  };
  const generate = async (params = form) => {
    setBusy(true);
    try {
      const r = await api.post(`/projects/${pid}/bgm/jobs`, params);
      setJobs((list) => [r.job, ...list]);
      if (r.job.status === 'failed') toast.error(`生成に失敗しました: ${r.job.error}`);
    } catch (e) { toast.error(e); }
    finally { setBusy(false); }
  };
  const save = async (j, name, ack) => {
    if (!ack) return toast.error('利用条件を確認してチェックを入れてください');
    try {
      const r = await api.post(`/projects/${pid}/bgm/jobs/${j.id}/save`, { name });
      setJobs((list) => list.filter((x) => x.id !== j.id));
      reloadAssets();
      toast.ok(`素材「${r.item.name}」として保存しました。シーンの「BGM再生」で選択できます`);
    } catch (e) { toast.error(e); }
  };
  const discard = async (j) => {
    try { await api.del(`/projects/${pid}/bgm/jobs/${j.id}`); setJobs((list) => list.filter((x) => x.id !== j.id)); } catch (e) { toast.error(e); }
  };

  return (
    <div className="bgm">
      <div className="bgm-form">
        <h2>BGMを生成</h2>
        <div className="providers">
          {opts.providers.map((p) => (
            <label key={p.id} className={`provider ${form.provider === p.id ? 'on' : ''} ${p.available ? '' : 'disabled'}`}>
              <input type="radio" name="provider" checked={form.provider === p.id} disabled={!p.available} onChange={() => set('provider', p.id)} />
              <div>
                <b>{p.label}</b> {!p.available && <span className="badge badge-private">未設定</span>}
                <div className="small">{p.note}</div>
                <div className={`small license ${p.terms.commercial ? 'license-ok' : 'license-warn'}`}>利用条件: {p.terms.summary}{p.terms.url && <> <a href={p.terms.url} target="_blank" rel="noreferrer noopener">規約</a></>}</div>
              </div>
            </label>
          ))}
        </div>
        <div className="row wrap">
          <select value={sceneId} onChange={(e) => setSceneId(e.target.value)} aria-label="雰囲気を読み取るシーン">
            <option value="">（指示文から推定）</option>
            {tree.scenes.filter((s) => s.node_type !== 'start').map((s) => <option key={s.id} value={s.id}>シーン: {s.name}</option>)}
          </select>
          <button className="btn btn-sm" onClick={suggest}>✨ シナリオの雰囲気から設定を提案</button>
        </div>
        <Field label={form.provider === 'replicate' ? '指示文（英語推奨）' : '指示文（雰囲気の推定に使用）'}>
          <textarea rows={3} value={form.prompt} onChange={(e) => set('prompt', e.target.value)} placeholder={form.provider === 'replicate' ? 'e.g. gentle piano under cherry blossoms, nostalgic' : '例: 放課後の教室、夕焼け、少し切ない'} />
        </Field>
        <div className="grid-2">
          <Field label="ジャンル"><select value={form.genre} onChange={(e) => set('genre', e.target.value, 'genreExplicit')}>{Object.entries(opts.genres).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label="雰囲気"><select value={form.mood} onChange={(e) => set('mood', e.target.value, 'moodExplicit')}>{Object.entries(opts.moods).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
          <Field label={`テンポ ${form.tempo} BPM`}><input type="range" min="50" max="180" value={form.tempo} onChange={(e) => set('tempo', Number(e.target.value), 'tempoExplicit')} /></Field>
          <Field label={`曲の長さ 約${form.duration}秒`} hint={form.provider === 'replicate' ? 'MusicGen は最大30秒' : 'ループに合わせて小節単位で調整されます'}>
            <input type="range" min="8" max={form.provider === 'replicate' ? 30 : 180} value={Math.min(form.duration, form.provider === 'replicate' ? 30 : 180)} onChange={(e) => set('duration', Number(e.target.value))} />
          </Field>
        </div>
        {form.provider === 'builtin' && (
          <Field label="シード値（任意）" hint="同じ設定・同じシード値なら同じ曲になります。空欄なら毎回ランダム">
            <input type="number" value={form.seed} onChange={(e) => set('seed', e.target.value)} />
          </Field>
        )}
        <button className="btn btn-primary" disabled={busy || !prov?.available} onClick={() => generate()}>{busy ? '生成中…' : '🎵 生成する'}</button>
        <p className="muted small">外部サービスが未設定でも、内蔵ジェネレーターまたは手持ちの音声ファイルのアップロード（「BGM」タブ）で利用できます。</p>
      </div>
      <div className="bgm-results">
        <h2>生成結果（未保存）</h2>
        {jobs.length === 0 && <p className="muted small">生成した曲はここで試聴し、気に入ったものを素材として保存できます。未保存の結果は24時間後に自動で削除されます。</p>}
        {jobs.map((j) => <JobCard key={j.id} j={j} opts={opts} onSave={save} onDiscard={discard} onRegenerate={() => generate({ ...j.params, provider: j.provider, seed: '', genreExplicit: true, moodExplicit: true, tempoExplicit: true })} />)}
      </div>
    </div>
  );
}

function JobCard({ j, opts, onSave, onDiscard, onRegenerate }) {
  const prov = opts.providers.find((p) => p.id === j.provider);
  const [name, setName] = useState(`${opts.moods[j.params.mood] || ''}な${opts.genres[j.params.genre] || ''}`);
  const [ack, setAck] = useState(false);
  const [loop, setLoop] = useState(true);
  const [vol, setVol] = useState(80);
  const audioRef = useRef(null);
  useEffect(() => { if (audioRef.current) audioRef.current.volume = vol / 100; }, [vol]);
  return (
    <div className="job">
      <div className="row wrap small">
        <b>{prov?.label}</b>
        <span>{opts.genres[j.params.genre]} / {opts.moods[j.params.mood]} / {j.params.tempo}BPM / {j.params.duration}秒</span>
        <span className="muted">{fmtDate(j.createdAt)}</span>
      </div>
      {j.status === 'running' && <div className="row"><div className="spinner spinner-sm" /> 生成中…（数十秒〜数分かかります）</div>}
      {j.status === 'failed' && <div className="error-box">⚠ 生成に失敗しました: {j.error}</div>}
      {j.status === 'done' && (
        <>
          <audio ref={audioRef} src={j.audioUrl} controls loop={loop} preload="auto" />
          <div className="row wrap small">
            <label className="check"><input type="checkbox" checked={loop} onChange={(e) => setLoop(e.target.checked)} /> ループ試聴</label>
            <label className="row">試聴音量 <input type="range" min="0" max="100" value={vol} onChange={(e) => setVol(Number(e.target.value))} /></label>
          </div>
          <div className="row wrap">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="素材名" className="grow" />
          </div>
          <label className="check small">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            利用条件を確認しました：{prov?.terms.commercial ? '商用利用可' : <b className="text-danger">商用利用に制限があります</b>}
          </label>
        </>
      )}
      <div className="row wrap">
        {j.status === 'done' && <button className="btn btn-sm btn-primary" onClick={() => onSave(j, name, ack)}>素材に保存</button>}
        <button className="btn btn-sm" onClick={onRegenerate}>🔁 再生成</button>
        <button className="btn btn-sm btn-danger-ghost" onClick={() => onDiscard(j)}>削除</button>
      </div>
    </div>
  );
}

export { KIND_LABELS };
