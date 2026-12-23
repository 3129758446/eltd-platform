import { Alert, Button, Descriptions, Form, Input, Modal, Space } from 'antd';
import { useState } from 'react';
import { useChangePasswordMutation } from '../api';
import type { CurrentUser } from '../api/session';

type PasswordFields = { oldPassword: string; newPassword: string; confirmPassword: string };

export function PersonalAccount({ user, hasUnsavedDraft, disabled, onPasswordChanged }: {
  user: CurrentUser; hasUnsavedDraft: () => boolean; disabled: boolean; onPasswordChanged: () => void;
}) {
  const [dialog, setDialog] = useState<{ unsavedDraft: boolean } | null>(null);
  const [changePassword, state] = useChangePasswordMutation();
  const close = () => {
    if (state.isLoading) return;
    setDialog(null);
    state.reset();
  };
  const submit = async ({ oldPassword, newPassword }: PasswordFields) => {
    const result = await changePassword({ oldPassword, newPassword });
    if (!('error' in result)) onPasswordChanged();
  };

  return <>
    <Button type="text" disabled={disabled} onClick={() => setDialog({ unsavedDraft: hasUnsavedDraft() })}>个人中心</Button>
    <Modal title="个人中心" open={dialog !== null} onCancel={close} footer={null}
      destroyOnHidden closable={!state.isLoading} keyboard={!state.isLoading} mask={{ closable: false }}>
      <Descriptions size="small" column={1} items={[
        { key: 'username', label: '用户名', children: user.username },
        { key: 'displayName', label: '显示名称', children: user.displayName },
      ]} />
      <Form<PasswordFields> layout="vertical" clearOnDestroy disabled={state.isLoading} onFinish={submit}>
        {dialog?.unsavedDraft && <Alert type="warning" showIcon title="当前有未保存的草稿，修改密码后退出会丢失未保存的内容。" />}
        <Alert type="info" showIcon title="修改密码后，所有设备上的会话都会退出。" style={{ marginBottom: 16 }} />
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
