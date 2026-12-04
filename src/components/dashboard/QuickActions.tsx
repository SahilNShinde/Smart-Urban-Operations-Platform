import React from 'react';
import Link from 'next/link';
import { Card } from '@/components/ui/Card';
import { Settings2, Navigation, MessageSquare } from 'lucide-react';
import styles from './QuickActions.module.css';

export function QuickActions() {
  return (
    <Card title="Quick Actions">
      <div className={styles.grid}>
        <Link href="/simulation" className={styles.actionButton}>
          <Settings2 size={24} />
          <span>Run Simulation</span>
        </Link>
        <Link href="/hospitals" className={styles.actionButton}>
          <MessageSquare size={24} />
          <span>Find Nearest Hospital</span>
        </Link>
        <Link href="/emergency-routes" className={styles.actionButton}>
          <Navigation size={24} />
          <span>Plan Emergency Route</span>
        </Link>
      </div>
    </Card>
  );
}
