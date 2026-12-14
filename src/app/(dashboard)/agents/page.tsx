'use client';

import { useRouter } from 'next/navigation';
import { AiPlayground } from '@/components/agents/ai-playground';

export default function AgentsPage() {
  const router = useRouter();

  return <AiPlayground onGoToSetup={() => router.push('/agents/setup')} />;
}
