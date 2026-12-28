// 编辑培养模板的名称、适用岗位和说明。
import { Form, Input, Select } from 'antd';
import { memo } from 'react';
import { useDispatch, useSelector } from 'react-redux';
import { useTemplatePositionOptionsQuery } from '../../../api/templates';
import { QueryError } from '../../../components/QueryError';
import { selectWritable, editorActions, selectContent } from '../model/template-editor-state';
import type { EditorRoot } from '../model/template-editor-state';

export const HeaderFields = memo(function HeaderFields() {
  const fields = useSelector((state: EditorRoot) => selectContent(state)?.fields);
  const writable = useSelector(selectWritable);
  const positions = useTemplatePositionOptionsQuery();
  const dispatch = useDispatch();
  if (!fields) return null;
  return <>
    <QueryError error={positions.error} />
    <Form.Item label="模板名称">
      <Input id="template-name" aria-label="模板名称" value={fields.name} maxLength={120}
        onChange={(e) => dispatch(editorActions.edited({ type: 'fields', patch: { name: e.target.value }, group: 'name' }))}
        onBlur={() => dispatch(editorActions.endEditGroup())} />
    </Form.Item>
    <Form.Item label="适用岗位">
      <Select aria-label="适用岗位" value={fields.positionId ?? undefined} allowClear
        loading={positions.isFetching} disabled={!writable || Boolean(positions.error)}
        options={positions.error ? [] : positions.data?.map((p) => ({ value: p.id, label: p.name, disabled: p.status !== 'ACTIVE' }))}
        onChange={(positionId) => dispatch(editorActions.edited({ type: 'fields', patch: { positionId: positionId ?? null } }))} />
    </Form.Item>
    <Form.Item label="说明">
      <Input.TextArea aria-label="说明" value={fields.description} maxLength={1000}
        onChange={(e) => dispatch(editorActions.edited({ type: 'fields', patch: { description: e.target.value }, group: 'description' }))}
        onBlur={() => dispatch(editorActions.endEditGroup())} />
    </Form.Item>
  </>;
});
