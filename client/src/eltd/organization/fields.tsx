import { useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Form, Input, Modal, Select } from 'antd';
import type { ListQuery, Status } from '../api/organization';
import { statusOptions } from './options';

function errorMessage(error: unknown) {
  if (error && typeof error === 'object' && 'message' in error && typeof error.message === 'string') {
    return error.message;
  }
  return '操作失败，请重试';
}

export function QueryError({ error }: { error: unknown }) {
  return error ? <Alert type="error" showIcon title={errorMessage(error)} /> : null;
}

export function ListFilters({ onChange }: { onChange: (filter: Partial<ListQuery>) => void }) {
  return <>
    <Input.Search placeholder="搜索关键词" allowClear onSearch={(keyword) => onChange({ keyword: keyword.trim() || undefined })} />
    <Select placeholder="状态" allowClear options={statusOptions} style={{ width: 112 }}
      onChange={(status: Status | undefined) => onChange({ status })} />
  </>;
}

export function Editor<T extends object>({
  title, initial, children, close, save, disabled = false,
}: {
  title: string; initial: Partial<T>; children: ReactNode; close: () => void;
  save: (value: T) => Promise<unknown>; disabled?: boolean;
}) {
  const [form] = Form.useForm<T>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const submit = async (value: T) => {
    setBusy(true);
    setError(undefined);
    try {
      await save(value);
      close();
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  };
  return <Modal open title={title} onCancel={busy ? undefined : close} onOk={form.submit}
    confirmLoading={busy} okButtonProps={{ disabled }} cancelButtonProps={{ disabled: busy }} mask={{ closable: !busy }}>
    <Form<T> form={form} initialValues={initial} layout="vertical" onFinish={submit}>
      {children}
      <QueryError error={error} />
    </Form>
  </Modal>;
}
