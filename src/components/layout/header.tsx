"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  LogOut,
  Menu,
  PanelLeftOpen,
  Search,
  Settings as SettingsIcon,
  User,
} from "lucide-react";

import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { THEMES } from "@/lib/themes";
import { ModeToggle } from "@/components/layout/mode-toggle";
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

const pageTitles: Record<string, string> = {
  "/dashboard": "dashboard",
  "/inbox": "inbox",
  "/notifications": "notifications",
  "/contacts": "contacts",
  "/pipelines": "pipelines",
  "/broadcasts": "broadcasts",
  "/automations": "automations",
  "/flows": "flows",
  "/agents": "aiAgents",
  "/settings": "settings",
};

function getPageTitleKey(pathname: string): string {
  if (pageTitles[pathname]) return pageTitles[pathname];
  const match = Object.entries(pageTitles).find(([path]) =>
    pathname.startsWith(path),
  );
  return match ? match[1] : "dashboard";
}

interface HeaderProps {
  onOpenSidebar?: () => void;
  sidebarCollapsed?: boolean;
  onExpandSidebar?: () => void;
  onOpenCommandPalette?: () => void;
}

export function Header({
  onOpenSidebar,
  sidebarCollapsed = false,
  onExpandSidebar,
  onOpenCommandPalette,
}: HeaderProps) {
  const t = useTranslations("Header");
  const tAgents = useTranslations("Agents");
  const tSidebar = useTranslations("Sidebar");
  const tCmd = useTranslations("CommandPalette");
  const tAppearance = useTranslations("Settings.appearance");
  const pathname = usePathname();
  const { profile, canEditSettings, signOut } = useAuth();
  const { theme, setTheme } = useTheme();
  const titleKey = getPageTitleKey(pathname);
  const agentSubLabel =
    pathname === "/agents/setup"
      ? tAgents("tabSetup")
      : pathname === "/agents/usage"
        ? tAgents("tabUsage")
        : null;

  const initial =
    profile?.full_name?.charAt(0)?.toUpperCase() ??
    profile?.email?.charAt(0)?.toUpperCase() ??
    "U";

  return (
    <header className="sticky top-0 z-20 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-background/85 px-4 backdrop-blur-md lg:px-6">
      <div className="flex min-w-0 items-center gap-2.5">
        <button
          type="button"
          onClick={onOpenSidebar}
          aria-label={t("openMenu")}
          className="flex h-10 w-10 items-center justify-center rounded-full border border-border bg-card-2 text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground lg:hidden"
        >
          <Menu className="h-5 w-5" />
        </button>

        {sidebarCollapsed && onExpandSidebar && (
          <button
            type="button"
            onClick={onExpandSidebar}
            title={tSidebar("expandSidebar")}
            aria-label={tSidebar("expandSidebar")}
            className="hidden h-9 w-9 items-center justify-center rounded-full border border-border bg-card-2 text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground lg:flex"
          >
            <PanelLeftOpen className="h-4 w-4" />
          </button>
        )}

        <h1 className="truncate text-lg font-semibold tracking-tight text-foreground sm:text-xl">
          <span>{t(titleKey as string)}</span>
          {agentSubLabel && (
            <>
              <span className="mx-1.5 text-muted-foreground/60">/</span>
              <span className="font-medium text-muted-foreground">{agentSubLabel}</span>
            </>
          )}
        </h1>
      </div>

      <div className="flex items-center gap-2">
        {onOpenCommandPalette && (
          <button
            type="button"
            onClick={onOpenCommandPalette}
            className="flex h-9 items-center gap-2 rounded-full border border-border bg-card-2 px-3 text-[13px] font-medium text-muted-foreground transition-colors hover:border-foreground/20 hover:text-foreground"
          >
            <Search className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">{tCmd("searchButton")}</span>
            <kbd className="rounded-md border border-border bg-background px-1.5 py-0.5 font-mono text-xs text-muted-foreground">
              ⌘K
            </kbd>
          </button>
        )}

        <div className="hidden h-9 items-center gap-1.5 rounded-full border border-border bg-card-2 px-2.5 sm:flex">
          {THEMES.map((item) => {
            const active = item.id === theme;
            const name = tAppearance(`themes.${item.id}.name`);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTheme(item.id)}
                title={name}
                aria-label={tAppearance("useTheme", { name })}
                aria-pressed={active}
                className="h-3.5 w-3.5 rounded-full transition-transform hover:scale-125"
                style={{
                  background: item.swatch,
                  outline: active ? "2px solid var(--foreground)" : "none",
                  outlineOffset: "2px",
                }}
              />
            );
          })}
        </div>

        <ModeToggle />

        <DropdownMenu>
          <DropdownMenuTrigger
            className="flex items-center gap-2 rounded-full px-1.5 py-1 transition-colors hover:bg-card-2 focus:bg-card-2 focus:outline-none data-popup-open:bg-card-2 sm:gap-2.5 sm:pr-3"
            aria-label={t("openAccountMenu")}
          >
            <Avatar className="size-8">
              {profile?.avatar_url ? (
                <AvatarImage
                  src={profile.avatar_url}
                  alt={profile.full_name ?? t("defaultAvatar")}
                />
              ) : null}
              <AvatarFallback className="bg-primary-soft text-xs font-semibold text-primary">
                {initial}
              </AvatarFallback>
            </Avatar>
            <span className="hidden text-[13px] font-medium text-foreground sm:inline">
              {profile?.full_name ?? t("defaultUser")}
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            sideOffset={6}
            className="min-w-56 bg-popover text-popover-foreground ring-border"
          >
            <div className="px-2 py-1.5">
              <p className="truncate text-sm font-medium text-foreground">
                {profile?.full_name ?? t("defaultUser")}
              </p>
              <p className="truncate text-xs text-muted-foreground">
                {profile?.email ?? ""}
              </p>
            </div>
            <DropdownMenuSeparator className="bg-border" />
            <DropdownMenuItem
              render={
                <Link
                  href="/settings?tab=profile"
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
                  className="text-popover-foreground focus:bg-accent focus:text-accent-foreground"
                />
              }
            >
              <SettingsIcon className="size-4" />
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
    </header>
  );
}
