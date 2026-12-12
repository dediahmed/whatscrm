"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Bell,
  Bot,
  ChevronLeft,
  Crown,
  GitBranch,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  Settings,
  Shield,
  User,
  UserCog,
  Users,
  UsersRound,
  Workflow,
  X,
  Zap,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";
import { useAuth } from "@/hooks/use-auth";
import { useTotalUnread } from "@/hooks/use-total-unread";
import { useUnreadNotifications } from "@/hooks/use-unread-notifications";
import type { AccountRole } from "@/lib/auth/roles";
import { BrandMark } from "@/components/layout/brand-mark";
import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const ROLE_CHIP: Record<
  AccountRole,
  { icon: typeof Crown; labelKey: string; className: string }
> = {
  owner: {
    icon: Crown,
    labelKey: "roleOwner",
    className: "border-amber-500/40 bg-amber-500/10 text-amber-400",
  },
  admin: {
    icon: Shield,
    labelKey: "roleAdmin",
    className: "border-primary/40 bg-primary/10 text-primary",
  },
  agent: {
    icon: UserCog,
    labelKey: "roleAgent",
    className: "border-border bg-muted text-foreground",
  },
  viewer: {
    icon: User,
    labelKey: "roleViewer",
    className: "border-border bg-card text-muted-foreground",
  },
};

interface NavItem {
  href: string;
  labelKey: string;
  icon: typeof LayoutDashboard;
  beta?: boolean;
}

interface NavGroup {
  labelKey: string;
  items: NavItem[];
}

const navGroups: NavGroup[] = [
  {
    labelKey: "groupWorkspace",
    items: [
      { href: "/dashboard", labelKey: "dashboard", icon: LayoutDashboard },
      { href: "/inbox", labelKey: "inbox", icon: MessageSquare },
      { href: "/notifications", labelKey: "notifications", icon: Bell },
    ],
  },
  {
    labelKey: "groupCrm",
    items: [
      { href: "/contacts", labelKey: "contacts", icon: Users },
      { href: "/pipelines", labelKey: "pipelines", icon: GitBranch },
    ],
  },
  {
    labelKey: "groupAutomation",
    items: [
      { href: "/broadcasts", labelKey: "broadcasts", icon: Radio },
      { href: "/automations", labelKey: "automations", icon: Zap },
      { href: "/flows", labelKey: "flows", icon: Workflow, beta: true },
      { href: "/agents", labelKey: "aiAgents", icon: Bot },
    ],
  },
];

const railItems: NavItem[] = navGroups.flatMap((g) => g.items);

const bottomNavItems: NavItem[] = [
  { href: "/settings", labelKey: "settings", icon: Settings },
];

interface SidebarProps {
  /** Controlled on mobile by the Header's hamburger button. Ignored on lg+. */
  open?: boolean;
  onClose?: () => void;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
}

export function Sidebar({
  open = false,
  onClose,
  collapsed = false,
  onToggleCollapse,
}: SidebarProps) {
  const t = useTranslations("Sidebar");
  const pathname = usePathname();
  const reduceMotion = useReducedMotion();
  const { profile, profileLoading, account, accountRole, canEditSettings, signOut } =
    useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();

  const showAccountStrip =
    !profileLoading &&
    !!account?.name &&
    account.name !== profile?.full_name;

  useEffect(() => {
    onClose?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  useEffect(() => {
    if (!open) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, onClose]);

  const activeRoute = (href: string) =>
    pathname === href || (href !== "/dashboard" && pathname.startsWith(href));

  const capsuleFillPct = Math.min(100, Math.max(28, 35 + totalUnread * 12));

  return (
    <>
      <button
        type="button"
        aria-label={t("closeMenu")}
        onClick={onClose}
        className={cn(
          "fixed inset-0 z-30 bg-black/65 backdrop-blur-xs transition-opacity lg:hidden",
          open
            ? "pointer-events-auto opacity-100"
            : "pointer-events-none opacity-0",
        )}
      />

      {/* Desktop Far-Left Icon Rail */}
      <aside
        aria-label={t("primaryNav")}
        className="hidden w-16 shrink-0 flex-col items-center gap-3 border-r border-sidebar-border bg-[var(--sidebar-rail)] py-3.5 lg:flex"
      >
        <Link
          href="/dashboard"
          aria-label={t("title")}
          className="transition-transform hover:scale-105"
        >
          <BrandMark />
        </Link>

        <Link
          href="/inbox"
          aria-label={t("unreadConversations", { count: totalUnread })}
          className="telemetry-capsule flex h-20 w-11 flex-col items-center justify-between rounded-xl px-1 py-2 text-center"
        >
          <div
            className="telemetry-fill"
            style={{ height: `${capsuleFillPct}%` }}
          />
          <span className="relative z-10 font-mono text-xs font-semibold tabular-nums text-foreground">
            {totalUnread > 99 ? "99+" : totalUnread}
          </span>
          <span className="relative z-10 font-mono text-xs font-medium text-muted-foreground">
            {totalUnread > 0 ? "INB" : "OK"}
          </span>
        </Link>

        <div className="h-px w-6 bg-sidebar-border" />

        <div className="flex w-full flex-1 flex-col items-center gap-1.5 overflow-y-auto px-2">
          {railItems.map((item) => {
            const isActive = activeRoute(item.href);
            const showDot = item.href === "/inbox" && totalUnread > 0 && !isActive;
            return (
              <Link
                key={item.href}
                href={item.href}
                title={t(item.labelKey as string)}
                aria-label={t(item.labelKey as string)}
                className={cn(
                  "relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl transition-colors",
                  isActive
                    ? "text-primary"
                    : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                )}
              >
                {isActive && (
                  <motion.span
                    layoutId={reduceMotion ? undefined : "rail-active-pill"}
                    transition={{ type: "spring", stiffness: 450, damping: 32 }}
                    className="absolute inset-0 rounded-xl bg-primary-soft"
                  />
                )}
                <item.icon className="relative z-10 h-4 w-4" />
                {showDot && (
                  <span className="absolute top-2 right-2 z-10 h-2 w-2 rounded-full bg-primary" />
                )}
              </Link>
            );
          })}
        </div>

        <div className="flex w-full flex-col items-center gap-1.5 border-t border-sidebar-border px-2 pt-2">
          <Link
            href="/settings"
            title={t("settings")}
            aria-label={t("settings")}
            className={cn(
              "relative flex h-10 w-10 items-center justify-center rounded-xl transition-colors",
              pathname.startsWith("/settings")
                ? "text-primary"
                : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
            )}
          >
            {pathname.startsWith("/settings") && (
              <motion.span
                layoutId={reduceMotion ? undefined : "rail-active-pill"}
                transition={{ type: "spring", stiffness: 450, damping: 32 }}
                className="absolute inset-0 rounded-xl bg-primary-soft"
              />
            )}
            <Settings className="relative z-10 h-4 w-4" />
          </Link>
        </div>
      </aside>

      {/* Collapsible Sub-Sidebar (desktop) / Slide-over Drawer (mobile) */}
      <aside
        className={cn(
          "fixed inset-y-0 left-0 z-40 flex h-full w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[transform,width] duration-200 ease-out will-change-transform",
          open ? "translate-x-0" : "-translate-x-full",
          "lg:static lg:z-0 lg:translate-x-0 lg:overflow-hidden",
          collapsed ? "lg:w-0 lg:border-r-0" : "lg:w-60",
        )}
        aria-label={t("primaryNav")}
      >
        <div className="flex h-16 shrink-0 items-center justify-between gap-2 border-b border-sidebar-border px-4">
          <Link href="/dashboard" className="flex min-w-0 items-center gap-2.5">
            <BrandMark className="h-8 w-8 lg:hidden" />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold tracking-tight text-foreground">
                {t("title")}
              </div>
              <div className="truncate text-xs text-muted-foreground">
                {t("workspaceSubtitle")}
              </div>
            </div>
          </Link>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              title={t("collapseSidebar")}
              aria-label={t("collapseSidebar")}
              className="hidden h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:flex"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label={t("closeMenu")}
            className="flex h-9 w-9 items-center justify-center rounded-full text-muted-foreground hover:bg-sidebar-accent hover:text-foreground lg:hidden"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
          {navGroups.map((group) => (
            <div key={group.labelKey}>
              <div className="mb-1.5 px-3 text-xs font-medium uppercase tracking-wider text-muted-foreground/80">
                {t(group.labelKey as string)}
              </div>
              <ul className="flex flex-col gap-1">
                {group.items.map((item) => {
                  const isActive = activeRoute(item.href);
                  const showUnreadDot =
                    item.href === "/inbox" && totalUnread > 0 && !isActive;
                  const showNotificationBadge =
                    item.href === "/notifications" && unreadNotifications > 0;

                  return (
                    <li key={item.href}>
                      <Link
                        href={item.href}
                        className={cn(
                          "relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                          isActive
                            ? "bg-card-2 text-foreground font-semibold"
                            : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                        )}
                      >
                        <item.icon
                          className={cn(
                            "h-4 w-4 shrink-0",
                            isActive ? "text-primary" : "",
                          )}
                        />
                        <span className="flex-1 truncate">
                          {t(item.labelKey as string)}
                        </span>
                        {item.beta && (
                          <span
                            aria-label={t("beta")}
                            className="rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-xs font-medium text-amber-400"
                          >
                            {t("beta")}
                          </span>
                        )}
                        {showUnreadDot && (
                          <span
                            aria-label={t("unreadConversations", {
                              count: totalUnread,
                            })}
                            className="rounded-full bg-primary-soft px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-primary"
                          >
                            {totalUnread}
                          </span>
                        )}
                        {showNotificationBadge && (
                          <span
                            aria-label={t("unreadNotifications", {
                              count: unreadNotifications,
                            })}
                            className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-xs font-semibold tabular-nums text-primary-foreground"
                          >
                            {unreadNotifications > 9 ? "9+" : unreadNotifications}
                          </span>
                        )}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}

          <div className="border-t border-sidebar-border pt-3">
            <ul className="flex flex-col gap-1">
              {bottomNavItems.map((item) => {
                const isActive = pathname.startsWith(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      className={cn(
                        "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                        isActive
                          ? "bg-card-2 text-foreground font-semibold"
                          : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                      )}
                    >
                      <item.icon
                        className={cn("h-4 w-4", isActive ? "text-primary" : "")}
                      />
                      {t(item.labelKey as string)}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        </nav>

        <div className="shrink-0 border-t border-sidebar-border p-3">
          {showAccountStrip && account?.name ? (
            <div className="mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground">
              <UsersRound className="size-3.5 shrink-0" />
              <span className="truncate" title={account.name}>
                {account.name}
              </span>
              {accountRole ? (
                (() => {
                  const meta = ROLE_CHIP[accountRole];
                  const Icon = meta.icon;
                  return (
                    <span
                      className={`ml-auto inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium ${meta.className}`}
                    >
                      <Icon className="size-3" />
                      {t(meta.labelKey as string)}
                    </span>
                  );
                })()
              ) : null}
            </div>
          ) : null}
          <DropdownMenu>
            <DropdownMenuTrigger className="flex w-full items-center gap-3 rounded-2xl border border-border bg-card-2 px-3 py-2 text-left transition-colors hover:border-foreground/20 focus:outline-none data-popup-open:border-foreground/20">
              <Avatar className="size-8 shrink-0">
                {profile?.avatar_url ? (
                  <AvatarImage
                    src={profile.avatar_url}
                    alt={profile.full_name ?? t("defaultAvatar")}
                  />
                ) : null}
                <AvatarFallback className="bg-primary-soft text-xs font-semibold text-primary">
                  {profile?.full_name?.charAt(0)?.toUpperCase() ??
                    profile?.email?.charAt(0)?.toUpperCase() ??
                    "U"}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[13px] font-semibold text-foreground">
                  {profile?.full_name ?? t("defaultUser")}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {profile?.email ?? ""}
                </p>
              </div>
            </DropdownMenuTrigger>
            <DropdownMenuContent
              align="end"
              side="top"
              sideOffset={6}
              className="min-w-56 bg-popover text-popover-foreground ring-border"
            >
              <DropdownMenuItem
                render={
                  <Link
                    href="/settings?tab=profile"
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <User className="size-4" />
                {t("menuProfile")}
              </DropdownMenuItem>
              <DropdownMenuItem
                render={
                  <Link
                    href={canEditSettings ? "/settings?tab=whatsapp" : "/settings"}
                    onClick={onClose}
                    className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                  />
                }
              >
                <Settings className="size-4" />
                {t("menuSettings")}
              </DropdownMenuItem>
              <DropdownMenuSeparator className="bg-border" />
              <DropdownMenuItem
                onClick={signOut}
                className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
              >
                <LogOut className="size-4" />
                {t("menuSignOut")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </aside>
    </>
  );
}
