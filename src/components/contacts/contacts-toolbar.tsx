'use client';

import {
  Search,
  Plus,
  Upload,
  Trash2,
  SlidersHorizontal,
  Filter,
  X,
  FileSpreadsheet,
  RefreshCw,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { Tag } from '@/types';
import { Button } from '@/components/ui/button';
import { GatedButton } from '@/components/ui/gated-button';
import { Input } from '@/components/ui/input';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import type { GoogleSheetsStatusPayload } from '@/components/contacts/google-sheets-modal';

interface ContactsToolbarProps {
  totalCount: number;
  canEdit: boolean;
  canEditSettings: boolean;
  sheetsStatus: GoogleSheetsStatusPayload | null;
  syncingSheets: boolean;
  onOpenCustomFields: () => void;
  onOpenImport: () => void;
  onOpenSheets: () => void;
  onQuickRefreshSheets: () => void;
  onOpenAddForm: () => void;
  search: string;
  onSearchChange: (value: string) => void;
  allTags: Tag[];
  tagsMap: Record<string, Tag>;
  selectedTagIds: string[];
  onToggleTagFilter: (tagId: string) => void;
  onClearTagFilters: () => void;
  selectedCount: number;
  onClearSelection: () => void;
  onOpenBulkDelete: () => void;
}

export function ContactsToolbar({
  totalCount,
  canEdit,
  canEditSettings,
  sheetsStatus,
  syncingSheets,
  onOpenCustomFields,
  onOpenImport,
  onOpenSheets,
  onQuickRefreshSheets,
  onOpenAddForm,
  search,
  onSearchChange,
  allTags,
  tagsMap,
  selectedTagIds,
  onToggleTagFilter,
  onClearTagFilters,
  selectedCount,
  onClearSelection,
  onOpenBulkDelete,
}: ContactsToolbarProps) {
  const t = useTranslations('Contacts.page');
  const tGate = useTranslations('GatedButton');

  return (
    <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">{t('title')}</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {totalCount > 0 ? t('subtitle', { count: totalCount }) : t('subtitleZero')}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canEditSettings && (
            <Button
              variant="outline"
              onClick={onOpenCustomFields}
              className="border-border text-muted-foreground hover:bg-muted"
            >
              <SlidersHorizontal className="size-4" />
              {t('customFieldsBtn')}
            </Button>
          )}
          <GatedButton
            variant="outline"
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={onOpenImport}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <Upload className="size-4" />
            {t('importBtn')}
          </GatedButton>
          <Button
            variant="outline"
            onClick={onOpenSheets}
            className="border-border text-muted-foreground hover:bg-muted"
          >
            <FileSpreadsheet className="size-4 text-emerald-500" />
            {t('googleSheetsBtn')}
          </Button>
          {sheetsStatus?.connected && sheetsStatus.spreadsheetId && (
            <GatedButton
              variant="outline"
              canAct={canEdit}
              gateReason={tGate('reasons.addOrImportContacts')}
              onClick={onQuickRefreshSheets}
              disabled={syncingSheets}
              className="border-border text-foreground hover:bg-muted"
            >
              <RefreshCw
                className={`size-4 ${syncingSheets ? 'animate-spin' : ''}`}
              />
              {t('refreshSheetsBtn')}
            </GatedButton>
          )}
          <GatedButton
            canAct={canEdit}
            gateReason={tGate('reasons.addOrImportContacts')}
            onClick={onOpenAddForm}
            className="bg-primary hover:bg-primary/90 text-primary-foreground"
          >
            <Plus className="size-4" />
            {t('addContactBtn')}
          </GatedButton>
        </div>
      </div>

      {/* Search + tag filter */}
      <div className="space-y-2">
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="relative w-full max-w-sm">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              value={search}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder={t('searchPlaceholder')}
              className="pl-8 bg-card border-border text-foreground placeholder:text-muted-foreground"
            />
          </div>

          <Popover>
            <PopoverTrigger
              render={
                <Button
                  variant="outline"
                  className="border-border text-muted-foreground hover:bg-muted shrink-0"
                />
              }
            >
              <Filter className="size-4" />
              {t('filterByTags')}
              {selectedTagIds.length > 0 && (
                <span className="ml-1 inline-flex items-center justify-center rounded-full bg-primary px-1.5 text-[10px] font-semibold text-primary-foreground">
                  {selectedTagIds.length}
                </span>
              )}
            </PopoverTrigger>
            <PopoverContent align="start" className="w-64 p-0">
              <div className="flex items-center justify-between px-3 py-2 border-b border-border">
                <span className="text-sm font-medium text-popover-foreground">
                  {t('filterByTags')}
                </span>
                {selectedTagIds.length > 0 && (
                  <button
                    onClick={onClearTagFilters}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    {t('clearAll')}
                  </button>
                )}
              </div>
              {allTags.length === 0 ? (
                <p className="px-3 py-4 text-sm text-muted-foreground text-center">
                  {t('noTagsYet')}
                </p>
              ) : (
                <div className="max-h-64 overflow-y-auto py-1">
                  {allTags.map((tag) => (
                    <label
                      key={tag.id}
                      className="flex items-center gap-2.5 px-3 py-1.5 cursor-pointer hover:bg-muted/50"
                    >
                      <Checkbox
                        checked={selectedTagIds.includes(tag.id)}
                        onCheckedChange={() => onToggleTagFilter(tag.id)}
                        aria-label={t('filterByTag', { name: tag.name })}
                      />
                      <span
                        className="size-2.5 shrink-0 rounded-full"
                        style={{ backgroundColor: tag.color }}
                      />
                      <span className="text-sm text-popover-foreground truncate">
                        {tag.name}
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </PopoverContent>
          </Popover>
        </div>

        {/* Active tag-filter chips */}
        {selectedTagIds.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5">
            {selectedTagIds.map((id) => {
              const tag = tagsMap[id];
              if (!tag) return null;
              return (
                <span
                  key={id}
                  className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium"
                  style={{
                    backgroundColor: tag.color + '20',
                    color: tag.color,
                  }}
                >
                  {tag.name}
                  <button
                    onClick={() => onToggleTagFilter(id)}
                    aria-label={t('removeTagFilter', { name: tag.name })}
                    className="hover:opacity-70"
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
            <button
              onClick={onClearTagFilters}
              className="text-xs text-muted-foreground hover:text-foreground px-1"
            >
              {t('clearAll')}
            </button>
          </div>
        )}
      </div>

      {/* Bulk action bar */}
      {selectedCount > 0 && (
        <div className="flex items-center justify-between gap-4 rounded-lg border border-border bg-muted/40 px-4 py-2">
          <p className="text-sm text-foreground">
            {t('selectedCount', { count: selectedCount })}
          </p>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={onClearSelection}
              className="text-muted-foreground hover:text-foreground"
            >
              {t('clearSelection')}
            </Button>
            <GatedButton
              variant="destructive"
              size="sm"
              canAct={canEdit}
              gateReason={tGate('reasons.deleteContacts')}
              onClick={onOpenBulkDelete}
            >
              <Trash2 className="size-4" />
              {t('deleteSelected')}
            </GatedButton>
          </div>
        </div>
      )}
    </>
  );
}
