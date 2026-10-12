import { createContext, useContext } from 'react';

export const ProjectCtx = createContext(null);
export const useProject = () => useContext(ProjectCtx);

export const STATUS_LABEL = {
  idle: '',
  dirty: '未保存の変更あり',
  saving: '保存中…',
  saved: '保存済み',
  error: '保存失敗',
  offline: 'オフライン（再試行中）',
  conflict: '競合あり（要確認）',
  readonly: '閲覧のみ',
};
