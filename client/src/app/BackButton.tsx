import { ArrowLeftOutlined } from '@ant-design/icons';
import { Button } from 'antd';
import { useHref, useLinkClickHandler } from 'react-router-dom';
import type { To } from 'react-router-dom';

export function BackButton({ to, label }: { to: To; label: string }) {
  const href = useHref(to);
  const onClick = useLinkClickHandler(to);
  return <Button href={href} icon={<ArrowLeftOutlined />} onClick={onClick}>{label}</Button>;
}
