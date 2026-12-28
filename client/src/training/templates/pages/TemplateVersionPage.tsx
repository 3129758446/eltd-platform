// 读取模板版本并按账号与版本 ID 隔离编辑会话。
import { Button, Space, Spin } from 'antd';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { useLazyTemplateVersionQuery } from '../../../api/templates';
import type { TemplateVersion } from '../../../api/templates';
import { TemplateEditor } from '../components/TemplateEditor';
import { RequestError } from '../components/TemplateRequestError';
import { root } from '../model/template-paths';

// 读取返回 401、403 或 404 时停止渲染编辑器，以免继续展示旧内容。
function VersionDetails({ id, ownerId, edit, publish }: { id: string; ownerId: string; edit: boolean; publish: boolean }) {
  const [load, query] = useLazyTemplateVersionQuery();
  const [initial, setInitial] = useState<TemplateVersion>();
  const reload = () => load(id).unwrap();
  useEffect(() => {
    let active = true;
    void load(id).unwrap().then((data) => {
      if (active) setInitial(data);
    }).catch(() => undefined);
    return () => { active = false; };
  }, [id, load]);

  const error = query.error;
  const inaccessible = error && 'status' in error && [401, 403, 404].includes(Number(error.status));
  if (inaccessible) return <RequestError error={error} />;
  if (initial) return <TemplateEditor initial={initial} ownerId={ownerId} edit={edit} publish={publish} historyPath={root + '/' + initial.templateId} />;
  if (!error || query.isFetching) return <Spin />;
  return <Space orientation="vertical">
    <RequestError error={error} />
    <Button onClick={() => { void reload().then(setInitial).catch(() => undefined); }}>重试</Button>
  </Space>;
}

// 账号或版本变化时重新建立编辑会话，防止旧请求写回新页面。
export default function Version({ ownerId, edit, publish }: { ownerId: string; edit: boolean; publish: boolean }) {
  const { id = '' } = useParams();
  return <VersionDetails key={ownerId + ':' + id} id={id} ownerId={ownerId} edit={edit} publish={publish} />;
}
