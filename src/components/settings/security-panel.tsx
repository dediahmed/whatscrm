'use client';

import { PasswordForm } from './password-form';
import { SessionsCard } from './sessions-card';
import { SettingsPanelHead } from './settings-panel-head';
import { TwoFactorCard } from './two-factor-card';
import { useTranslations } from 'next-intl';

/**
 * "Login & security" section — groups mandatory two-step verification,
 * password change, and logged-in devices & session revocation.
 */
export function SecurityPanel() {
  const t = useTranslations('Settings.security');
  return (
    <section className="max-w-2xl animate-in fade-in-50 duration-200">
      <SettingsPanelHead
        title={t('title')}
        description={t('description')}
      />
      <div className="space-y-4">
        <TwoFactorCard />
        <PasswordForm />
        <SessionsCard />
      </div>
    </section>
  );
}
