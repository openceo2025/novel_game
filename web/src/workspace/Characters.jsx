import { useParams, useNavigate } from 'react-router-dom';
import { api, assetUrl, fmtDate } from '../api.js';
import { useProject } from './context.js';
import { useEntityEditor } from '../useEntityEditor.js';
import { EditorShell } from './EditorShell.jsx';
import { AutoTextarea, Empty, Field, useToast } from '../ui/ui.jsx';
import { UploadButton, RevisionsButton, IMAGE_KINDS } from './common.jsx';
import AssetCard from './AssetCard.jsx';

export const CHAR_FIELDS = [
  ['reading', '読み方・別名', 'input'],
  ['displayName', 'ゲーム内の表示名', 'input', '空欄ならキャラクター名を表示'],
  ['age', '年齢', 'input'],
  ['gender', '性別（任意）', 'input'],
  ['profile', '身長などのプロフィール', 'text', '身長・誕生日・血液型・所属など'],
  ['personality', '性格', 'text'],
  ['speech', '口調・話し方', 'text', '語尾や口癖、話すテンポなど'],
  ['firstPerson', '一人称', 'input'],
  ['secondPerson', '二人称', 'input'],
  ['likes', '好きなもの', 'text'],
  ['dislikes', '苦手なもの', 'text'],
  ['background', '生い立ち・過去', 'text'],
  ['relationships', '他のキャラクターとの関係', 'text'],
  ['role', '物語での役割', 'text'],
  ['free', '自由記入欄', 'text'],
  ['memo', 'メモ', 'text'],
];

const pick = (it) => ({ name: it.name, data: it.data });
const toText = (d) => [`キャラクター名: ${d.name}`, ...CHAR_FIELDS.map(([k, l]) => `${l}: ${d.data?.[k] ?? ''}`), `名前の色: ${d.data?.color ?? ''}`].join('\n');

function useCreateCharacter() {
  const { pid, tree, reloadTree, reloadCharacters } = useProject();
  const nav = useNavigate();
  const toast = useToast();
  return async () => {
    try {
      const folderId = tree.folders.find((f) => f.kind === 'character')?.id ?? null;
      const r = await api.post(`/projects/${pid}/characters`, { name: '新しいキャラクター', folderId, data: { color: '#e86a92' } });
      await Promise.all([reloadTree(), reloadCharacters()]);
      nav(`/p/${pid}/character/${r.item.id}`);
    } catch (e) { toast.error(e); }
  };
}

export function CharacterList() {
  const { pid, characters, assets, canEdit } = useProject();
  const nav = useNavigate();
  const create = useCreateCharacter();
  return (
    <div className="pad">
      <div className="page-head">
        <h1>キャラクター</h1>
        {canEdit && <button className="btn btn-primary" onClick={create}>＋ キャラクターを追加</button>}
      </div>
      {characters.length === 0 ? (
        <Empty icon="👤" title="キャラクターが登録されていません" action={canEdit && <button className="btn btn-primary" onClick={create}>最初のキャラクターを登録</button>}>
          プロフィールや口調、立ち絵・表情差分の画像を登録すると、シナリオでセリフの話者や立ち絵として選べるようになります。
        </Empty>
      ) : (
        <div className="char-grid">
          {characters.map((c) => {
            const imgs = assets.filter((a) => a.characterId === c.id && IMAGE_KINDS.includes(a.kind));
            const main = imgs.find((a) => a.id === c.data.mainImageId) || imgs[0];
            return (
              <button key={c.id} className="char-card" onClick={() => nav(`/p/${pid}/character/${c.id}`)}>
                <div className="char-img">{main ? <img src={assetUrl(pid, main)} alt="" loading="lazy" /> : <span>{c.name[0]}</span>}</div>
                <div className="char-name" style={{ color: c.data.color }}>{c.name}</div>
                {c.data.reading && <div className="small muted">{c.data.reading}</div>}
                <div className="small char-role">{c.data.role || c.data.personality || ''}</div>
                <div className="small muted">画像 {imgs.length}枚</div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function CharacterEditor() {
  const { id } = useParams();
  return <CharacterEditorInner key={id} id={id} />;
}

function CharacterEditorInner({ id }) {
  const { pid, canEdit, assets, reloadTree, reloadCharacters } = useProject();
  const ed = useEntityEditor({ pid, type: 'characters', id, pick, readOnly: !canEdit, onSaved: () => { reloadTree(); reloadCharacters(); } });
  const d = ed.draft;
  const setField = (k, v) => ed.setDraft((x) => ({ ...x, data: { ...x.data, [k]: v } }));
  const images = assets.filter((a) => a.characterId === id && IMAGE_KINDS.includes(a.kind));
  const main = d && (images.find((a) => a.id === d.data.mainImageId) || images[0]);

  return (
    <EditorShell ed={ed} toText={toText}>
      {d && (
        <div className="editor-grid">
          <section className="editor-main">
            <div className="char-head">
              <div className="char-head-img">{main ? <img src={assetUrl(pid, main)} alt="" /> : <span>{d.name[0]}</span>}</div>
              <div className="grow">
                <input className="title-input" value={d.name} onChange={(e) => ed.setDraft({ name: e.target.value })} placeholder="キャラクター名" readOnly={!canEdit} aria-label="キャラクター名" style={{ color: d.data.color }} />
                <div className="row wrap">
                  <label className="row small">名前の色 <input type="color" value={d.data.color || '#e86a92'} onChange={(e) => setField('color', e.target.value)} disabled={!canEdit} /></label>
                  <span className="muted small">未入力の項目は空欄のままで構いません。入力内容は自動保存されます。</span>
                </div>
              </div>
            </div>
            <div className="char-fields">
              {CHAR_FIELDS.map(([k, label, type, hint]) => (
                <Field key={k} label={label} hint={hint} className={type === 'text' ? 'field-wide' : ''}>
                  {type === 'input'
                    ? <input value={d.data[k] || ''} onChange={(e) => setField(k, e.target.value)} readOnly={!canEdit} />
                    : <AutoTextarea value={d.data[k] || ''} onChange={(v) => setField(k, v)} minRows={2} readOnly={!canEdit} />}
                </Field>
              ))}
            </div>

            <div className="char-images">
              <div className="row wrap">
                <h2>イラスト・表情差分（{images.length}）</h2>
                <div className="spacer" />
                <UploadButton kinds={['sprite', 'expression', 'image']} characterId={id} label="画像をアップロード" />
              </div>
              {images.length === 0 ? (
                <Empty icon="🖼" title="画像がまだありません">
                  PCやスマートフォンに保存されている PNG / JPG / WebP 画像をアップロードできます。<br />
                  「キャラクター立ち絵」「表情差分」として登録すると、シナリオで立ち絵として選択できます。背景が透過されたPNGがおすすめです。
                </Empty>
              ) : (
                // 入力中にカードが再マウントされないよう、グループ分けせず1つのグリッドに表示（登録順）
                <div className="asset-grid">
                  {images.map((a) => (
                    <div key={a.id} className="asset-wrap">
                      <AssetCard asset={a} showCharacter={false} />
                      {canEdit && (
                        <label className="check small main-check">
                          <input type="radio" name="mainImage" checked={main?.id === a.id} onChange={() => setField('mainImageId', a.id)} /> 代表画像にする
                        </label>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
          <aside className="editor-detail">
            <h3>詳細</h3>
            <dl className="meta">
              <dt>最終更新</dt><dd>{fmtDate(ed.item?.updatedAt)}<br />{ed.item?.updatedByName}</dd>
              <dt>画像</dt><dd>{images.length}枚（立ち絵 {images.filter((a) => a.kind === 'sprite').length} / 表情差分 {images.filter((a) => a.kind === 'expression').length}）</dd>
            </dl>
            <RevisionsButton type="characters" id={id} current={d} toText={toText} onRestored={(it) => { ed.replaceItem(it); reloadCharacters(); }} />
            <div className="info-box small">
              <b>ヒント</b>
              <ul>
                <li>表情差分には「表情」欄に「笑顔」「怒り」などを入力すると分類されます。</li>
                <li>「立ち絵の位置・サイズ」で、ゲーム画面での既定の表示位置を調整できます。</li>
                <li>シナリオの「立ち絵表示」でこのキャラクターを選ぶと、ここで登録した画像から選べます。</li>
              </ul>
            </div>
          </aside>
        </div>
      )}
    </EditorShell>
  );
}
