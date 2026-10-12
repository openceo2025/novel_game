import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api } from '../api.js';
import Player from '../game/Player.jsx';
import { Spinner } from '../ui/ui.jsx';

// 公開ゲームのプレイ画面（ログイン不要。制作データにはアクセスしない）
export default function PlayPage() {
  const { slug } = useParams();
  const [game, setGame] = useState(null);
  const [error, setError] = useState(null);
  useEffect(() => {
    api.get(`/public/${slug}`, { allow401: true }).then((r) => {
      setGame(r.game);
      document.title = r.game.project.title;
    }, setError);
  }, [slug]);
  if (error) {
    return (
      <div className="play-page play-error">
        <div>
          <h1>ゲームを開けません</h1>
          <p>{error.status === 0 ? error.message : 'このゲームは公開されていないか、URLが変更・無効化されています。'}</p>
        </div>
      </div>
    );
  }
  if (!game) return <div className="play-page"><Spinner label="ゲームを読み込み中…" /></div>;
  return (
    <div className="play-page">
      <Player game={game} mode="public" />
    </div>
  );
}
