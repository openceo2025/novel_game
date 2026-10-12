// 公開ゲームを1つのHTMLファイルで遊べるようにする単体版のエントリ（サーバー不要）
import { createRoot } from 'react-dom/client';
import Player from './game/Player.jsx';
import './styles.css';

window.__NGS_STANDALONE__ = true;
const game = JSON.parse(document.getElementById('ngs-game').textContent);

createRoot(document.getElementById('ngs-root')).render(
  <div className="play-page">
    <Player game={game} mode="public" />
  </div>,
);
