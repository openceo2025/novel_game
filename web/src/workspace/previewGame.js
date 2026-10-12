import { useMemo } from 'react';
import { assetUrl } from '../api.js';
import { useProject } from './context.js';

/** エディタ内プレビュー用に、ゲームエンジンが扱う形式のデータを組み立てる */
export function usePreviewGame(scenes) {
  const { pid, project, assets, characters } = useProject();
  return useMemo(() => {
    const amap = {};
    for (const a of assets) amap[a.id] = { ...a, url: assetUrl(pid, a) };
    return {
      project: { id: pid, title: project.title },
      settings: project.settings,
      startSceneId: scenes.find((s) => s.node_type === 'start')?.id ?? null,
      scenes,
      characters: characters.map((c) => ({ id: c.id, name: c.data.displayName || c.name, color: c.data.color })),
      assets: amap,
    };
  }, [pid, project, assets, characters, scenes]);
}

/** API のシーン形式 → エンジン形式 */
export const toEngineScene = (s) => ({ id: s.id, name: s.name, node_type: s.nodeType, data: s.data });
