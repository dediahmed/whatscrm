"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  BarChart3,
  Bell,
  Bot,
  GitBranch,
  LayoutDashboard,
  MessageSquare,
  Radio,
  Search,
  Settings,
  Settings2,
  SunMoon,
  Users,
  Workflow,
  Zap,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { useAuth } from "@/hooks/use-auth";
import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";

interface PaletteItem {
  id: string;
  label: string;
  group: "navigation" | "actions";
  icon: typeof LayoutDashboard;
  run: () => void;
}

export function CommandPalette({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const { canEditSettings } = useAuth();
  const { toggleMode } = useTheme();
  const reduceMotion = useReducedMotion();
  const tSidebar = useTranslations("Sidebar");
  const tAgents = useTranslations("Agents");
  const t = useTranslations("CommandPalette");
  const [query, setQuery] = useState("");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  const items = useMemo<PaletteItem[]>(() => {
    const go = (href: string) => () => {
      onOpenChange(false);
      router.push(href);
    };
    return [
      { id: "dashboard", label: tSidebar("dashboard"), group: "navigation", icon: LayoutDashboard, run: go("/dashboard") },
      { id: "inbox", label: tSidebar("inbox"), group: "navigation", icon: MessageSquare, run: go("/inbox") },
      { id: "notifications", label: tSidebar("notifications"), group: "navigation", icon: Bell, run: go("/notifications") },
      { id: "contacts", label: tSidebar("contacts"), group: "navigation", icon: Users, run: go("/contacts") },
      { id: "pipelines", label: tSidebar("pipelines"), group: "navigation", icon: GitBranch, run: go("/pipelines") },
      { id: "broadcasts", label: tSidebar("broadcasts"), group: "navigation", icon: Radio, run: go("/broadcasts") },
      { id: "automations", label: tSidebar("automations"), group: "navigation", icon: Zap, run: go("/automations") },
      { id: "flows", label: tSidebar("flows"), group: "navigation", icon: Workflow, run: go("/flows") },
      { id: "agents", label: tSidebar("aiAgents"), group: "navigation", icon: Bot, run: go("/agents") },
      { id: "agents-setup", label: `${tSidebar("aiAgents")} — ${tAgents("tabSetup")}`, group: "navigation", icon: Settings2, run: go("/agents/setup") },
      ...(canEditSettings
        ? [{ id: "agents-usage", label: `${tSidebar("aiAgents")} — ${tAgents("tabUsage")}`, group: "navigation" as const, icon: BarChart3, run: go("/agents/usage") }]
        : []),
      { id: "settings", label: tSidebar("settings"), group: "navigation", icon: Settings, run: go("/settings") },
      {
        id: "toggle-mode",
        label: t("toggleTheme"),
        group: "actions",
        icon: SunMoon,
        run: () => {
          onOpenChange(false);
          toggleMode();
        },
      },
    ];
  }, [canEditSettings, onOpenChange, router, t, tAgents, tSidebar, toggleMode]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => item.label.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => {
    if (!open) return;
    const id = requestAnimationFrame(() => {
      setQuery("");
      setSelectedIndex(0);
      inputRef.current?.focus();
    });
    return () => cancelAnimationFrame(id);
  }, [open]);

  const activeIdx = filtered.length ? Math.min(selectedIndex, filtered.length - 1) : 0;

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 px-4 pt-[14vh] backdrop-blur-xs"
          onClick={() => onOpenChange(false)}
          role="dialog"
          aria-modal="true"
          aria-label={t("searchButton")}
        >
          <motion.div
            initial={reduceMotion ? false : { opacity: 0, y: -10, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? undefined : { opacity: 0, y: -6, scale: 0.98 }}
            transition={{ type: "spring", stiffness: 420, damping: 32 }}
            onClick={(e) => e.stopPropagation()}
            className="rim-frame w-full max-w-lg overflow-hidden rounded-[18px] border border-border bg-popover shadow-2xl"
          >
            <div className="flex items-center gap-3 border-b border-border px-4 py-3">
              <Search className="size-4 shrink-0 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setSelectedIndex(0);
                }}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    onOpenChange(false);
                  } else if (e.key === "ArrowDown" && filtered.length) {
                    e.preventDefault();
                    setSelectedIndex((prev) => (prev + 1) % filtered.length);
                  } else if (e.key === "ArrowUp" && filtered.length) {
                    e.preventDefault();
                    setSelectedIndex((prev) => (prev - 1 + filtered.length) % filtered.length);
                  } else if (e.key === "Enter" && filtered[activeIdx]) {
                    e.preventDefault();
                    filtered[activeIdx].run();
                  }
                }}
                placeholder={t("placeholder")}
                className="w-full bg-transparent text-sm text-foreground placeholder:text-muted-foreground focus:outline-none"
              />
              <button
                type="button"
                onClick={() => onOpenChange(false)}
                className="rounded-md border border-border bg-card-2 px-2 py-0.5 font-mono text-xs text-muted-foreground"
              >
                {t("closeHint")}
              </button>
            </div>
            <div className="max-h-72 space-y-1 overflow-y-auto p-2">
              {filtered.length === 0 ? (
                <div className="p-6 text-center text-xs text-muted-foreground">
                  {t("empty")}
                </div>
              ) : (
                filtered.map((item, idx) => {
                  const isActive = idx === activeIdx;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onMouseEnter={() => setSelectedIndex(idx)}
                      onClick={item.run}
                      className={cn(
                        "flex w-full items-center justify-between gap-3 rounded-xl px-3.5 py-2.5 text-left transition-colors",
                        isActive ? "bg-card-2 text-foreground" : "text-muted-foreground hover:bg-card-2/60",
                      )}
                    >
                      <span className="flex items-center gap-2.5 text-sm font-medium">
                        <item.icon className="size-4 text-primary" />
                        {item.label}
                      </span>
                      <span className="text-xs text-muted-foreground">
                        {item.group === "actions" ? t("groupActions") : t("groupNavigation")}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
