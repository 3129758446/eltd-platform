/* 
模块：应用布局壳
定位：提供侧边导航/顶部用户菜单/错误提醒容器，插槽渲染页面内容
数据流：父级通过 props 传入当前路由 key、用户信息与错误消息及导航/退出回调
用法：受保护路由包裹 Outlet，集中管理导航与退出确认
学习要点：导航前清空全局错误；退出时弹出二次确认 Popconfirm
*/
import {
  DownOutlined,
  LockOutlined,
  LogoutOutlined,
  MenuOutlined,
  UserOutlined,
} from "@ant-design/icons";
import {
  Alert,
  Button,
  Dropdown,
  Flex,
  Form,
  Input,
  Layout,
  Menu,
  Modal,
  Popconfirm,
  Space,
  Typography,
  message,
} from "antd";
import type { MenuProps } from "antd";
import { useState, type ReactNode } from "react";
import { changePassword } from "../api";
import type { RouteKey } from "../router";
import { navItems } from "../router/nav-config";
import type { User } from "../types";
import { parseMaybeChinese } from "../utils/text";

const { Header, Sider, Content } = Layout;

export function AppShell({
  route,
  user,
  error,
  onNavigate,
  onLogout,
  children,
}: {
  route: RouteKey;
  user: User;
  error: string;
  onNavigate: (route: RouteKey) => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [passwordForm] = Form.useForm<{
    oldPassword: string;
    newPassword: string;
    confirmPassword: string;
  }>();
  const [logoutConfirmOpen, setLogoutConfirmOpen] = useState(false);
  const [siderCollapsed, setSiderCollapsed] = useState(false);
  const [passwordModalOpen, setPasswordModalOpen] = useState(false);
  const [passwordSubmitting, setPasswordSubmitting] = useState(false);

  // 过滤出当前用户有权限的导航项
  const visibleNavItems = navItems.filter((item) =>
    user.permissions.includes(item.permission),
  );

  const userMenuItems: MenuProps["items"] = [
    {
      key: "password",
      icon: <LockOutlined />,
      label: "修改密码",
      onClick: () => {
        passwordForm.resetFields();
        setPasswordModalOpen(true);
      },
    },
    {
      key: "logout",
      icon: <LogoutOutlined />,
      label: "退出登录",
      danger: true,
      onClick: () => setLogoutConfirmOpen(true),
    },
  ];

  const handleChangePassword = async () => {
    const values = await passwordForm.validateFields();
    setPasswordSubmitting(true);
    try {
      await changePassword({
        oldPassword: values.oldPassword,
        newPassword: values.newPassword,
      });
      message.success("密码已修改");
      setPasswordModalOpen(false);
      passwordForm.resetFields();
    } catch (error) {
      message.error(error instanceof Error ? error.message : "密码修改失败");
    } finally {
      setPasswordSubmitting(false);
    }
  };

  return (
    <Layout className="full-height">
      <Sider
        breakpoint="lg"
        collapsible
        collapsed={siderCollapsed}
        collapsedWidth={0}
        trigger={null}
        onCollapse={setSiderCollapsed}
        theme="light"
        style={{
          position: "sticky",
          top: 0,
          height: "100vh",
          overflowY: "auto",
          overflowX: "hidden",
        }}
      >
        <Typography.Text strong style={{ display: "block", padding: 16 }}>
          学习管理平台
        </Typography.Text>
        <Menu
          // 菜单项来源于权限配置，后续新增页面时只需要补配置即可。
          mode="inline"
          selectedKeys={[route === "login" ? "dashboard" : route]}
          items={visibleNavItems.map((item) => ({
            key: item.key,
            icon: item.icon,
            label: item.label,
            onClick: () => onNavigate(item.key),
          }))}
        />
      </Sider>

      <Layout style={{ minWidth: 0 }}>
        <Header style={{ paddingInline: 24 }}>
          <Flex align="center" justify="space-between" style={{ height: "100%" }}>
            <Button
              icon={<MenuOutlined />}
              aria-label={siderCollapsed ? "展开侧边栏" : "收起侧边栏"}
              onClick={() => setSiderCollapsed((collapsed) => !collapsed)}
            />

            <Popconfirm
              // 退出登录既出现在下拉菜单中，又由 Popconfirm 包裹，避免误触直接退出。
              title="确认退出登录吗？"
              description="退出后需要重新登录才能继续操作。"
              open={logoutConfirmOpen}
              onConfirm={() => {
                setLogoutConfirmOpen(false);
                onLogout();
              }}
              onCancel={() => setLogoutConfirmOpen(false)}
              okText="确认"
              cancelText="取消"
              placement="bottomRight"
            >
              <Dropdown
                menu={{ items: userMenuItems }}
                trigger={["click"]}
                placement="bottomRight"
                onOpenChange={(open) => {
                  if (open) {
                    setLogoutConfirmOpen(false);
                  }
                }}
              >
                <Button>
                  <Space>
                    <UserOutlined />
                    {parseMaybeChinese(user.name || user.username || "管理员")}
                    <DownOutlined />
                  </Space>
                </Button>
              </Dropdown>
            </Popconfirm>
          </Flex>
        </Header>

        <Content className="app-content">
          {/* 错误提示固定放在内容区顶部，让各业务页不用重复写 Alert。 */}
          {error ? (
            <Alert
              message={error}
              type="error"
              showIcon
              style={{ marginBottom: 16 }}
            />
          ) : null}
          {children}
        </Content>
      </Layout>
      <Modal
        open={passwordModalOpen}
        title="修改密码"
        onCancel={() => {
          if (!passwordSubmitting) {
            setPasswordModalOpen(false);
          }
        }}
        onOk={() => {
          void handleChangePassword();
        }}
        confirmLoading={passwordSubmitting}
        okText="保存"
        cancelText="取消"
        centered
        destroyOnHidden // 隐藏时销毁 Modal 内部组件，避免残留表单状态
      >
        <Form form={passwordForm} layout="vertical">
          <Form.Item
            label="原密码"
            name="oldPassword"
            rules={[{ required: true, message: "请输入原密码" }]}
          >
            <Input.Password placeholder="请输入原密码" />
          </Form.Item>
          <Form.Item
            label="新密码"
            name="newPassword"
            rules={[
              { required: true, message: "请输入新密码" },
              { min: 6, message: "新密码至少需要 6 位" },
            ]}
          >
            <Input.Password placeholder="请输入新密码" />
          </Form.Item>
          <Form.Item
            label="确认新密码"
            name="confirmPassword"
            dependencies={["newPassword"]}
            rules={[
              { required: true, message: "请再次输入新密码" },
              ({ getFieldValue }) => ({
                validator(_, value) {
                  if (!value || getFieldValue("newPassword") === value) {
                    return Promise.resolve();
                  }
                  return Promise.reject(new Error("两次输入的新密码不一致"));
                },
              }),
            ]}
          >
            <Input.Password placeholder="请再次输入新密码" />
          </Form.Item>
        </Form>
      </Modal>
    </Layout>
  );
}
