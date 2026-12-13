"use client";

import {
  ChevronDown,
  UserPlus,
  Check,
  Clock,
  ArrowLeft,
  RefreshCw,
  PanelRightOpen,
  PanelRightClose,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { PresenceDot } from "@/components/presence/presence-dot";
import { Badge } from "@/components/ui/badge";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { usePresence } from "@/hooks/use-presence";
import { presenceLabel } from "@/lib/presence";
import { cn } from "@/lib/utils";
import { contactHandle } from "@/lib/whatsapp/wa-identity";
import type { Contact, ConversationStatus, Profile } from "@/types";

export const STATUS_OPTIONS: {
  label: string;
  value: ConversationStatus;
  color: string;
}[] = [
  { label: "Open", value: "open", color: "text-primary" },
  { label: "Pending", value: "pending", color: "text-amber-400" },
  { label: "Closed", value: "closed", color: "text-muted-foreground" },
];

interface ThreadHeaderProps {
  contact: Contact;
  displayName: string;
  sessionInfo: { expired: boolean; remaining: string };
  onBack?: () => void;
  onOpenMobileContact?: () => void;
  contactPanelOpen?: boolean;
  onToggleContactPanel?: () => void;
  onRefresh?: () => void;
  isRefreshing: boolean;
  onRefreshClick: () => void;
  canSend: boolean;
  currentStatus: { label: string; value: ConversationStatus; color: string } | undefined;
  onStatusChange: (status: ConversationStatus) => void;
  assignedAgentId: string | null;
  assignLabel: string;
  profiles: Profile[];
  currentUserId: string | undefined;
  onAssignChange: (agentId: string | null) => void;
}

export function ThreadHeader({
  contact,
  displayName,
  sessionInfo,
  onBack,
  onOpenMobileContact,
  contactPanelOpen,
  onToggleContactPanel,
  onRefresh,
  isRefreshing,
  onRefreshClick,
  canSend,
  currentStatus,
  onStatusChange,
  assignedAgentId,
  assignLabel,
  profiles,
  currentUserId,
  onAssignChange,
}: ThreadHeaderProps) {
  const t = useTranslations("Inbox.messageThread");
  const { getPresence, getRow, now } = usePresence();

  return (
    // Header — solid card surface sits on top of the doodle so the
    // name/avatar/dropdowns stay legible.
    <div className="flex items-center justify-between gap-2 border-b border-border bg-card px-3 py-3 sm:px-4">
      <div className="flex min-w-0 items-center gap-2 sm:gap-3">
        {/* Back-to-list button — mobile only. Hidden on lg+ where the
            conversation list is always visible next to the thread. */}
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            aria-label={t("backToConversations")}
            className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden"
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
        )}
        <div className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-foreground">
          {displayName.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-foreground">{displayName}</h2>
          <p className="truncate text-xs text-muted-foreground">
            {contactHandle(contact)}
          </p>
        </div>
        {/* Session timer badge — hidden on the narrowest phones so
            the name + back arrow keep their room. */}
        <Badge
          variant="outline"
          className={cn(
            "ml-1 hidden gap-1 border-border text-[10px] sm:inline-flex sm:ml-2",
            sessionInfo.expired ? "text-red-400" : "text-primary",
          )}
        >
          <Clock className="h-3 w-3" />
          {sessionInfo.remaining}
        </Badge>
      </div>

      <div className="flex items-center gap-2">
        {/* Contact-panel toggle — desktop only. The contact sidebar
            eats a chunk of horizontal width that crowds the thread on
            smaller laptops; this lets agents reclaim it when they just
            want to read and reply. Hidden on mobile, where the sidebar
            never renders as a permanent panel anyway. Issue #258. */}
        {onOpenMobileContact && (
          <button
            type="button"
            onClick={onOpenMobileContact}
            aria-label={t("showContactPanel")}
            title={t("showContact")}
            className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground lg:hidden"
          >
            <PanelRightOpen className="h-4 w-4" />
          </button>
        )}
        {onToggleContactPanel && (
          <button
            type="button"
            onClick={onToggleContactPanel}
            aria-label={
              contactPanelOpen ? t("hideContactPanel") : t("showContactPanel")
            }
            title={contactPanelOpen ? t("hideContact") : t("showContact")}
            aria-pressed={contactPanelOpen}
            className={cn(
              "hidden h-7 w-7 items-center justify-center rounded-md transition-colors hover:bg-muted hover:text-foreground lg:inline-flex",
              contactPanelOpen ? "text-primary" : "text-muted-foreground",
            )}
          >
            {contactPanelOpen ? (
              <PanelRightClose className="h-4 w-4" />
            ) : (
              <PanelRightOpen className="h-4 w-4" />
            )}
          </button>
        )}

        {/* Manual refresh — forces a refetch of the messages + the
            conversation list (the parent bumps its resyncToken). Useful
            when realtime missed an event or the agent just wants to be
            sure nothing's stale. Only rendered when the parent wires
            up `onRefresh`. */}
        {onRefresh && (
          <button
            type="button"
            onClick={onRefreshClick}
            disabled={isRefreshing}
            aria-label={t("refreshConversation")}
            title={t("refresh")}
            className={cn(
              "inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-60",
            )}
          >
            <RefreshCw
              className={cn("h-3.5 w-3.5", isRefreshing && "animate-spin")}
            />
          </button>
        )}

        {/* Status dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={!canSend}
            className={cn(
              "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
              currentStatus?.color ?? "text-muted-foreground",
            )}
          >
            {currentStatus ? t(`status${currentStatus.label}`) : t("status")}
            <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="border-border bg-popover"
          >
            {STATUS_OPTIONS.map((opt) => (
              <DropdownMenuItem
                key={opt.value}
                onClick={() => onStatusChange(opt.value)}
                className={cn("text-sm", opt.color)}
              >
                {t(`status${opt.label}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* Assign dropdown */}
        <DropdownMenu>
          <DropdownMenuTrigger
            disabled={!canSend}
            className={cn(
              "inline-flex items-center justify-center h-7 gap-1 px-2 text-xs rounded-md hover:bg-muted disabled:cursor-not-allowed disabled:opacity-60",
              assignedAgentId ? "text-primary" : "text-muted-foreground",
            )}
          >
            <UserPlus className="h-3 w-3" />
            <span className="hidden sm:inline">{assignLabel}</span>
            <ChevronDown className="h-3 w-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="border-border bg-popover"
          >
            {profiles.length === 0 ? (
              <DropdownMenuItem disabled className="text-sm text-muted-foreground">
                {t("noTeammates")}
              </DropdownMenuItem>
            ) : (
              profiles.map((p) => {
                const isSelected = p.user_id === assignedAgentId;
                const presence = getPresence(p.user_id);
                return (
                  <DropdownMenuItem
                    key={p.id}
                    onClick={() => onAssignChange(p.user_id)}
                    className={cn(
                      "text-sm",
                      isSelected ? "text-primary" : "text-popover-foreground",
                    )}
                  >
                    <PresenceDot
                      status={presence}
                      label={presenceLabel(
                        presence,
                        getRow(p.user_id)?.last_seen_at ?? null,
                        now,
                      )}
                      className="mr-2"
                    />
                    <span className="flex-1">
                      {p.full_name}
                      {p.user_id === currentUserId ? t("me") : ""}
                    </span>
                    {isSelected && <Check className="ml-2 h-3 w-3" />}
                  </DropdownMenuItem>
                );
              })
            )}
            {assignedAgentId && (
              <>
                <DropdownMenuSeparator className="bg-border" />
                <DropdownMenuItem
                  onClick={() => onAssignChange(null)}
                  className="text-sm text-muted-foreground"
                >
                  {t("unassign")}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}
