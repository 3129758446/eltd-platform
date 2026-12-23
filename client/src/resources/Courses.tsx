import { useState } from 'react';
import { PlusOutlined } from '@ant-design/icons';
import { Alert, Button, Form, Input, Select, Space, Table, message } from 'antd';
import { Link, Route, Routes } from 'react-router-dom';
import { useGetCurrentUserQuery } from '../api';
import type { ListQuery, Status } from '../api/organization';
import { useCategoryOptionsQuery, useCoursesQuery, useSaveCourseMutation } from '../api/resources';
import type { Course } from '../api/resources';
import { Editor, ListFilters, QueryError, StatusTag } from '../organization/fields';
import { confirmDeactivation, statusOptions } from '../organization/options';
import { CourseVersionPage, CourseVersionList } from './CourseVersions';

function CourseList({ editable }: { editable: boolean }) {
  const [query, setQuery] = useState<ListQuery & { categoryId?: string }>({ page: 1, pageSize: 20 });
  const { currentData, isFetching, error } = useCoursesQuery(query);
  const { data: categories, error: categoryError } = useCategoryOptionsQuery();
  const [save] = useSaveCourseMutation();
  const [messages, context] = message.useMessage();
  const [editing, setEditing] = useState<Course | 'create'>();
  const current = editing === 'create' ? undefined : editing;
  const active = categories?.some(({ status }) => status === 'ACTIVE');
  const options = categories?.map(({ id, name }) => ({ value: id, label: name }));
  const categoryNames = new Map(categories?.map(({ id, name }) => [id, name]));

  const submit = async (values: { title: string; categoryId: string; status?: Status }) => {
    if (!current) {
      const created = await save({ title: values.title, categoryId: values.categoryId }).unwrap();
      void messages.success(`已新增「${created.title}」`);
    } else {
      const changes: Partial<Omit<Course, 'id'>> = {};
      if (current.title !== values.title.trim()) changes.title = values.title;
      if (current.categoryId !== values.categoryId) changes.categoryId = values.categoryId;
      if (current.status !== values.status && values.status) changes.status = values.status;
      if (!Object.keys(changes).length) return;
      await save({ id: current.id, ...changes }).unwrap();
      void messages.success('课程已保存');
    }
    setQuery((old) => ({ ...old, page: 1 }));
  };

  return <Space orientation="vertical" style={{ width: '100%' }}>
    {context}
    <div className="eltd-list-toolbar" role="group" aria-label="课程筛选与操作">
      <ListFilters onChange={(filter) => setQuery((old) => ({ ...old, ...filter, page: 1 }))} />
      <Select aria-label="筛选分类" placeholder="筛选分类" allowClear showSearch optionFilterProp="label" options={options}
        style={{ width: 160 }} onChange={(categoryId: string | undefined) => setQuery((old) => ({ ...old, categoryId, page: 1 }))} />
      {editable && <Button className="eltd-list-action" icon={<PlusOutlined aria-hidden="true" />} type="primary" disabled={!active} onClick={() => setEditing('create')}>新增课程</Button>}
    </div>
    {editable && categories && !active && <Alert type="info" title="新增课程需要在用分类"
      action={<Link to="/admin/resources/categories">查看分类</Link>} />}
    <QueryError error={error ?? categoryError} />
    <Table<Course> className="eltd-list-table" rowKey="id" dataSource={currentData?.items} loading={isFetching}
      pagination={{ current: query.page, pageSize: query.pageSize, total: currentData?.total,
        onChange: (page, pageSize) => setQuery((old) => ({ ...old, page, pageSize })) }}
      columns={[
        { title: '课程标题', dataIndex: 'title' },
        { title: '分类', dataIndex: 'categoryId', render: (id: string) => categoryNames.get(id) ?? '—' },
        { title: '状态', dataIndex: 'status', render: (status: Status) => <StatusTag status={status} /> },
        { title: '操作', render: (_, row) => <Space>
          <Link to={row.id + '/versions'}>版本</Link>
          {editable && <Button type="link" onClick={() => setEditing(row)}>编辑</Button>}
        </Space> },
      ]} />
    {editable && editing && <Editor<{ title: string; categoryId: string; status?: Status }>
      title={current ? '编辑课程' : '新增课程'} initial={current ?? {}} close={() => setEditing(undefined)} save={submit}
      confirm={({ status }) => confirmDeactivation(current?.status, status, `「${current?.title}」`, '停用后，该课程的版本将停止用于新的培训引用。')}>
      <Form.Item name="title" label="课程标题" rules={[{ required: true, whitespace: true }]}><Input maxLength={120} /></Form.Item>
      <Form.Item name="categoryId" label="课程分类" rules={[{ required: true }]}>
        <Select showSearch optionFilterProp="label" options={categories?.map(({ id, name, status }) => ({
          value: id, label: status === 'ACTIVE' ? name : name + '（停用）', disabled: status !== 'ACTIVE',
        }))} />
      </Form.Item>
      {current && <Form.Item name="status" label="状态"><Select options={statusOptions} /></Form.Item>}
    </Editor>}
  </Space>;
}

export default function Courses() {
  const { data: user } = useGetCurrentUserQuery();
  if (!user?.permissionCodes.includes('resource:read')) return <Alert type="warning" title="没有培训资源查看权限" />;
  const editable = user.globalPermissionCodes.includes('resource:course:manage');
  const publisher = editable && user.globalPermissionCodes.includes('resource:course:publish');
  return <Routes>
    <Route index element={<CourseList editable={editable} />} />
    <Route path=":courseId/versions" element={<CourseVersionList editable={editable} />} />
    <Route path=":courseId/versions/:versionId" element={<CourseVersionPage editable={editable} publisher={publisher} />} />
  </Routes>;
}
