// 启动 React 应用，并挂载全局 Redux Provider。
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider } from 'react-redux';
import { EltdApp } from './app/App';
import { store } from './store';
import 'antd/dist/reset.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Provider store={store}>
      <EltdApp />
    </Provider>
  </StrictMode>,
);
