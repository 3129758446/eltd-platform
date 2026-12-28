// 装配应用主题、语言和路由容器。
import { ConfigProvider, type ThemeConfig } from 'antd';
import zhCN from 'antd/locale/zh_CN';
import { EltdRoutes } from './routes';
import './workspace.css';

const workspaceTheme: ThemeConfig = {
  token: {
    colorPrimary: '#106c62',
    colorLink: '#0c675d',
    colorText: '#172838',
    colorTextSecondary: '#536676',
    colorBorder: '#d9e3e8',
    borderRadius: 8,
    fontFamily: '"Inter", "PingFang SC", "Microsoft YaHei", system-ui, sans-serif',
  },
  components: {
    Table: { headerBg: '#f3f7f8', headerColor: '#334b5b', rowHoverBg: '#f3f9f7' },
    Card: { headerFontSize: 15 },
  },
};

export function EltdApp() {
  return <ConfigProvider locale={zhCN} theme={workspaceTheme}><EltdRoutes /></ConfigProvider>;
}
