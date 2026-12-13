"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";

import { AuthProvider, useAuth, type InitialAuthState } from "@/hooks/use-auth";
import { Sidebar } from "@/components/layout/sidebar";
import { Header } from "@/components/layout/header";
import { AccountAccessAlert } from "@/components/layout/account-access-alert";
import { PresenceHeartbeat } from "@/components/presence/presence-heartbeat";
import { BrowserNotificationsListener } from "@/components/notifications/browser-notifications-listener";
import { PageEntrance } from "@/components/motion/primitives";

const CommandPalette = dynamic(
  () => import("@/components/layout/command-palette").then((m) => m.CommandPalette),
  { ssr: false },
);

const SIDEBAR_COLLAPSED_KEY = "agentcrm.sidebar.collapsed";

function DashboardShellInner({ children }: { children: React.ReactNode }) {
  const { user, loading } = useAuth();
  const router = useRouter();
  const t = useTranslations("DashboardShell");

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [paletteMounted, setPaletteMounted] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = requestAnimationFrame(() => {
      try {
        if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === "1") {
          setSidebarCollapsed(true);
        }
      } catch {
        // Ignore storage errors in restricted contexts.
      }
    });
    return () => cancelAnimationFrame(id);
  }, []);

  const closeSidebar = useCallback(() => setSidebarOpen(false), []);

  const toggleSidebarCollapsed = useCallback(() => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(SIDEBAR_COLLAPSED_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors in restricted contexts.
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!loading && !user) {
      router.push("/login");
    }
  }, [user, loading, router]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setPaletteMounted(true);
        setPaletteOpen((prev) => !prev);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  if (loading) {
    return (
      <div className="pixel-bg flex h-screen items-center justify-center bg-background">
        <div className="flex flex-col items-center gap-3">
          <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          <p className="text-sm text-muted-foreground">{t("loading")}</p>
        </div>
      </div>
    );
  }

  if (!user) return null;

  return (
    <div className="flex h-screen overflow-hidden bg-background">
      <PresenceHeartbeat />
      <BrowserNotificationsListener />
      <Sidebar
        open={sidebarOpen}
        onClose={closeSidebar}
        collapsed={sidebarCollapsed}
        onToggleCollapse={toggleSidebarCollapsed}
      />
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <Header
          onOpenSidebar={() => setSidebarOpen(true)}
          sidebarCollapsed={sidebarCollapsed}
          onExpandSidebar={toggleSidebarCollapsed}
          onOpenCommandPalette={() => {
            setPaletteMounted(true);
            setPaletteOpen(true);
          }}
        />
        <div
          ref={stageRef}
          onMouseMove={(e) => {
            const el = stageRef.current;
            if (!el) return;
            const rect = el.getBoundingClientRect();
            el.style.setProperty("--gx", `${e.clientX - rect.left}px`);
            el.style.setProperty("--gy", `${e.clientY - rect.top}px`);
          }}
          className="pixel-bg relative flex min-h-0 flex-1 flex-col overflow-hidden"
        >
          <div aria-hidden className="pixel-cursor-glow" />
          <main className="relative z-10 flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto p-5 sm:p-6 lg:p-8">
            <AccountAccessAlert />
            <PageEntrance className="flex min-h-0 grow shrink-0 flex-col">
              {children}
            </PageEntrance>
          </main>
        </div>
      </div>
      {paletteMounted && (
        <CommandPalette open={paletteOpen} onOpenChange={setPaletteOpen} />
      )}
    </div>
  );
}

export function DashboardShell({
  children,
  initialAuth,
}: {
  children: React.ReactNode;
  initialAuth?: InitialAuthState | null;
}) {
  return (
    <AuthProvider initialAuth={initialAuth}>
      <DashboardShellInner>{children}</DashboardShellInner>
    </AuthProvider>
  );
}
