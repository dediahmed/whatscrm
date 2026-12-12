import { History, Loader2, Plus, Search, Trash2, X } from 'lucide-react'
import { useTranslations } from 'next-intl'
import type { PlaygroundSessionSummary } from '@/lib/ai/playground-sessions'

interface PlaygroundSidebarProps {
  sidebarOpen: boolean
  mobileDrawerOpen: boolean
  onCloseMobileDrawer: () => void
  onStartNewChat: () => void
  searchQuery: string
  onSearchQueryChange: (q: string) => void
  sessionsLoading: boolean
  totalSessionCount: number
  filteredSessions: PlaygroundSessionSummary[]
  activeSessionId: string | null
  deletingSessionId: string | null
  onSelectSession: (id: string) => void
  onDeleteSession: (id: string) => void
  kbDocsCount: number
  connectedProvidersCount: number
}

export function PlaygroundSidebar({
  sidebarOpen,
  mobileDrawerOpen,
  onCloseMobileDrawer,
  onStartNewChat,
  searchQuery,
  onSearchQueryChange,
  sessionsLoading,
  totalSessionCount,
  filteredSessions,
  activeSessionId,
  deletingSessionId,
  onSelectSession,
  onDeleteSession,
  kbDocsCount,
  connectedProvidersCount,
}: PlaygroundSidebarProps) {
  const t = useTranslations('Agents.playground')

  const body = (
    <div className="flex h-full flex-col bg-card/70">
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3.5">
        <div className="flex min-w-0 items-center gap-2">
          <History className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate text-sm font-semibold text-foreground">
            {t('historyTitle')}
          </span>
        </div>
        <button
          type="button"
          onClick={onStartNewChat}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/60 px-3 text-xs font-medium text-foreground transition-colors hover:bg-muted"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>{t('newChatShort')}</span>
        </button>
      </div>

      <div className="px-3 pt-3 pb-2">
        <div className="flex h-9 items-center gap-2 rounded-xl border border-border bg-muted/50 px-3">
          <Search className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
            placeholder={t('searchHistory')}
            className="min-w-0 flex-1 bg-transparent text-xs text-foreground placeholder:text-muted-foreground focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchQueryChange('')}
              className="text-muted-foreground hover:text-foreground"
              aria-label={t('clearSearch')}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="px-3.5 pt-1.5 pb-1">
        <span className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
          {t('recentChats')}
        </span>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto px-2.5 py-1">
        {sessionsLoading ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : filteredSessions.length === 0 ? (
          <p className="px-2 py-6 text-center text-xs text-muted-foreground">
            {totalSessionCount === 0 ? t('historyEmpty') : t('historyNoMatches')}
          </p>
        ) : (
          filteredSessions.map((s) => {
            const isSelected = s.id === activeSessionId
            return (
              <div
                key={s.id}
                className={`group flex items-center gap-2 rounded-xl px-2.5 py-2 transition-colors ${
                  isSelected
                    ? 'border border-border bg-muted text-foreground'
                    : 'border border-transparent text-muted-foreground hover:bg-muted/50 hover:text-foreground'
                }`}
              >
                <button
                  type="button"
                  onClick={() => onSelectSession(s.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="truncate text-xs font-medium text-foreground">
                    {s.title}
                  </p>
                  <p className="mt-0.5 flex items-center gap-1.5 text-xs tabular-nums text-muted-foreground">
                    <span>{t('messageCount', { count: s.message_count })}</span>
                    {s.model && (
                      <>
                        <span>·</span>
                        <span className="truncate">{s.model}</span>
                      </>
                    )}
                  </p>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteSession(s.id)}
                  disabled={deletingSessionId === s.id}
                  className="shrink-0 rounded-md p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-destructive/10 hover:text-destructive group-hover:opacity-100 focus:opacity-100"
                  title={t('deleteSession')}
                  aria-label={t('deleteSession')}
                >
                  {deletingSessionId === s.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            )
          })
        )}
      </div>

      <div className="border-t border-border px-3.5 py-3">
        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
          <div className="flex min-w-0 items-center gap-2">
            <span
              className={`h-2 w-2 shrink-0 rounded-full ${
                kbDocsCount > 0 ? 'bg-emerald-500' : 'bg-muted-foreground/40'
              }`}
            />
            <span className="truncate">
              {t('kbCountLabel', { count: kbDocsCount })}
            </span>
          </div>
          <span className="shrink-0 font-mono tabular-nums">
            {connectedProvidersCount} API
          </span>
        </div>
      </div>
    </div>
  )

  return (
    <>
      {sidebarOpen && (
        <aside className="hidden w-[260px] shrink-0 border-r border-border lg:block">
          {body}
        </aside>
      )}

      {mobileDrawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <button
            type="button"
            aria-label={t('closeSidebar')}
            onClick={onCloseMobileDrawer}
            className="fixed inset-0 bg-black/50 backdrop-blur-xs"
          />
          <aside className="relative z-10 h-full w-[272px] border-r border-border bg-card shadow-2xl">
            {body}
          </aside>
        </div>
      )}
    </>
  )
}
