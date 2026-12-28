// 供编辑页面向工作区登记未保存修改，以便离页时提示。
import { createContext } from 'react';

export const WorkspaceDraftContext = createContext<{
  isDirty: () => boolean;
  setDirty: (value: boolean) => void;
} | null>(null);
