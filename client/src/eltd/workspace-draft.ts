import { createContext } from 'react';

export const WorkspaceDraftContext = createContext<{
  isDirty: () => boolean;
  setDirty: (value: boolean) => void;
} | null>(null);
