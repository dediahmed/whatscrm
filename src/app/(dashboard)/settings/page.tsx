'use client';

import { Suspense, useMemo, type ReactNode } from 'react';
import dynamic from 'next/dynamic';
import { useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';

import { useAuth } from '@/hooks/use-auth';
import { useTheme } from '@/hooks/use-theme';
import { SettingsRail } from '@/components/settings/settings-rail';
import { SettingsOverview } from '@/components/settings/settings-overview';
import {
  resolveSection,
  type SettingsSection,
} from '@/components/settings/settings-sections';

const ProfileForm = dynamic(
  () => import('@/components/settings/profile-form').then((m) => m.ProfileForm),
  { ssr: false },
);
const SecurityPanel = dynamic(
  () => import('@/components/settings/security-panel').then((m) => m.SecurityPanel),
  { ssr: false },
);
const AppearancePanel = dynamic(
  () => import('@/components/settings/appearance-panel').then((m) => m.AppearancePanel),
  { ssr: false },
);
const WhatsAppConfig = dynamic(
  () => import('@/components/settings/whatsapp-config').then((m) => m.WhatsAppConfig),
  { ssr: false },
);
const TemplateManager = dynamic(
  () => import('@/components/settings/template-manager').then((m) => m.TemplateManager),
  { ssr: false },
);
const QuickRepliesManager = dynamic(
  () => import('@/components/settings/quick-replies-manager').then((m) => m.QuickRepliesManager),
  { ssr: false },
);
const FieldsAndTagsPanel = dynamic(
  () => import('@/components/settings/fields-and-tags-panel').then((m) => m.FieldsAndTagsPanel),
  { ssr: false },
);
const DealsSettings = dynamic(
  () => import('@/components/settings/deals-settings').then((m) => m.DealsSettings),
  { ssr: false },
);
const InboxSettings = dynamic(
  () => import('@/components/settings/inbox-settings').then((m) => m.InboxSettings),
  { ssr: false },
);
const MembersTab = dynamic(
  () => import('@/components/settings/members-tab').then((m) => m.MembersTab),
  { ssr: false },
);
const ApiKeysSettings = dynamic(
  () => import('@/components/settings/api-keys-settings').then((m) => m.ApiKeysSettings),
  { ssr: false },
);

// `useSearchParams` opts this page out of static prerendering unless it
// sits under a Suspense boundary. Without one, the production build hits
// the "missing Suspense with CSR bailout" error and the whole page bails
// to client-side rendering — shipping a settings screen whose rail never
// wires up its click handlers. You land on the section the URL carried
// (the account-menu Settings link points at `?tab=whatsapp`) and can't
// navigate away. Mirror the login/signup split: a thin wrapper supplies
// the boundary; the inner component reads the query string.
export default function SettingsPage() {
  return (
    <Suspense fallback={null}>
      <SettingsPageInner />
    </Suspense>
  );
}

function SettingsPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { defaultCurrency } = useAuth();
  const { mode } = useTheme();
  const t = useTranslations('Settings');

  // The URL (`?tab=`) is the single source of truth for the active
  // section — deep-linkable, and it keeps the existing links in the
  // app sidebar/header working. Legacy tab values (tags, custom-fields)
  // resolve onto their new home; unknown/empty → the Overview landing.
  const section = resolveSection(searchParams.get('tab'));

  const go = (next: SettingsSection) => {
    const params = new URLSearchParams(searchParams.toString());
    params.set('tab', next);
    router.replace(`/settings?${params.toString()}`, { scroll: false });
  };

  // Cheap, fetch-free rail hints. The Overview landing carries the
  // full live status/counts; the rail just surfaces the two that are
  // already in context.
  const hints: Partial<Record<SettingsSection, ReactNode>> = useMemo(
    () => ({
      appearance: mode.charAt(0).toUpperCase() + mode.slice(1),
      deals: defaultCurrency,
    }),
    [mode, defaultCurrency],
  );

  const renderPanel = (active: SettingsSection): ReactNode => {
    switch (active) {
      case 'overview':
        return <SettingsOverview onSelect={go} />;
      case 'profile':
        return <ProfileForm />;
      case 'security':
        return <SecurityPanel />;
      case 'appearance':
        return <AppearancePanel />;
      case 'whatsapp':
        return <WhatsAppConfig />;
      case 'templates':
        return <TemplateManager />;
      case 'quick-replies':
        return <QuickRepliesManager />;
      case 'fields':
        return <FieldsAndTagsPanel />;
      case 'inbox':
        return <InboxSettings />;
      case 'deals':
        return <DealsSettings />;
      case 'members':
        return <MembersTab />;
      case 'api':
        return <ApiKeysSettings />;
    }
  };

  return (
    <div>
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          {t('pageTitle')}
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('pageDesc')}
        </p>
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-[236px_minmax(0,1fr)] lg:items-start">
        <SettingsRail active={section} onSelect={go} hints={hints} />
        <div className="min-w-0">{renderPanel(section)}</div>
      </div>
    </div>
  );
}
