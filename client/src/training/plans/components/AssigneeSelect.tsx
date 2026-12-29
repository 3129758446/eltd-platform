// 查询当前草稿可选择的审批人和导师。
import { Select } from 'antd';
import { useState } from 'react';
import { usePlanAssigneeOptionsQuery } from '@/api/plans';
import { QueryError } from '@/components/QueryError';

export function AssigneeSelect({ id, planId, revision, kind, label, disabled, value, onChange }: {
  id?: string; planId: string; revision: number; kind: 'APPROVER' | 'MENTOR'; label: string; disabled: boolean;
  value?: string; onChange?: (value?: string) => void;
}) {
  const [keyword, setKeyword] = useState('');
  const query = usePlanAssigneeOptionsQuery({ id: planId, revision, kind, keyword: keyword || undefined, page: 1, pageSize: 50 });
  return <>
    <Select id={id} aria-label={label} allowClear loading={query.isFetching} disabled={disabled || Boolean(query.error)}
      value={value} onChange={onChange} options={query.error ? [] : query.currentData?.items.map(({ id: userId, displayName }) => ({ value: userId, label: displayName }))}
      showSearch={{ filterOption: false, onSearch: (text) => setKeyword(text.trim()) }} placeholder="按姓名或账号搜索" />
    <QueryError error={query.error} />
  </>;
}
