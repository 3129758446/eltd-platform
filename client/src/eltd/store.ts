import { configureStore } from '@reduxjs/toolkit';
import { eltdApi } from './api';

export const store = configureStore({
  reducer: { [eltdApi.reducerPath]: eltdApi.reducer },
  middleware: (getDefaultMiddleware) => getDefaultMiddleware().concat(eltdApi.middleware),
});
