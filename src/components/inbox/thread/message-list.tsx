"use client";

import type { RefObject } from "react";
import { format, isToday, isYesterday } from "date-fns";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { businessReactionOn } from "@/lib/inbox/business-reaction";
import { matchMessageTemplate } from "@/lib/whatsapp/template-message-view";
import type {
  Contact,
  InteractiveMessagePayload,
  Message,
  MessageReaction,
  MessageTemplate,
} from "@/types";
import { MessageActions } from "../message-actions";
import { MessageBubble } from "../message-bubble";
import { buildReplyPreview } from "../reply-quote";

export function formatDateSeparator(
  dateStr: string,
  t: ReturnType<typeof useTranslations>,
  locale: string,
): string {
  const date = new Date(dateStr);
  if (isToday(date)) return t("today");
  if (isYesterday(date)) return t("yesterday");
  return date.toLocaleDateString(locale, {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
}

export function groupMessagesByDate(messages: Message[]) {
  const groups: { date: string; messages: Message[] }[] = [];
  let currentDate = "";

  for (const msg of messages) {
    const day = format(new Date(msg.created_at), "yyyy-MM-dd");
    if (day !== currentDate) {
      currentDate = day;
      groups.push({ date: msg.created_at, messages: [msg] });
    } else {
      groups[groups.length - 1].messages.push(msg);
    }
  }

  return groups;
}

interface ThreadMessageListProps {
  scrollRef: RefObject<HTMLDivElement | null>;
  loading: boolean;
  messages: Message[];
  hasOlderMessages: boolean;
  canShowLoadOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  messagesById: Map<string, Message>;
  reactionsByMessageId: Map<string, MessageReaction[]>;
  sentTemplates: MessageTemplate[];
  contact: Contact;
  canSend: boolean;
  onStartReply: (msg: Message) => void;
  onPostReaction: (messageId: string, emoji: string) => void;
  onOpenMedia: (messageId: string | null) => void;
  onRetryText: (text: string, replyToId?: string) => void;
  onRetryInteractive: (payload: InteractiveMessagePayload, replyToId?: string) => void;
}

export function ThreadMessageList({
  scrollRef,
  loading,
  messages,
  hasOlderMessages,
  canShowLoadOlder,
  loadingOlder,
  onLoadOlder,
  messagesById,
  reactionsByMessageId,
  sentTemplates,
  contact,
  canSend,
  onStartReply,
  onPostReaction,
  onOpenMedia,
  onRetryText,
  onRetryInteractive,
}: ThreadMessageListProps) {
  const t = useTranslations("Inbox.messageThread");
  const locale = useLocale();
  const tQuote = useTranslations("Inbox.replyQuote");

  const messageGroups = groupMessagesByDate(messages);

  return (
    <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 py-4">
      {loading ? (
        <div className="flex items-center justify-center py-12">
          <div className="h-5 w-5 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        </div>
      ) : messages.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-12">
          <p className="text-sm text-muted-foreground">{t("noMessagesYet")}</p>
          <p className="text-xs text-muted-foreground">
            {t("sendTemplateHint")}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {hasOlderMessages && canShowLoadOlder && (
            <div className="flex justify-center">
              <Button
                variant="outline"
                size="sm"
                onClick={onLoadOlder}
                disabled={loadingOlder}
              >
                {loadingOlder ? t("loadingOlder") : t("loadOlder")}
              </Button>
            </div>
          )}
          {messageGroups.map((group) => (
            <div key={group.date}>
              {/* Date separator */}
              <div className="mb-4 flex items-center justify-center">
                <span className="rounded-full bg-muted px-3 py-1 text-[10px] font-medium text-muted-foreground">
                  {formatDateSeparator(group.date, t, locale)}
                </span>
              </div>
              {/* Messages */}
              <div className="space-y-2">
                {group.messages.map((msg) => {
                  const parent = msg.reply_to_message_id
                    ? messagesById.get(msg.reply_to_message_id)
                    : null;
                  const reply = parent
                    ? {
                        authorLabel:
                          parent.sender_type === "agent" || parent.sender_type === "bot"
                            ? t("me")
                            : contact?.name || contact?.phone || t("unknown"),
                        preview: buildReplyPreview(parent, tQuote),
                      }
                    : null;
                  const msgReactions = reactionsByMessageId.get(msg.id);
                  const canReactToMessage =
                    canSend &&
                    !msg.id.startsWith("temp-") &&
                    msg.status !== "failed";
                  // Toggle is computed at the call site — no extra hook.
                  const handlePillToggle = (emoji: string) => {
                    const current = businessReactionOn(msgReactions, msg.id);
                    const next = current?.emoji === emoji ? "" : emoji;
                    onPostReaction(msg.id, next);
                  };
                  const retryFailed =
                    canSend &&
                    msg.status === "failed" &&
                    (msg.content_type === "text" ||
                      (msg.content_type === "interactive" && !!msg.interactive_payload))
                      ? () => {
                          if (msg.content_type === "interactive" && msg.interactive_payload) {
                            onRetryInteractive(
                              msg.interactive_payload,
                              msg.reply_to_message_id ?? undefined,
                            );
                          } else if (msg.content_text) {
                            onRetryText(
                              msg.content_text,
                              msg.reply_to_message_id ?? undefined,
                            );
                          }
                        }
                      : undefined;
                  return (
                    <MessageActions
                      key={msg.id}
                      message={msg}
                      onReply={canSend ? () => onStartReply(msg) : undefined}
                      onReact={
                        canReactToMessage
                          ? (emoji) => {
                              if (emoji) onPostReaction(msg.id, emoji);
                            }
                          : undefined
                      }
                    >
                      <MessageBubble
                        message={msg}
                        template={
                          msg.content_type === "template"
                            ? matchMessageTemplate(msg, sentTemplates)
                            : null
                        }
                        reply={reply}
                        reactions={msgReactions}
                        onToggleReaction={canReactToMessage ? handlePillToggle : undefined}
                        onOpenMedia={onOpenMedia}
                        onRetry={retryFailed}
                      />
                    </MessageActions>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
