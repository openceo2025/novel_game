// 背景・立ち絵の描画（ゲーム本体とエディタのプレビューで共用）
import { useEffect, useRef, useState } from 'react';

export function StageView({ game, stage, effect, children }) {
  const bg = stage?.bg;
  const [layers, setLayers] = useState(() => (bg ? [bg] : []));
  const lastKey = useRef(bg?.key);
  useEffect(() => {
    if (bg?.key === lastKey.current) return;
    lastKey.current = bg?.key;
    if (!bg) return setLayers([]);
    if (bg.transition === 'none') return setLayers([bg]);
    setLayers((l) => [...l.slice(-1), bg]);
    const t = setTimeout(() => setLayers([bg]), (bg.duration || 600) + 50);
    return () => clearTimeout(t);
  }, [bg]);

  const sprites = Object.entries(stage?.sprites || {});
  return (
    <div className={`stage ${effect?.name === 'shake' ? 'fx-shake' : ''}`} style={effect?.name === 'shake' ? { animationDuration: `${effect.ms}ms` } : undefined}>
      {layers.map((l, i) => {
        const a = game.assets[l.assetId];
        return a ? (
          <img key={l.key} className="stage-bg" src={a.url} alt="" draggable={false}
            style={i > 0 || (layers.length === 1 && l.transition !== 'none') ? { animation: `fadeIn ${l.duration || 600}ms ease both` } : undefined} />
        ) : null;
      })}
      {!layers.length && <div className="stage-bg stage-bg-empty" />}
      {sprites.map(([k, s]) => {
        const a = game.assets[s.assetId];
        if (!a) return null;
        return (
          <img
            key={`${k}:${s.key}`}
            className={`sprite ${s.leaving ? 'sprite-leave' : s.transition === 'fade' ? 'sprite-enter' : ''}`}
            src={a.url}
            alt=""
            draggable={false}
            style={{ left: `${s.x}%`, bottom: `${s.y}%`, height: `${s.scale}%` }}
          />
        );
      })}
      {effect && (effect.name === 'flash' || effect.name === 'fade_black' || effect.name === 'fade_white') && (
        <div key={effect.id} className={`fx-overlay fx-${effect.name}`} style={{ animationDuration: `${effect.ms}ms` }} />
      )}
      {children}
    </div>
  );
}
