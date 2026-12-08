'use client';

import { usePathname } from 'next/navigation';
import { Header } from './Header';
import { Sidebar } from './Sidebar';
import styles from '@/app/layout.module.css';

export function AppShell({ children }: { children: React.ReactNode }) {
  if (usePathname() === '/') return children;

  return (
    <div className={styles.appContainer}>
      <Header />
      <div className={styles.mainWrapper}>
        <Sidebar />
        <main className={styles.mainContent}>{children}</main>
      </div>
    </div>
  );
}
