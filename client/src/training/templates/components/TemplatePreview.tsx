// 展示模板校验结果以及阶段和任务预览。
import { Alert, Button, Modal, Card, List, Typography } from 'antd';
import { useSelector } from 'react-redux';
import { selectDraft, validateDraft } from '../model/template-editor-state';

export function Preview({ forPublish, close }: { forPublish: boolean; close: () => void }) {
  const draft = useSelector(selectDraft);
  if (!draft) return null;
  const errors = validateDraft(draft, forPublish);
  return <Modal title="校验并预览" open onCancel={close} footer={<Button onClick={close}>关闭</Button>}>
    {errors.length > 0 ? <List dataSource={errors} renderItem={({ id, message }) => <List.Item>
      <Button type="link" onClick={() => {
        close();
        // 等待对话框关闭后把焦点还给对应表单区域。
        requestAnimationFrame(() => {
          const field = document.getElementById(id);
          field?.scrollIntoView({ block: 'center' });
          (field instanceof HTMLInputElement ? field : field?.querySelector<HTMLElement>('input') ?? field?.querySelector('button'))?.focus();
        });
      }}>{message}</Button>
    </List.Item>} /> : <Alert type="success" title="表单校验通过" />}
    <Typography.Paragraph>{draft.name}</Typography.Paragraph>
    {draft.stages.map((stage, index) => <Card key={stage.id} size="small" title={(index + 1) + '. ' + stage.title}>
      <List dataSource={stage.tasks} renderItem={(task) => <List.Item>
        {task.sortOrder}. {task.title} · {task.type === 'READ' ? '阅读' : '实践'}
      </List.Item>} />
    </Card>)}
  </Modal>;
}
