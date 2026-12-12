import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  orFilters: [] as string[],
  queried: false,
  findOrCreateContact: vi.fn(),
  setContactTags: vi.fn(),
  addContactTags: vi.fn(),
  getContactById: vi.fn(),
}));

const supabaseStub = (() => {
  const builder: Record<string, unknown> = {
    select: () => {
      mocks.queried = true;
      return builder;
    },
    eq: () => builder,
    or: (filter: string) => {
      mocks.orFilters.push(filter);
      return builder;
    },
    order: () => builder,
    limit: () => builder,
    then: (resolve: (v: { data: unknown[]; error: null }) => void) =>
      resolve({ data: [], error: null }),
  };
  return { from: () => builder };
})();

vi.mock('@/lib/auth/api-context', () => ({
  requireApiKey: vi.fn(async () => ({
    supabase: supabaseStub,
    accountId: 'account-1',
  })),
}));

vi.mock('@/lib/api/v1/contacts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api/v1/contacts')>()),
  resolveAuditUserId: vi.fn(async () => 'owner-1'),
  findOrCreateContact: mocks.findOrCreateContact,
  setContactTags: mocks.setContactTags,
  addContactTags: mocks.addContactTags,
  getContactById: mocks.getContactById,
}));

import { GET, POST } from './route';

function createPostRequest(body: unknown) {
  return new Request('https://x.test/api/v1/contacts', {
    method: 'POST',
    body: JSON.stringify(body),
  });
}

beforeEach(() => {
  mocks.orFilters = [];
  mocks.queried = false;
  mocks.findOrCreateContact.mockReset();
  mocks.setContactTags.mockReset();
  mocks.addContactTags.mockReset();
  mocks.getContactById.mockReset();
  mocks.getContactById.mockResolvedValue({ id: 'c1', tags: [] });
});

describe('GET /api/v1/contacts', () => {
  it('rejects a non-UUID tag filter with 400 bad_request without querying', async () => {
    const res = await GET(
      new Request('https://x.test/api/v1/contacts?tag=vip')
    );
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe('bad_request');
    expect(mocks.queried).toBe(false);
  });

  it('searches phones by digits so a +E.164 search can match stored numbers', async () => {
    const res = await GET(
      new Request(
        `https://x.test/api/v1/contacts?search=${encodeURIComponent('+14155551234')}`
      )
    );
    expect(res.status).toBe(200);
    expect(mocks.orFilters).toContain(
      'name.ilike.*+14155551234*,phone.ilike.*14155551234*'
    );
  });
});

describe('POST /api/v1/contacts tags', () => {
  it('adds the requested tags to an existing contact without removing others', async () => {
    mocks.findOrCreateContact.mockResolvedValue({ id: 'c1', created: false });

    const res = await POST(createPostRequest({ phone: '+14155550123', tags: ['vip'] }));

    expect(res.status).toBe(200);
    expect(mocks.addContactTags).toHaveBeenCalledWith(
      supabaseStub,
      'account-1',
      'owner-1',
      'c1',
      ['vip']
    );
    expect(mocks.setContactTags).not.toHaveBeenCalled();
  });

  it('sets the tags of a newly created contact', async () => {
    mocks.findOrCreateContact.mockResolvedValue({ id: 'c2', created: true });

    const res = await POST(createPostRequest({ phone: '+14155550123', tags: ['vip', 1] }));

    expect(res.status).toBe(201);
    expect(mocks.setContactTags).toHaveBeenCalledWith(
      supabaseStub,
      'account-1',
      'owner-1',
      'c2',
      ['vip']
    );
    expect(mocks.addContactTags).not.toHaveBeenCalled();
  });

  it('leaves tags alone when none are passed', async () => {
    mocks.findOrCreateContact.mockResolvedValue({ id: 'c1', created: false });

    await POST(createPostRequest({ phone: '+14155550123' }));

    expect(mocks.addContactTags).not.toHaveBeenCalled();
    expect(mocks.setContactTags).not.toHaveBeenCalled();
  });
});
