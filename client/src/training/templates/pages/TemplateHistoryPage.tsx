// 显示指定培养模板的历史版本以及对应详情入口。
import { Pagination, Space, Table } from 'antd';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useTemplateVersionsQuery } from '../../../api/templates';
import { BackButton } from '../../../app/BackButton';
import { RequestError } from '../components/TemplateRequestError';
import { root, versionPath } from '../model/template-paths';

export default function History() {
  const { id = '' } = useParams();
  const [page, setPage] = useState(1);
  const query = useTemplateVersionsQuery({ id, page }, { refetchOnMountOrArgChange: true });
  return <Space orientation="vertical" style={{ width: '100%' }}>
    <BackButton to={root} label="返回模板列表" />
    <RequestError error={query.error} />
    <Table rowKey="id" loading={query.isFetching} dataSource={query.error ? [] : query.currentData?.items} pagination={false}
      columns={[
        { title: '版本', render: (_, version) => <Link to={versionPath(version.id)}>v{version.versionNo} {version.name}</Link> },
        { title: '状态', render: (_, version) => version.status === 'DRAFT' ? '草稿' : '已发布' },
      ]} />
    <Pagination current={page} total={query.currentData?.total ?? 0} pageSize={20} showSizeChanger={false} onChange={setPage} />
  </Space>;
}
