// 提供关键词和状态筛选，状态值与标签由调用页面定义。
import { Input, Select } from 'antd';

export function ListFilters<Status extends string>({ statusOptions, onChange }: {
  statusOptions: { value: Status; label: string }[];
  onChange: (filter: { keyword?: string; status?: Status }) => void;
}) {
  return <>
    <Input.Search className="eltd-list-search" aria-label="搜索关键词" placeholder="搜索关键词" allowClear
      onSearch={(keyword) => onChange({ keyword: keyword.trim() || undefined })} />
    <Select aria-label="筛选状态" placeholder="状态" allowClear options={statusOptions} style={{ width: 112 }}
      onChange={(status: Status | undefined) => onChange({ status })} />
  </>;
}
