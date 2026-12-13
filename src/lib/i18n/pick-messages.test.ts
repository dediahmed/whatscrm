import { describe, expect, it } from 'vitest';
import { pickMessages } from './pick-messages';

describe('pickMessages', () => {
  const sampleMessages: Record<string, unknown> = {
    Metadata: { title: 'Agent CRM' },
    LoginPage: { title: 'Sign in', email: 'Email' },
    SignupPage: { title: 'Create account' },
    Settings: {
      roles: { owner: 'Owner', admin: 'Admin' },
      billing: { plan: 'Pro' },
      title: 'Settings',
    },
    UnusedBigNamespace: { huge: 'payload' },
  };

  it('picks requested top-level namespaces and drops others', () => {
    const picked = pickMessages(sampleMessages, ['LoginPage', 'SignupPage']);
    expect(picked).toEqual({
      LoginPage: { title: 'Sign in', email: 'Email' },
      SignupPage: { title: 'Create account' },
    });
    expect(picked).not.toHaveProperty('UnusedBigNamespace');
    expect(picked).not.toHaveProperty('Metadata');
  });

  it('picks dotted nested paths while omitting sibling keys', () => {
    const picked = pickMessages(sampleMessages, ['JoinPage', 'Settings.roles']);
    expect(picked).toEqual({
      Settings: {
        roles: { owner: 'Owner', admin: 'Admin' },
      },
    });
    expect(picked.Settings).not.toHaveProperty('billing');
    expect(picked.Settings).not.toHaveProperty('title');
  });

  it('combines multiple dotted paths under the same parent namespace', () => {
    const picked = pickMessages(sampleMessages, ['Settings.roles', 'Settings.billing']);
    expect(picked).toEqual({
      Settings: {
        roles: { owner: 'Owner', admin: 'Admin' },
        billing: { plan: 'Pro' },
      },
    });
  });

  it('ignores missing keys and non-object intermediate segments safely', () => {
    const picked = pickMessages(sampleMessages, [
      'NonExistent',
      'Metadata.title.nestedTooDeep',
      'Settings.roles.nonExistent',
      '',
    ]);
    expect(picked).toEqual({});
  });

  it('does not mutate the source messages object', () => {
    const snapshot = JSON.stringify(sampleMessages);
    const picked = pickMessages(sampleMessages, ['Settings.roles']);
    (picked.Settings as Record<string, unknown>).extra = 'changed';
    expect(JSON.stringify(sampleMessages)).toBe(snapshot);
  });
});
