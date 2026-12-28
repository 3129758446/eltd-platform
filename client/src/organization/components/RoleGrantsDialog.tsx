// 编辑单个员工账号的角色和数据范围，按修订提交替换。
import { Input, Space, Button, Form, Select, Card, Spin } from 'antd';
import { useState } from 'react';
import { useDepartmentTreeQuery, useReplaceRoleGrantsMutation, useRoleGrantsQuery, useRolesQuery } from '../../api/organization';
import type { RoleGrants } from '../../api/organization';
import { FormEditor } from '../../components/FormEditor';
import { QueryError } from '../../components/QueryError';
import { departmentOptions } from '../model/department-options';

const scopeOptions = [
  { value: 'ALL', label: '全组织' },
  { value: 'DEPARTMENT', label: '指定部门' },
  { value: 'DEPARTMENT_TREE', label: '部门及下级' },
];

// 授权更新是整批替换。表单必须等待当前修订加载，全组织范围统一保存为空部门。
export function RoleGrantsDialog({ userId, displayName, close }: { userId: string; displayName: string; close: () => void }) {
  const { currentData, isFetching, error } = useRoleGrantsQuery(userId, { refetchOnMountOrArgChange: true });
  const { data: tree, error: treeError } = useDepartmentTreeQuery();
  const [keyword, setKeyword] = useState('');
  const { currentData: roles, isFetching: rolesLoading, error: rolesError } = useRolesQuery({ keyword: keyword.trim() || undefined, pageSize: 100 });
  const [replace] = useReplaceRoleGrantsMutation();
  const departments = departmentOptions(treeError ? [] : tree ?? []);
  const roleOptions = (rolesError ? [] : roles?.items ?? []).map((role) => ({
    value: role.id, label: role.name, disabled: role.code === 'admin' || role.status === 'INACTIVE',
  }));
  const ready = currentData && !isFetching && !error;
  return <FormEditor<RoleGrants> key={ready ? 'ready' : 'loading'} title={`角色授权 · ${displayName}`}
    initial={ready ? currentData : { grants: [] }} close={close} disabled={!ready}
    confirm={() => ({ title: '更新角色授权？', description: '保存将替换该账号的现有角色和数据范围。', okText: '确认更新' })}
    save={({ revision, grants }) => replace({
      id: userId,
      revision,
      grants: grants.map(({ roleId, scopes }) => ({
        roleId, scopes: scopes.map((scope) => ({ ...scope, departmentId: scope.scopeType === 'ALL' ? null : scope.departmentId })),
      })),
    }).unwrap()}>
    <QueryError error={error ?? treeError ?? rolesError} />
    <Form.Item name="revision" hidden><Input type="hidden" /></Form.Item>
    {isFetching && <Spin />}
    {ready && <Form.List name="grants">
      {(fields, { add, remove }) => <Space orientation="vertical" style={{ width: '100%' }}>
        {fields.map((field) => <Card key={field.key} size="small"
          extra={<Button type="link" danger onClick={() => remove(field.name)}>删除角色授权</Button>}>
          <Form.Item name={[field.name, 'roleId']} label="角色" rules={[{ required: true }]}>
            <Select showSearch filterOption={false} onSearch={setKeyword} loading={rolesLoading} options={roleOptions} />
          </Form.Item>
          <Form.List name={[field.name, 'scopes']} rules={[{
            validator: (_, scopes) => scopes?.length ? Promise.resolve() : Promise.reject(new Error('至少添加一个范围')),
          }]}>
            {(scopes, operations, { errors }) => <>
              {scopes.map((scope) => <Space key={scope.key} wrap align="baseline">
                <Form.Item name={[scope.name, 'scopeType']} label="范围" rules={[{ required: true }]}>
                  <Select options={scopeOptions} style={{ width: 145 }} />
                </Form.Item>
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldValue }) => getFieldValue(['grants', field.name, 'scopes', scope.name, 'scopeType']) !== 'ALL'
                    ? <Form.Item name={[scope.name, 'departmentId']} label="部门" rules={[{ required: true }]}>
                      <Select showSearch optionFilterProp="label" options={departments} style={{ width: 150 }} />
                    </Form.Item> : null}
                </Form.Item>
                <Button type="link" danger onClick={() => operations.remove(scope.name)}>删除范围</Button>
              </Space>)}
              <Button onClick={() => operations.add({ scopeType: 'DEPARTMENT', departmentId: null })}>添加范围</Button>
              <Form.ErrorList errors={errors} />
            </>}
          </Form.List>
        </Card>)}
        <Button onClick={() => add({ scopes: [{ scopeType: 'DEPARTMENT', departmentId: null }] })}>添加角色</Button>
      </Space>}
    </Form.List>}
  </FormEditor>;
}
