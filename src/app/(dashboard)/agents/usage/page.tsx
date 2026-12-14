'use client';

import { useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { canEditSettings } from '@/lib/auth/roles';

const AiUsageCard = dynamic(
  () => import('@/components/agents/ai-usage').then((m) => m.AiUsageCard),
  {
    ssr: false,
    loading: () => (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    ),
  },
);

export default function AgentUsagePage() {
  const router = useRouter();
  const { accountRole, profileLoading } = useAuth();
  const canViewUsage = accountRole ? canEditSettings(accountRole) : false;

  useEffect(() => {
    if (!profileLoading && !canViewUsage) {
      router.replace('/agents');
    }
  }, [profileLoading, canViewUsage, router]);

  if (profileLoading) {
    return (
      <div className="flex items-center justify-center py-16">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!canViewUsage) return null;

  return <AiUsageCard />;
}
