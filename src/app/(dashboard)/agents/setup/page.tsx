'use client';

import dynamic from 'next/dynamic';
import { Loader2 } from 'lucide-react';

const AiConfig = dynamic(
  () => import('@/components/settings/ai-config').then((m) => m.AiConfig),
  {
    ssr: false,
    loading: () => (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    ),
  },
);

export default function AgentSetupPage() {
  return <AiConfig />;
}
