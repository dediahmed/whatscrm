'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { toast } from 'sonner';
import { useLocale, useTranslations } from 'next-intl';
import {
  ArrowRight,
  Bot,
  History,
  Loader2,
  MessageSquare,
  Plus,
  Send,
  Trash2,
  UserCircle2,
  X,
} from 'lucide-react';
import { getDateLocale } from '@/i18n/date-locale';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import type {
  PlaygroundSessionSummary,
  PlaygroundStoredMessage,
} from '@/lib/ai/playground-sessions';

interface Turn {
  id?: string;
  role: 'user' | 'assistant';
  content: string;
  /** assistant-only: the agent signalled a human handoff on this turn. */
  handoff?: boolean;
}

export function AiPlayground({ onGoToSetup }: { onGoToSetup?: () => void }) {
  const t = useTranslations('Agents.playground');
  const locale = useLocale();
  const dateLocale = getDateLocale(locale);

  const [sessions, setSessions] = useState<PlaygroundSessionSummary[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [loadingSession, setLoadingSession] = useState(false);
  const [deletingSessionId, setDeletingSessionId] = useState<string | null>(null);
  const [mobileHistoryOpen, setMobileHistoryOpen] = useState(false);

  const [turns, setTurns] = useState<Turn[]>([]);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);

  const scrollRef = useRef<HTMLDivElement>(null);
  const activeLoadTokenRef = useRef(0);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [turns, sending]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/ai/playground/sessions', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          if (!cancelled) toast.error(data?.error ?? t('historyLoadFailed'));
          return;
        }
        if (!cancelled && Array.isArray(data?.sessions)) {
          setSessions(data.sessions as PlaygroundSessionSummary[]);
        }
      } catch {
        if (!cancelled) toast.error(t('historyLoadFailed'));
      } finally {
        if (!cancelled) setLoadingSessions(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [t]);

  const startNewChat = () => {
    if (sending) return;
    activeLoadTokenRef.current += 1;
    setActiveSessionId(null);
    setTurns([]);
    setLoadingSession(false);
    setMobileHistoryOpen(false);
  };

  const selectSession = async (sessionId: string) => {
    if (sending) return;
    if (sessionId === activeSessionId) {
      setMobileHistoryOpen(false);
      return;
    }
    const token = ++activeLoadTokenRef.current;
    setLoadingSession(true);
    setMobileHistoryOpen(false);
    try {
      const res = await fetch(`/api/ai/playground/sessions/${sessionId}`, {
        cache: 'no-store',
      });
      const data = await res.json().catch(() => ({}));
      if (token !== activeLoadTokenRef.current) return;
      if (!res.ok) {
        toast.error(data?.error ?? t('sessionLoadFailed'));
        return;
      }
      const stored = Array.isArray(data?.messages)
        ? (data.messages as PlaygroundStoredMessage[])
        : [];
      setActiveSessionId(sessionId);
      setTurns(
        stored.map((m) => ({
          id: m.id,
          role: m.role,
          content: m.content,
          handoff: Boolean(m.handoff),
        })),
      );
    } catch {
      if (token === activeLoadTokenRef.current) {
        toast.error(t('sessionLoadFailed'));
      }
    } finally {
      if (token === activeLoadTokenRef.current) {
        setLoadingSession(false);
      }
    }
  };

  const deleteSession = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    if (deletingSessionId || sending) return;
    setDeletingSessionId(sessionId);
    try {
      const res = await fetch(`/api/ai/playground/sessions/${sessionId}`, {
        method: 'DELETE',
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data?.error ?? t('sessionDeleteFailed'));
        return;
      }
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
      if (activeSessionId === sessionId) {
        setActiveSessionId(null);
        setTurns([]);
      }
      toast.success(t('sessionDeleted'));
    } catch {
      toast.error(t('sessionDeleteFailed'));
    } finally {
      setDeletingSessionId(null);
    }
  };

  const send = async () => {
    const text = input.trim();
    if (!text || sending || loadingSession) return;

    const next: Turn[] = [...turns, { role: 'user', content: text }];
    setTurns(next);
    setInput('');
    setSending(true);
    try {
      const res = await fetch('/api/ai/playground', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          session_id: activeSessionId,
          messages: next.map((turn) => ({ role: turn.role, content: turn.content })),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        if (data.code === 'ai_not_configured') {
          toast.error(t('notConfigured'));
        } else {
          toast.error(data.error ?? t('noReply'));
        }
        setTurns(turns);
        setInput(text);
        return;
      }

      setTurns([
        ...next,
        {
          role: 'assistant',
          content:
            typeof data.reply === 'string' && data.reply.trim()
              ? data.reply
              : '',
          handoff: Boolean(data.handoff),
        },
      ]);

      if (data.session && typeof data.session.id === 'string') {
        const updatedSession = data.session as PlaygroundSessionSummary;
        setActiveSessionId(updatedSession.id);
        setSessions((prev) => [
          updatedSession,
          ...prev.filter((s) => s.id !== updatedSession.id),
        ]);
      }
    } catch {
      toast.error(t('unreachable'));
      setTurns(turns);
      setInput(text);
    } finally {
      setSending(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void send();
    }
  };

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const historyList = (
    <>
      <div className="flex items-center justify-between border-b border-border px-3 py-3">
        <div className="flex items-center gap-1.5">
          <History className="h-4 w-4 text-muted-foreground" />
          <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t('historyTitle')}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={startNewChat}
            disabled={sending}
            className="h-7 px-2 text-xs"
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('newChat')}
          </Button>
          {mobileHistoryOpen && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setMobileHistoryOpen(false)}
              className="h-7 w-7 md:hidden"
              aria-label={t('historyTitle')}
            >
              <X className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {loadingSessions ? (
          <div className="flex items-center justify-center py-8 text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        ) : sessions.length === 0 ? (
          <div className="px-2 py-8 text-center">
            <MessageSquare className="mx-auto mb-2 h-6 w-6 text-muted-foreground/50" />
            <p className="text-xs font-medium text-muted-foreground">
              {t('historyEmpty')}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground/80">
              {t('historyEmptyHint')}
            </p>
          </div>
        ) : (
          sessions.map((session) => {
            const selected = session.id === activeSessionId;
            const deleting = deletingSessionId === session.id;
            return (
              <div
                key={session.id}
                role="button"
                tabIndex={0}
                onClick={() => void selectSession(session.id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    void selectSession(session.id);
                  }
                }}
                className={cn(
                  'group flex w-full cursor-pointer items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors',
                  selected
                    ? 'bg-primary/10 text-foreground'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground',
                )}
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-foreground">
                    {session.title}
                  </p>
                  <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-muted-foreground">
                    <span className="truncate">
                      {formatDistanceToNow(new Date(session.last_message_at), {
                        addSuffix: true,
                        locale: dateLocale,
                      })}
                    </span>
                    <span>·</span>
                    <span className="shrink-0">
                      {t('messagesCount', { count: session.message_count })}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={(e) => void deleteSession(e, session.id)}
                  disabled={deleting || sending}
                  aria-label={t('deleteSession')}
                  title={t('deleteSession')}
                  className={cn(
                    'mt-0.5 shrink-0 rounded p-1 text-muted-foreground transition-opacity hover:bg-destructive/10 hover:text-destructive',
                    deleting
                      ? 'opacity-100'
                      : 'opacity-0 group-hover:opacity-100 focus:opacity-100',
                  )}
                >
                  {deleting ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Trash2 className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            );
          })
        )}
      </div>
    </>
  );

  return (
    <div className="relative flex h-[68vh] min-h-[500px] overflow-hidden rounded-xl border border-border bg-card">
      {/* Desktop history sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-muted/20 md:flex lg:w-72">
        {historyList}
      </aside>

      {/* Mobile history drawer */}
      {mobileHistoryOpen && (
        <aside className="absolute inset-y-0 left-0 z-20 flex w-72 max-w-[85%] flex-col border-r border-border bg-card shadow-lg md:hidden">
          {historyList}
        </aside>
      )}

      {/* Active chat area */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-border px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => setMobileHistoryOpen((v) => !v)}
              className="h-8 w-8 shrink-0 md:hidden"
              aria-label={t('historyTitle')}
            >
              <History className="h-4 w-4" />
            </Button>
            <Bot className="h-4 w-4 shrink-0 text-primary" />
            <span className="truncate text-sm font-medium text-foreground">
              {activeSession ? activeSession.title : t('title')}
            </span>
            {!activeSession && (
              <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                {t('subtitle')}
              </span>
            )}
            {activeSession?.model && (
              <span className="hidden shrink-0 rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[11px] text-muted-foreground sm:inline-block">
                {activeSession.model}
              </span>
            )}
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={startNewChat}
            disabled={(turns.length === 0 && !activeSessionId) || sending}
            className="shrink-0 text-muted-foreground"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" /> {t('newChat')}
          </Button>
        </div>

        {/* Transcript */}
        <div ref={scrollRef} className="flex-1 space-y-4 overflow-y-auto p-4">
          {loadingSession ? (
            <div className="flex h-full items-center justify-center text-muted-foreground">
              <Loader2 className="h-5 w-5 animate-spin" />
            </div>
          ) : turns.length === 0 ? (
            <div className="flex h-full flex-col items-center justify-center text-center text-sm text-muted-foreground">
              <Bot className="mb-2 h-8 w-8 text-muted-foreground/60" />
              <p>{t('emptyTitle')}</p>
              <p className="mt-1 text-xs">{t('emptyDesc')}</p>
              {onGoToSetup && (
                <Button
                  variant="link"
                  size="sm"
                  onClick={onGoToSetup}
                  className="mt-1 h-auto p-0 text-xs"
                >
                  {t('goToSetup')} <ArrowRight className="ml-1 h-3 w-3" />
                </Button>
              )}
            </div>
          ) : null}

          {!loadingSession &&
            turns.map((turn, i) => (
              <div
                key={turn.id ?? i}
                className={cn(
                  'flex gap-2',
                  turn.role === 'user' ? 'justify-end' : 'justify-start',
                )}
              >
                {turn.role === 'assistant' && (
                  <Bot className="mt-1 h-5 w-5 shrink-0 text-primary" />
                )}
                <div
                  className={cn(
                    'max-w-[80%] rounded-2xl px-3.5 py-2 text-sm',
                    turn.role === 'user'
                      ? 'rounded-br-sm bg-primary text-primary-foreground'
                      : 'rounded-bl-sm bg-muted text-foreground',
                  )}
                >
                  {turn.content && (
                    <p className="whitespace-pre-wrap">{turn.content}</p>
                  )}
                  {turn.role === 'assistant' && turn.handoff && (
                    <p
                      className={cn(
                        'flex items-center gap-1 text-xs text-amber-500',
                        turn.content && 'mt-1.5 border-t border-border/50 pt-1.5',
                      )}
                    >
                      <UserCircle2 className="h-3.5 w-3.5" />
                      {t('handoff')}
                    </p>
                  )}
                </div>
                {turn.role === 'user' && (
                  <UserCircle2 className="mt-1 h-5 w-5 shrink-0 text-muted-foreground" />
                )}
              </div>
            ))}

          {sending && (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Bot className="h-5 w-5 text-primary" />
              <Loader2 className="h-4 w-4 animate-spin" /> {t('thinking')}
            </div>
          )}
        </div>

        {/* Composer */}
        <div className="flex items-end gap-2 border-t border-border p-3">
          <textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('placeholder')}
            rows={1}
            disabled={loadingSession}
            className="flex-1 resize-none rounded-xl border border-border bg-muted px-4 py-2.5 text-sm text-foreground placeholder-muted-foreground outline-none focus:border-primary/50"
          />
          <Button
            size="sm"
            onClick={send}
            disabled={!input.trim() || sending || loadingSession}
            className="h-9 w-9 shrink-0 p-0"
          >
            {sending ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </Button>
        </div>
      </div>
    </div>
  );
}
