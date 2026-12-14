"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import {
  BarChart3,
  Bell,
  Bot,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Crown,
  GitBranch,
  LayoutDashboard,
  LogOut,
  MessageSquare,
  Radio,
  Settings,
  Settings2,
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
  const tAgents = useTranslations("Agents");
  const pathname = usePathname();
  const { profile, profileLoading, account, accountRole, canEditSettings, signOut } =
    useAuth();
  const totalUnread = useTotalUnread();
  const unreadNotifications = useUnreadNotifications();

  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [agentsOpen, setAgentsOpen] = useState(true);
  const suppressHoverRef = useRef(false);

  const desktopExpanded = !collapsed || hoverExpanded || userMenuOpen;

  const agentSubItems = [
    { href: "/agents/setup", label: tAgents("tabSetup"), icon: Settings2 },
    ...(canEditSettings
      ? [{ href: "/agents/usage", label: tAgents("tabUsage"), icon: BarChart3 }]
      : []),
  ];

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

  const handleToggleCollapse = () => {
    if (!onToggleCollapse) return;
    if (!collapsed) {
      suppressHoverRef.current = true;
      setHoverExpanded(false);
    } else {
      suppressHoverRef.current = false;
      setHoverExpanded(false);
    }
    onToggleCollapse();
  };

  const activeRoute = (href: string) => {
    if (href === "/agents") return pathname === "/agents";
    return pathname === href || (href !== "/dashboard" && pathname.startsWith(href));
  };

  const isOnAgentsSection = pathname.startsWith("/agents");
  const showAgentsSubmenu = agentsOpen || isOnAgentsSection;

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

      {/* Sticky Desktop Rail (expands by default & on hover when collapsed) + Mobile Drawer */}
      <div
        className={cn(
          "lg:relative lg:shrink-0 lg:transition-[width] lg:duration-200 lg:ease-out",
          collapsed ? "lg:w-16" : "lg:w-60",
        )}
      >
        <aside
          aria-label={t("primaryNav")}
          onMouseEnter={() => {
            if (collapsed && !suppressHoverRef.current) {
              setHoverExpanded(true);
            }
          }}
          onMouseLeave={() => {
            suppressHoverRef.current = false;
            setHoverExpanded(false);
          }}
          className={cn(
            "fixed inset-y-0 left-0 z-40 flex h-full w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar transition-[transform,width,box-shadow] duration-200 ease-out will-change-transform",
            open ? "translate-x-0" : "-translate-x-full",
            "lg:absolute lg:inset-y-0 lg:left-0 lg:z-30 lg:translate-x-0 lg:overflow-x-hidden",
            desktopExpanded ? "lg:w-60" : "lg:w-16",
            collapsed && desktopExpanded && "lg:shadow-xl",
          )}
        >
          <div
            className={cn(
              "flex h-16 shrink-0 items-center gap-2 border-b border-sidebar-border px-4",
              desktopExpanded ? "justify-between" : "justify-between lg:justify-center lg:px-2",
            )}
          >
            <Link
              href="/dashboard"
              aria-label={t("title")}
              className="flex min-w-0 items-center gap-2.5"
            >
              <BrandMark className="h-8 w-8 shrink-0" />
              <div className={cn("min-w-0", !desktopExpanded && "lg:hidden")}>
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
                onClick={handleToggleCollapse}
                title={collapsed ? t("expandSidebar") : t("collapseSidebar")}
                aria-label={collapsed ? t("expandSidebar") : t("collapseSidebar")}
                className={cn(
                  "hidden h-8 w-8 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground lg:flex",
                  !desktopExpanded && "lg:hidden",
                )}
              >
                {collapsed ? (
                  <ChevronRight className="h-4 w-4" />
                ) : (
                  <ChevronLeft className="h-4 w-4" />
                )}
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

          <nav
            className={cn(
              "flex-1 space-y-5 overflow-y-auto overflow-x-hidden px-3 py-4",
              !desktopExpanded && "lg:space-y-2 lg:px-2",
            )}
          >
            {navGroups.map((group, groupIdx) => (
              <div key={group.labelKey}>
                {groupIdx > 0 && (
                  <div
                    className={cn(
                      "hidden",
                      !desktopExpanded && "lg:mx-auto lg:my-2 lg:block lg:h-px lg:w-6 lg:bg-sidebar-border",
                    )}
                  />
                )}
                <div
                  className={cn(
                    "mb-1.5 px-3 text-xs font-medium uppercase tracking-wider text-muted-foreground/80",
                    !desktopExpanded && "lg:hidden",
                  )}
                >
                  {t(group.labelKey as string)}
                </div>
                <ul className="flex flex-col gap-1">
                  {group.items.map((item) => {
                    const isAgents = item.href === "/agents";
                    const isActive = activeRoute(item.href);
                    const railActive = isAgents ? isOnAgentsSection : isActive;
                    const showUnreadDot =
                      item.href === "/inbox" && totalUnread > 0 && !isActive;
                    const showNotificationBadge =
                      item.href === "/notifications" && unreadNotifications > 0;

                    return (
                      <li key={item.href}>
                        <div className="flex items-center gap-1">
                          <Link
                            href={item.href}
                            title={!desktopExpanded ? t(item.labelKey as string) : undefined}
                            aria-label={t(item.labelKey as string)}
                            className={cn(
                              "relative flex min-w-0 flex-1 items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                              !desktopExpanded &&
                                "lg:mx-auto lg:h-10 lg:w-10 lg:flex-none lg:justify-center lg:px-0 lg:py-0",
                              isActive
                                ? "bg-card-2 font-semibold text-foreground"
                                : railActive && !desktopExpanded
                                  ? "bg-primary-soft text-primary"
                                  : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                            )}
                          >
                            <item.icon
                              className={cn(
                                "h-4 w-4 shrink-0",
                                (isActive || (isAgents && isOnAgentsSection)) && "text-primary",
                              )}
                            />
                            <span
                              className={cn(
                                "flex-1 truncate",
                                !desktopExpanded && "lg:hidden",
                              )}
                            >
                              {t(item.labelKey as string)}
                            </span>
                            {item.beta && (
                              <span
                                aria-label={t("beta")}
                                className={cn(
                                  "rounded-full border border-amber-500/35 bg-amber-500/12 px-2 py-0.5 text-xs font-medium text-amber-400",
                                  !desktopExpanded && "lg:hidden",
                                )}
                              >
                                {t("beta")}
                              </span>
                            )}
                            {showUnreadDot && (
                              <>
                                <span
                                  aria-label={t("unreadConversations", {
                                    count: totalUnread,
                                  })}
                                  className={cn(
                                    "rounded-full bg-primary-soft px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-primary",
                                    !desktopExpanded && "lg:hidden",
                                  )}
                                >
                                  {totalUnread}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "hidden",
                                    !desktopExpanded &&
                                      "lg:absolute lg:top-2 lg:right-2 lg:block lg:h-2 lg:w-2 lg:rounded-full lg:bg-primary",
                                  )}
                                />
                              </>
                            )}
                            {showNotificationBadge && (
                              <>
                                <span
                                  aria-label={t("unreadNotifications", {
                                    count: unreadNotifications,
                                  })}
                                  className={cn(
                                    "flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-xs font-semibold tabular-nums text-primary-foreground",
                                    !desktopExpanded && "lg:hidden",
                                  )}
                                >
                                  {unreadNotifications > 9 ? "9+" : unreadNotifications}
                                </span>
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "hidden",
                                    !desktopExpanded &&
                                      "lg:absolute lg:top-2 lg:right-2 lg:block lg:h-2 lg:w-2 lg:rounded-full lg:bg-primary",
                                  )}
                                />
                              </>
                            )}
                          </Link>

                          {isAgents && (
                            <button
                              type="button"
                              onClick={() => setAgentsOpen((prev) => !prev)}
                              aria-label={tAgents("title")}
                              aria-expanded={showAgentsSubmenu}
                              className={cn(
                                "flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-sidebar-accent hover:text-foreground",
                                !desktopExpanded && "lg:hidden",
                              )}
                            >
                              <ChevronDown
                                className={cn(
                                  "h-3.5 w-3.5 transition-transform duration-150",
                                  !showAgentsSubmenu && "-rotate-90",
                                )}
                              />
                            </button>
                          )}
                        </div>

                        {isAgents && showAgentsSubmenu && (
                          <ul
                            className={cn(
                              "mt-1 ml-5 space-y-0.5 border-l border-sidebar-border pl-2.5",
                              !desktopExpanded && "lg:hidden",
                            )}
                          >
                            {agentSubItems.map((sub) => {
                              const subActive = pathname === sub.href;
                              return (
                                <li key={sub.href}>
                                  <Link
                                    href={sub.href}
                                    className={cn(
                                      "flex items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium transition-colors",
                                      subActive
                                        ? "bg-card-2 font-semibold text-foreground"
                                        : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                                    )}
                                  >
                                    <sub.icon
                                      className={cn(
                                        "h-3.5 w-3.5 shrink-0",
                                        subActive && "text-primary",
                                      )}
                                    />
                                    <span className="truncate">{sub.label}</span>
                                  </Link>
                                </li>
                              );
                            })}
                          </ul>
                        )}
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
                        title={!desktopExpanded ? t(item.labelKey as string) : undefined}
                        aria-label={t(item.labelKey as string)}
                        className={cn(
                          "flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors lg:py-2",
                          !desktopExpanded &&
                            "lg:mx-auto lg:h-10 lg:w-10 lg:justify-center lg:px-0 lg:py-0",
                          isActive
                            ? "bg-card-2 font-semibold text-foreground"
                            : "text-muted-foreground hover:bg-sidebar-accent hover:text-foreground",
                        )}
                      >
                        <item.icon
                          className={cn("h-4 w-4 shrink-0", isActive ? "text-primary" : "")}
                        />
                        <span className={cn("truncate", !desktopExpanded && "lg:hidden")}>
                          {t(item.labelKey as string)}
                        </span>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          </nav>

          <div
            className={cn(
              "shrink-0 border-t border-sidebar-border p-3",
              !desktopExpanded && "lg:px-2 lg:py-2.5",
            )}
          >
            {showAccountStrip && account?.name ? (
              <div
                className={cn(
                  "mb-2 flex items-center gap-2 px-3 text-xs text-muted-foreground",
                  !desktopExpanded && "lg:hidden",
                )}
              >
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
            <DropdownMenu open={userMenuOpen} onOpenChange={setUserMenuOpen}>
              <DropdownMenuTrigger
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border border-border bg-card-2 px-3 py-2 text-left transition-colors hover:border-foreground/20 focus:outline-none data-popup-open:border-foreground/20",
                  !desktopExpanded &&
                    "lg:mx-auto lg:h-10 lg:w-10 lg:justify-center lg:rounded-xl lg:border-transparent lg:bg-transparent lg:px-0 lg:py-0 lg:hover:bg-sidebar-accent",
                )}
              >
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
                <div className={cn("min-w-0 flex-1", !desktopExpanded && "lg:hidden")}>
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
      </div>
    </>
  );
}
