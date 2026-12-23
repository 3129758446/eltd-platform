import { useState } from 'react';
import type { ReactNode } from 'react';
import { Alert, Form, Input, Modal, Select, Tag } from 'antd';
import type { ListQuery, Status } from '../api/organization';
import { statusLabel, statusOptions } from './options';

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
    <Input.Search className="eltd-list-search" aria-label="搜索关键词" placeholder="搜索关键词" allowClear
      onSearch={(keyword) => onChange({ keyword: keyword.trim() || undefined })} />
    <Select aria-label="筛选状态" placeholder="状态" allowClear options={statusOptions} style={{ width: 112 }}
      onChange={(status: Status | undefined) => onChange({ status })} />
  </>;
}

export function StatusTag({ status }: { status: Status }) {
  return <Tag color={status === 'ACTIVE' ? 'success' : 'default'}>{statusLabel(status)}</Tag>;
}

type Confirmation = { title: string; description: string; okText: string };

export function Editor<T extends object>({
  title, initial, children, close, save, confirm, action, disabled = false,
}: {
  title: string; initial: Partial<T>; children: ReactNode; close: () => void;
  save: (value: T) => Promise<unknown>; disabled?: boolean;
  confirm?: (value: T) => Confirmation | undefined;
  action?: { text: string; danger?: boolean };
}) {
  const [form] = Form.useForm<T>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState<{ value: T; details: Confirmation }>();
  const persist = async (value: T) => {
    setBusy(true);
    setError(undefined);
    try {
      await save(value);
      close();
    } catch (error) {
      setPending(undefined);
      setError(error);
    } finally {
      setBusy(false);
    }
  };
  const submit = (value: T) => {
    if (busy || disabled || pending) return;
    const details = confirm?.(value);
    if (details) setPending({ value, details });
    else void persist(value);
  };
  return <Modal open title={pending?.details.title ?? title} okText={pending?.details.okText ?? action?.text ?? '保存'}
    cancelText={pending ? '返回编辑' : '取消'}
    onCancel={() => { if (!busy) { if (pending) setPending(undefined); else close(); } }}
    onOk={() => { if (!busy && !disabled) { if (pending) void persist(pending.value); else form.submit(); } }}
    confirmLoading={busy} okButtonProps={{ disabled, danger: Boolean(pending) || action?.danger }}
    cancelButtonProps={{ disabled: busy }} closable={!busy} keyboard={!busy} mask={{ closable: !busy && !pending }}>
    {pending && <Alert showIcon type="warning" title={pending.details.description} />}
    <div hidden={Boolean(pending)}>
      <Form<T> form={form} initialValues={initial} layout="vertical" onFinish={submit}>
        {children}
        <QueryError error={error} />
      </Form>
    </div>
  </Modal>;
}
