// 提供通用表单弹窗、保存反馈及危险变更的二次确认。
import { Alert, Form, Modal } from 'antd';
import { useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { QueryError } from './QueryError';

type Confirmation = { title: string; description: string; okText: string };

export function FormEditor<T extends object>({
  title, initial, children, close, save, confirm, action, disabled = false,
}: {
  title: string; initial: Partial<T>; children: ReactNode; close: () => void;
  save: (value: T) => Promise<unknown>; disabled?: boolean;
  confirm?: (value: T) => Confirmation | undefined;
  action?: { text: string; danger?: boolean };
}) {
  const [form] = Form.useForm<T>();
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [error, setError] = useState<unknown>();
  const [pending, setPending] = useState<{ value: T; details: Confirmation }>();
  const persist = async (value: T) => {
    // 同一轮渲染内重复确认也只能发起一次保存。
    if (saving.current || disabled) return;
    saving.current = true;
    setBusy(true);
    setError(undefined);
    try {
      await save(value);
      close();
    } catch (error) {
      setPending(undefined);
      setError(error);
    } finally {
      saving.current = false;
      setBusy(false);
    }
  };
  // 首次提交冻结已校验的表单值，确认后提交这份快照。
  const submit = (value: T) => {
    if (saving.current || disabled || pending) return;
    const details = confirm?.(value);
    if (details) setPending({ value, details });
    else void persist(value);
  };
  return <Modal open title={pending?.details.title ?? title} okText={pending?.details.okText ?? action?.text ?? '保存'}
    cancelText={pending ? '返回编辑' : '取消'}
    onCancel={() => { if (!saving.current) { if (pending) setPending(undefined); else close(); } }}
    onOk={() => { if (!saving.current && !disabled) { if (pending) void persist(pending.value); else form.submit(); } }}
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
