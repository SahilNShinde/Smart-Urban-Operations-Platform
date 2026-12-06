'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import styles from './Sidebar.module.css';

const pages = [
  ['Overview', '/'], ['Traffic', '/traffic'], ['Rainfall', '/simulation'],
  ['Ambulance', '/emergency-routes'], ['Hospitals', '/hospitals'], ['AI Assist', '/ai-assistant'],
];

export function Sidebar() {
  const pathname = usePathname();
  return <aside className={styles.sidebar}>
    <strong>Smart Urban Operation</strong><small>WORKSPACES</small>
    <nav aria-label="Workspaces">{pages.map(([name, href]) =>
      <Link key={href} href={href} aria-current={pathname === href ? 'page' : undefined}>{name}</Link>
    )}</nav>
  </aside>;
}
