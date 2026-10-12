import { useParams } from 'react-router-dom';
import { fmtDate, assetUrl } from '../api.js';
import { useProject } from './context.js';
import { useEntityEditor } from '../useEntityEditor.js';
import { EditorShell } from './EditorShell.jsx';
import { AutoTextarea, Lightbox } from '../ui/ui.jsx';
import { UploadButton, RevisionsButton, isImage, KIND_LABELS } from './common.jsx';
import { useState } from 'react';

const pick = (it) => ({ title: it.title, body: it.body, attachments: it.attachments });
const toText = (d) => `タイトル: ${d.title}\n添付: ${(d.attachments || []).length}件\n\n${d.body}`;

export default function DocumentEditor() {
  const { id } = useParams();
  return <DocumentEditorInner key={id} id={id} />;
}

function DocumentEditorInner({ id }) {
  const { pid, canEdit, reloadTree, assets, tree } = useProject();
  const ed = useEntityEditor({
    pid, type: 'documents', id, pick, readOnly: !canEdit,
    onSaved: (it) => { if (tree.documents.find((d) => d.id === id)?.title !== it.title) reloadTree(); },
  });
  const [big, setBig] = useState(null);
  const d = ed.draft;
  const folder = ed.item && tree.folders.find((f) => f.id === ed.item.folderId);
  return (
    <EditorShell ed={ed} toText={toText} mergeField="body">
      {d && (
        <div className="editor-grid">
          <section className="editor-main">
            <input className="title-input" value={d.title} onChange={(e) => ed.setDraft({ title: e.target.value })} placeholder="タイトル" readOnly={!canEdit} aria-label="タイトル" />
            <AutoTextarea className="doc-body" value={d.body} onChange={(v) => ed.setDraft({ body: v })} minRows={18} readOnly={!canEdit}
              placeholder={canEdit ? '自由に書き込めます。入力内容は自動で保存されます。\n\n例）世界観、用語集、年表、プロット、キャラクター同士の関係メモ など' : ''} />
            <div className="attach">
              <div className="row">
                <h3>添付ファイル（{d.attachments.length}）</h3>
                <div className="spacer" />
                <UploadButton kinds={['image', 'background', 'sprite', 'audio']} label="画像・ファイルを添付" onUploaded={(items) => ed.setDraft((x) => ({ ...x, attachments: [...x.attachments, ...items.map((i) => i.id)] }))} />
              </div>
              {d.attachments.length === 0 && <p className="muted small">参考画像や資料ファイルを添付できます（画像: PNG/JPG/WebP、音声: MP3/OGG/WAV/M4A）。添付したファイルは素材一覧にも登録されます。</p>}
              <div className="gallery">
                {d.attachments.map((aid) => {
                  const a = assets.find((x) => x.id === aid);
                  return (
                    <figure key={aid} className="gallery-item">
                      {a ? (isImage(a) ? <img src={assetUrl(pid, a)} alt={a.name} onClick={() => setBig(a)} /> : <audio src={assetUrl(pid, a)} controls preload="none" />) : <div className="thumb-empty">削除済み</div>}
                      <figcaption>{a ? `${a.name}（${KIND_LABELS[a.kind]}）` : '素材が削除されています'}</figcaption>
                      {canEdit && <button className="gallery-del" onClick={() => ed.setDraft((x) => ({ ...x, attachments: x.attachments.filter((y) => y !== aid) }))} title="添付を外す（素材自体は残ります）">✕</button>}
                    </figure>
                  );
                })}
              </div>
            </div>
          </section>
          <aside className="editor-detail">
            <h3>詳細</h3>
            <dl className="meta">
              <dt>フォルダ</dt><dd>{folder?.name || '（最上位）'}</dd>
              <dt>文字数</dt><dd>{d.body.length.toLocaleString()} 文字</dd>
              <dt>最終更新</dt><dd>{fmtDate(ed.item?.updatedAt)}<br />{ed.item?.updatedByName}</dd>
              <dt>版</dt><dd>{ed.item?.version}</dd>
            </dl>
            <RevisionsButton type="documents" id={id} current={d} toText={toText} onRestored={ed.replaceItem} />
            {!canEdit && <p className="muted small">閲覧メンバーのため編集できません。</p>}
          </aside>
        </div>
      )}
      {big && <Lightbox src={assetUrl(pid, big)} alt={big.name} onClose={() => setBig(null)} />}
    </EditorShell>
  );
}
