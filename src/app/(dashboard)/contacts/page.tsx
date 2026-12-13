'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createClient } from '@/lib/supabase/client';
import { toast } from 'sonner';
import type { Contact, Tag, ContactTag } from '@/types';
import dynamic from 'next/dynamic';
import type { GoogleSheetsStatusPayload } from '@/components/contacts/google-sheets-modal';
import { ContactsToolbar } from '@/components/contacts/contacts-toolbar';
import {
  ContactsTable,
  type ContactWithTags,
} from '@/components/contacts/contacts-table';
import { ContactDeleteDialogs } from '@/components/contacts/contact-delete-dialogs';

const ContactForm = dynamic(
  () => import('@/components/contacts/contact-form').then((m) => m.ContactForm),
  { ssr: false },
);
const ContactDetailView = dynamic(
  () => import('@/components/contacts/contact-detail-view').then((m) => m.ContactDetailView),
  { ssr: false },
);
const ImportModal = dynamic(
  () => import('@/components/contacts/import-modal').then((m) => m.ImportModal),
  { ssr: false },
);
const GoogleSheetsModal = dynamic(
  () => import('@/components/contacts/google-sheets-modal').then((m) => m.GoogleSheetsModal),
  { ssr: false },
);
const CustomFieldsManager = dynamic(
  () => import('@/components/contacts/custom-fields-manager').then((m) => m.CustomFieldsManager),
  { ssr: false },
);
import { useCan } from '@/hooks/use-can';
import { useTranslations } from 'next-intl';
import {
  contactSearchFilter,
  contactSearchPattern,
} from '@/lib/contacts/search-filter';
import { pageAfterRangeError, pageAfterShrink } from '@/lib/contacts/page-bounds';

const PAGE_SIZE = 25;

export default function ContactsPage() {
  const t = useTranslations('Contacts.page');
  const supabase = createClient();
  const canEdit = useCan('send-messages');
  const canEditSettings = useCan('edit-settings');

  const [contactsRaw, setContactsRaw] = useState<Contact[]>([]);
  const [contactTagIds, setContactTagIds] = useState<Record<string, string[]>>({});
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [page, setPage] = useState(0);
  const [totalCount, setTotalCount] = useState(0);
  // Tag filter — contacts shown must have ANY of these tags (OR).
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);

  // Modals
  const [formOpen, setFormOpen] = useState(false);
  const [editContact, setEditContact] = useState<Contact | null>(null);
  const [editContactTags, setEditContactTags] = useState<ContactTag[]>([]);
  const [detailOpen, setDetailOpen] = useState(false);
  const [detailContactId, setDetailContactId] = useState<string | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [sheetsOpen, setSheetsOpen] = useState(false);
  const [sheetsStatus, setSheetsStatus] =
    useState<GoogleSheetsStatusPayload | null>(null);
  const [syncingSheets, setSyncingSheets] = useState(false);
  const [customFieldsOpen, setCustomFieldsOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Contact | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Bulk selection (page-scoped — only the loaded rows are selectable)
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);

  // All tags for display
  const [tagsMap, setTagsMap] = useState<Record<string, Tag>>({});

  // Guards against out-of-order fetch responses: each fetchContacts run
  // claims a sequence number and only the latest is allowed to commit its
  // results. Without this, rapidly toggling tag filters could let a slower
  // earlier request resolve last and render stale rows.
  const fetchSeq = useRef(0);

  const fetchTags = useCallback(async () => {
    const { data } = await supabase.from('tags').select('*');
    if (data) {
      const map: Record<string, Tag> = {};
      data.forEach((t) => (map[t.id] = t));
      setTagsMap(map);
      // Drop any filter selections whose tag no longer exists (e.g. a tag
      // deleted elsewhere) so it can't linger invisibly in the query.
      setSelectedTagIds((prev) => {
        const pruned = prev.filter((id) => map[id]);
        return pruned.length === prev.length ? prev : pruned;
      });
    }
  }, [supabase]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search), 250);
    return () => window.clearTimeout(timer);
  }, [search]);

  const fetchContacts = useCallback(async () => {
    const seq = ++fetchSeq.current;
    setLoading(true);
    // The visible rows are about to change — drop any selection that
    // referred to the old page/search results so the bulk bar can't
    // act on rows the user can no longer see.
    setSelected(new Set());

    const from = page * PAGE_SIZE;
    const to = from + PAGE_SIZE - 1;
    const term = debouncedSearch.trim();

    let contactRows: Contact[];
    let count: number;
    let countIsExact = true;
    let embeddedTagsByContact: Record<string, string[]> | null = null;

    if (selectedTagIds.length > 0) {
      // Tag filter active — resolve it server-side (join + distinct +
      // windowed total count + pagination) so a tag covering many
      // contacts can't silently truncate the result or overflow an IN
      // clause. See migration 025_filter_contacts_by_tags.
      const { data, error } = await supabase.rpc('filter_contacts_by_tags', {
        p_tag_ids: selectedTagIds,
        p_search: contactSearchPattern(term),
        p_limit: PAGE_SIZE,
        p_offset: from,
      });
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      const rows = (data ?? []) as { contact: Contact; total_count: number }[];
      contactRows = rows.map((r) => r.contact);
      count = rows.length > 0 ? Number(rows[0].total_count) : 0;
      countIsExact = rows.length > 0;
    } else {
      let query = supabase
        .from('contacts')
        .select('*, contact_tags(tag_id)', { count: 'exact' })
        .order('created_at', { ascending: false })
        .range(from, to);

      const searchFilter = contactSearchFilter(term, { includeEmail: true });
      if (searchFilter) query = query.or(searchFilter);

      const { data, count: exactCount, error } = await query;
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch
      const pageInRange = error
        ? pageAfterRangeError(page, PAGE_SIZE, error)
        : null;
      if (pageInRange !== null && pageInRange !== page) {
        setPage(pageInRange);
        return;
      }
      if (error) {
        toast.error(t('toastFailedLoad'));
        setLoading(false);
        return;
      }
      type ContactRowWithTags = Contact & {
        contact_tags?: { tag_id: string }[] | null;
      };
      const rawRows = (data ?? []) as ContactRowWithTags[];
      embeddedTagsByContact = {};
      contactRows = rawRows.map((row) => {
        const { contact_tags: rawTags, ...plain } = row;
        if (Array.isArray(rawTags) && rawTags.length > 0) {
          embeddedTagsByContact![plain.id] = rawTags.map((ct) => ct.tag_id);
        }
        return plain as Contact;
      });
      count = exactCount ?? 0;
    }

    setTotalCount(count);

    const boundedPage = pageAfterShrink(page, count, PAGE_SIZE, countIsExact);
    if (contactRows.length === 0 && boundedPage !== page) {
      setPage(boundedPage);
      return;
    }

    if (contactRows.length === 0) {
      setContactsRaw([]);
      setContactTagIds({});
      setLoading(false);
      return;
    }

    let tagsByContact: Record<string, string[]>;
    if (embeddedTagsByContact !== null) {
      tagsByContact = embeddedTagsByContact;
    } else {
      const contactIds = contactRows.map((c) => c.id);
      const { data: contactTags } = await supabase
        .from('contact_tags')
        .select('contact_id, tag_id')
        .in('contact_id', contactIds);
      if (seq !== fetchSeq.current) return; // superseded by a newer fetch

      tagsByContact = {};
      contactTags?.forEach((ct) => {
        if (!tagsByContact[ct.contact_id]) tagsByContact[ct.contact_id] = [];
        tagsByContact[ct.contact_id].push(ct.tag_id);
      });
    }

    setContactsRaw(contactRows);
    setContactTagIds(tagsByContact);
    setLoading(false);
  }, [supabase, page, debouncedSearch, selectedTagIds, t]);

  const contacts: ContactWithTags[] = useMemo(
    () =>
      contactsRaw.map((c) => ({
        ...c,
        tags: (contactTagIds[c.id] ?? [])
          .map((tid) => tagsMap[tid])
          .filter(Boolean),
      })),
    [contactsRaw, contactTagIds, tagsMap],
  );

  // Load-once-on-mount-ish data fetches. Each setter inside runs
  // inside an async promise completion (Supabase await), not
  // synchronously in the effect body, so the cascade the lint rule
  // warns about doesn't apply here.
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchTags();
  }, [fetchTags]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    fetchContacts();
  }, [fetchContacts]);

  const fetchSheetsStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/integrations/google-sheets/status', {
        cache: 'no-store',
      });
      if (res.ok) {
        setSheetsStatus((await res.json()) as GoogleSheetsStatusPayload);
      }
    } catch {
      // Integration status is non-blocking for Contacts list loading.
    }
  }, []);

  useEffect(() => {
    void fetchSheetsStatus().then(() => {
      if (typeof window === 'undefined') return;
      const params = new URLSearchParams(window.location.search);
      const sheetsParam = params.get('sheets');
      const sheetsErr = params.get('sheets_error');
      if (sheetsParam === 'connected') {
        toast.success(t('sheetsConnectedToast'));
        setSheetsOpen(true);
        params.delete('sheets');
        const nextSearch = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`,
        );
      } else if (sheetsErr) {
        toast.error(t('sheetsOAuthFailed', { reason: sheetsErr }));
        setSheetsOpen(true);
        params.delete('sheets_error');
        const nextSearch = params.toString();
        window.history.replaceState(
          null,
          '',
          `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}`,
        );
      }
    });
  }, [fetchSheetsStatus, t]);

  async function handleQuickRefreshSheets() {
    if (!canEdit || syncingSheets) return;
    setSyncingSheets(true);
    try {
      const res = await fetch('/api/integrations/google-sheets/sync', {
        method: 'POST',
      });
      const body = (await res.json().catch(() => ({}))) as {
        summary?: {
          contactsCreated: number;
          contactsUpdated: number;
          ordersCreated: number;
        };
        error?: string;
      };
      await fetchSheetsStatus();
      if (!res.ok || !body.summary) {
        toast.error(body.error || t('sheetsSyncFailed'));
        return;
      }
      toast.success(
        t('sheetsSyncSuccessToast', {
          contactsCreated: body.summary.contactsCreated,
          contactsUpdated: body.summary.contactsUpdated,
          ordersCreated: body.summary.ordersCreated,
        }),
      );
      fetchContacts();
      fetchTags();
    } catch {
      toast.error(t('sheetsSyncFailed'));
    } finally {
      setSyncingSheets(false);
    }
  }

  function openAddForm() {
    setEditContact(null);
    setEditContactTags([]);
    setFormOpen(true);
  }

  async function openEditForm(contact: Contact) {
    if (!canEdit) return;
    const { data } = await supabase
      .from('contact_tags')
      .select('*')
      .eq('contact_id', contact.id);
    setEditContact(contact);
    setEditContactTags(data ?? []);
    setFormOpen(true);
  }

  function openDetail(contactId: string) {
    setDetailContactId(contactId);
    setDetailOpen(true);
  }

  function confirmDelete(contact: Contact) {
    if (!canEdit) return;
    setDeleteTarget(contact);
    setDeleteConfirmOpen(true);
  }

  async function handleDelete() {
    if (!canEdit || !deleteTarget) return;
    setDeleting(true);

    const { error } = await supabase
      .from('contacts')
      .delete()
      .eq('id', deleteTarget.id);

    if (error) {
      toast.error(t('toastFailedDelete'));
    } else {
      toast.success(t('toastDeleted'));
      fetchContacts();
    }

    setDeleting(false);
    setDeleteConfirmOpen(false);
    setDeleteTarget(null);
  }

  const allOnPageSelected =
    contacts.length > 0 && contacts.every((c) => selected.has(c.id));
  const someOnPageSelected = contacts.some((c) => selected.has(c.id));

  function toggleSelectAll() {
    setSelected((prev) => {
      const next = new Set(prev);
      if (allOnPageSelected) {
        contacts.forEach((c) => next.delete(c.id));
      } else {
        contacts.forEach((c) => next.add(c.id));
      }
      return next;
    });
  }

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  async function handleBulkDelete() {
    if (!canEdit) return;
    const ids = [...selected];
    if (ids.length === 0) return;
    setDeleting(true);

    const { error } = await supabase.from('contacts').delete().in('id', ids);

    if (error) {
      toast.error(t('toastBulkFailedDelete'));
    } else {
      toast.success(t('toastBulkDeleted', { count: ids.length }));
      setSelected(new Set());
      fetchContacts();
    }

    setDeleting(false);
    setBulkDeleteOpen(false);
  }

  const totalPages = Math.ceil(totalCount / PAGE_SIZE);
  const hasNext = page < totalPages - 1;
  const hasPrev = page > 0;

  // Tag filter helpers. Every change resets to page 0 — the result set
  // shrinks/grows so page N may no longer be valid (mirrors the search box).
  const allTags = Object.values(tagsMap).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
  const hasActiveFilters = search.trim().length > 0 || selectedTagIds.length > 0;

  function toggleTagFilter(tagId: string) {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
    setPage(0);
  }

  function clearTagFilters() {
    setSelectedTagIds([]);
    setPage(0);
  }

  return (
    <div className="space-y-6">
      <ContactsToolbar
        totalCount={totalCount}
        canEdit={canEdit}
        canEditSettings={canEditSettings}
        sheetsStatus={sheetsStatus}
        syncingSheets={syncingSheets}
        onOpenCustomFields={() => setCustomFieldsOpen(true)}
        onOpenImport={() => setImportOpen(true)}
        onOpenSheets={() => setSheetsOpen(true)}
        onQuickRefreshSheets={() => void handleQuickRefreshSheets()}
        onOpenAddForm={openAddForm}
        search={search}
        onSearchChange={(value) => {
          setSearch(value);
          // Reset pagination when the query changes — the result
          // set shrinks/grows, page N may no longer be valid.
          setPage(0);
        }}
        allTags={allTags}
        tagsMap={tagsMap}
        selectedTagIds={selectedTagIds}
        onToggleTagFilter={toggleTagFilter}
        onClearTagFilters={clearTagFilters}
        selectedCount={selected.size}
        onClearSelection={() => setSelected(new Set())}
        onOpenBulkDelete={() => setBulkDeleteOpen(true)}
      />

      <ContactsTable
        contacts={contacts}
        loading={loading}
        hasActiveFilters={hasActiveFilters}
        canEdit={canEdit}
        selected={selected}
        allOnPageSelected={allOnPageSelected}
        someOnPageSelected={someOnPageSelected}
        onToggleSelectAll={toggleSelectAll}
        onToggleSelect={toggleSelect}
        onOpenAddForm={openAddForm}
        onOpenDetail={openDetail}
        onOpenEditForm={openEditForm}
        onConfirmDelete={confirmDelete}
        page={page}
        pageSize={PAGE_SIZE}
        totalCount={totalCount}
        totalPages={totalPages}
        hasPrev={hasPrev}
        hasNext={hasNext}
        onPrevPage={() => setPage((p) => p - 1)}
        onNextPage={() => setPage((p) => p + 1)}
      />

      {/* Contact Form Dialog */}
      {formOpen && (
        <ContactForm
          open={formOpen}
          onOpenChange={setFormOpen}
          contact={editContact}
          contactTags={editContactTags}
          onSaved={() => {
            fetchContacts();
            fetchTags();
          }}
          onViewExisting={(id) => {
            setFormOpen(false);
            openDetail(id);
          }}
        />
      )}

      {/* Contact Detail Sheet */}
      {detailOpen && (
        <ContactDetailView
          open={detailOpen}
          onOpenChange={setDetailOpen}
          contactId={detailContactId}
          onUpdated={fetchContacts}
        />
      )}

      {/* Import Modal */}
      {importOpen && (
        <ImportModal
          open={importOpen}
          onOpenChange={setImportOpen}
          onImported={fetchContacts}
        />
      )}

      {/* Google Sheets OAuth & Sync Modal */}
      {sheetsOpen && (
        <GoogleSheetsModal
          open={sheetsOpen}
          onOpenChange={setSheetsOpen}
          status={sheetsStatus}
          onStatusUpdated={setSheetsStatus}
          onSynced={() => {
            fetchContacts();
            fetchTags();
          }}
        />
      )}

      {/* Custom Fields Manager (admin+) */}
      {canEditSettings && customFieldsOpen && (
        <CustomFieldsManager
          open={customFieldsOpen}
          onOpenChange={setCustomFieldsOpen}
        />
      )}

      <ContactDeleteDialogs
        deleteConfirmOpen={deleteConfirmOpen}
        onDeleteConfirmOpenChange={setDeleteConfirmOpen}
        deleteTarget={deleteTarget}
        onConfirmSingleDelete={handleDelete}
        bulkDeleteOpen={bulkDeleteOpen}
        onBulkDeleteOpenChange={setBulkDeleteOpen}
        selectedCount={selected.size}
        onConfirmBulkDelete={handleBulkDelete}
        deleting={deleting}
      />
    </div>
  );
}
