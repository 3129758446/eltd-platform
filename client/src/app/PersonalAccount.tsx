import { Alert, Button, Descriptions, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { useChangePasswordMutation } from '../api';
import type { CurrentUser } from '../api/session';

type PasswordFields = { oldPassword: string; newPassword: string; confirmPassword: string };

export function PersonalAccount({ user, hasUnsavedDraft, disabled, onPasswordChanged }: {
  user: CurrentUser; hasUnsavedDraft: () => boolean; disabled: boolean; onPasswordChanged: () => void;
}) {
  const [dialog, setDialog] = useState<{ unsavedDraft: boolean } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [form] = Form.useForm<PasswordFields>();
  const [changePassword, state] = useChangePasswordMutation();
  const close = () => {
    if (state.isLoading) return;
    if (confirming) {
      setConfirming(false);
      return;
    }
    setDialog(null);
    state.reset();
  };
  const submit = async ({ oldPassword, newPassword }: PasswordFields) => {
    if (!confirming) {
      state.reset();
      setConfirming(true);
      return;
    }
    const result = await changePassword({ oldPassword, newPassword });
    if ('error' in result) setConfirming(false);
    else onPasswordChanged();
  };

  return <>
    <Button type="text" disabled={disabled} onClick={() => setDialog({ unsavedDraft: hasUnsavedDraft() })}>个人中心</Button>
    <Modal title={confirming ? '确认修改密码？' : '个人中心'} open={dialog !== null} onCancel={close}
      footer={confirming ? undefined : null} okText="确认修改密码" cancelText="返回编辑" onOk={form.submit}
      okButtonProps={{ danger: true }} cancelButtonProps={{ disabled: state.isLoading }} confirmLoading={state.isLoading}
      destroyOnHidden closable={!state.isLoading} keyboard={!state.isLoading} mask={{ closable: false }}>
      {confirming && <Space orientation="vertical">
        <Alert type="warning" showIcon title="修改密码后，所有设备上的会话都会退出，请使用新密码重新登录。" />
        {dialog?.unsavedDraft && <Alert type="warning" showIcon title="退出后，当前表单中未保存的内容将丢失。" />}
      </Space>}
      {!confirming && <Descriptions size="small" column={1} items={[
        { key: 'username', label: user.employeeId ? '工号' : '用户名', children: user.username },
        { key: 'displayName', label: '显示名称', children: user.displayName },
      ]} />}
      <Form<PasswordFields> form={form} layout="vertical" clearOnDestroy disabled={state.isLoading}
        style={{ display: confirming ? 'none' : undefined }}
        onFinish={submit} onFinishFailed={() => setConfirming(false)}>
        <Form.Item label="当前密码" name="oldPassword" rules={[
          { required: true, message: '请输入当前密码' },
          { max: 128, message: '当前密码最多 128 个字符' },
        ]}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item label="新密码" name="newPassword" rules={[
          { required: true, message: '请输入新密码' },
          { min: 8, max: 128, message: '新密码长度应为 8–128 个字符' },
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        <Form.Item label="确认新密码" name="confirmPassword" dependencies={['newPassword']} rules={[
          { required: true, message: '请再次输入新密码' },
          ({ getFieldValue }) => ({
            validator: (_, value: string | undefined) => !value || value === getFieldValue('newPassword')
              ? Promise.resolve()
              : Promise.reject(new Error('两次输入的新密码不一致')),
          }),
        ]}>
          <Input.Password autoComplete="new-password" />
        </Form.Item>
        {state.isError && <Alert type="error" showIcon style={{ marginBottom: 16 }}
          title={state.error && 'message' in state.error ? state.error.message : '修改密码失败，请重试'} />}
        <Space>
          <Button type="primary" htmlType="submit" loading={state.isLoading}>修改密码</Button>
          <Button onClick={close}>取消</Button>
        </Space>
      </Form>
    </Modal>
  </>;
}
