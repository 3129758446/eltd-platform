// 渲染桌面侧栏与窄屏抽屉共用的权限导航。
import { Link } from 'react-router-dom';
import type { getWorkspaceNavigation } from './workspace-navigation';

export function WorkspaceNavigation({ id, groups, activeHref, onNavigate }: {
  id: string; groups: ReturnType<typeof getWorkspaceNavigation>; activeHref?: string; onNavigate?: () => void;
}) {
  return (
    <nav id={id} aria-label="业务导航" className="eltd-nav">
      {groups.filter(({ items }) => items.length).map(({ label, items }) => (
        <section className="eltd-nav-group" key={label} aria-label={label}>
          <h2>{label}</h2>
          {items.map(({ text, href, icon: Icon }) => (
            <Link key={href} to={href} aria-label={text} title={text}
              aria-current={activeHref === href ? 'page' : undefined} onClick={onNavigate}>
              <Icon aria-hidden="true" /> <span>{text}</span>
            </Link>
          ))}
        </section>
      ))}
    </nav>
  );
}
