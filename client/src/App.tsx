import { ConfigProvider, App as AntdApp } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { AppRouterProvider } from './router';
import 'antd/dist/reset.css';
import './style/base.css';

function App() {
  return (
    <ConfigProvider locale={zhCN}>
      <AntdApp>
        <AppRouterProvider />
      </AntdApp>
    </ConfigProvider>
  );
}

export default App;
