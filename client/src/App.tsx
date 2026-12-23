import { ConfigProvider } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { EltdRoutes } from './app/routes';

export function EltdApp() {
  return <ConfigProvider locale={zhCN}><EltdRoutes /></ConfigProvider>;
}
