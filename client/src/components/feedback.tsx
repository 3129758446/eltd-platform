import { Empty, Flex, Spin } from 'antd';

export function LoadingScreen({ text }: { text: string }) {
  return (
    <Flex className="full-height" align="center" justify="center" gap="middle" vertical>
      <Spin size="large" />
      <span>{text}</span>
    </Flex>
  );
}

export function PanelLoading({ text }: { text: string }) {
  return (
    <Flex align="center" justify="center" gap="small" style={{ minHeight: 220 }}>
      <Spin />
      <span>{text}</span>
    </Flex>
  );
}

export function EmptyState({ title }: { title: string }) {
  return <Empty description={title} />;
}
