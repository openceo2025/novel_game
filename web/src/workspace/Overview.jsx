import { Link } from 'react-router-dom';
import { assetUrl, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { IMAGE_KINDS } from './common.jsx';

export default function Overview() {
  const { pid, project, tree, assets, characters, isAdmin, openPreview, canEdit } = useProject();
  const sceneCount = tree.scenes.filter((s) => s.node_type !== 'start').length;
  const hasCharImage = assets.some((a) => a.characterId && IMAGE_KINDS.includes(a.kind));
  const hasBg = assets.some((a) => a.kind === 'background');
  const hasEnding = tree.scenes.some((s) => s.node_type === 'ending');
  const steps = [
    { done: tree.documents.length > 0, label: '設定資料を書く', to: 'worldbook', desc: '世界観やプロットを「設定資料」にまとめます' },
    { done: characters.length > 0, label: 'キャラクターを登録する', to: 'characters', desc: 'プロフィール・口調などを登録します' },
    { done: hasCharImage, label: '立ち絵・表情差分をアップロードする', to: 'characters', desc: 'キャラクター設定画面から画像を追加します' },
    { done: hasBg, label: '背景画像・BGMを用意する', to: 'assets', desc: '素材管理でアップロード、またはBGMを生成します' },
    { done: sceneCount > 1 || tree.scenes.some((s) => s.node_type === 'scene' && s.version > 1), label: 'シナリオを書く', to: 'scenario', desc: 'シーンにセリフ・背景・立ち絵を設定します' },
    { done: hasEnding, label: '選択肢・分岐とエンディングを設定する', to: 'graph', desc: '分岐図でシーン同士をつなぎます' },
    { done: false, label: 'プレビューで遊んで確認する', action: () => openPreview(), desc: '完成版に近い画面でテストプレイ' },
    { done: project.visibility === 'public', label: '公開してURLを共有する', to: 'publish', desc: isAdmin ? 'PC・スマホのブラウザで誰でも遊べます' : '公開は管理者が行います' },
  ];
  const thumb = project.thumbnailAssetId && assets.find((a) => a.id === project.thumbnailAssetId);
  return (
    <div className="pad overview">
      <div className="ov-hero">
        <div className="ov-thumb" style={thumb ? { backgroundImage: `url("${assetUrl(pid, thumb)}")` } : undefined}>{!thumb && project.title.slice(0, 2)}</div>
        <div className="grow">
          <h1>{project.title}</h1>
          <div className="row wrap small">
            {project.genre && <span className="chip">{project.genre}</span>}
            <span>最終更新 {fmtDate(project.updatedAt)}</span>
            <span>メンバー {project.members.length}人</span>
          </div>
          <p className="ov-synopsis">{project.synopsis || <span className="muted">あらすじは「作品設定」で入力できます。</span>}</p>
          <div className="row wrap">
            <button className="btn btn-primary" onClick={() => openPreview()}>▶ プレビューでプレイ</button>
            {isAdmin && <Link className="btn" to={`/p/${pid}/settings`}>作品設定</Link>}
          </div>
        </div>
      </div>
      <div className="ov-stats">
        <Link to={`/p/${pid}/worldbook`} className="stat"><b>{tree.documents.length}</b><span>資料</span></Link>
        <Link to={`/p/${pid}/characters`} className="stat"><b>{characters.length}</b><span>キャラクター</span></Link>
        <Link to={`/p/${pid}/scenario`} className="stat"><b>{sceneCount}</b><span>シーン</span></Link>
        <Link to={`/p/${pid}/assets`} className="stat"><b>{assets.length}</b><span>素材</span></Link>
        <Link to={`/p/${pid}/graph`} className="stat"><b>{tree.scenes.filter((s) => s.node_type === 'ending').length}</b><span>エンディング</span></Link>
      </div>
      <h2>制作の進め方</h2>
      {!canEdit && <p className="muted">あなたは閲覧メンバーです。資料・シナリオの閲覧とプレビューができます。</p>}
      <ol className="checklist">
        {steps.map((s, i) => (
          <li key={i} className={s.done ? 'done' : ''}>
            <span className="check-mark">{s.done ? '✓' : i + 1}</span>
            <div className="grow">
              {s.to ? <Link to={`/p/${pid}/${s.to}`}>{s.label}</Link> : <button className="link-btn" onClick={s.action}>{s.label}</button>}
              <div className="small muted">{s.desc}</div>
            </div>
          </li>
        ))}
      </ol>
    </div>
  );
}
