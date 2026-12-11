"use client";

import { Moon, Sun } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { useTheme } from "@/hooks/use-theme";
import { cn } from "@/lib/utils";

/**
 * Light/dark mode toggle — a single icon button that flips the app
 * between the two modes with a View Transitions circular ripple.
 */
export function ModeToggle({ className }: { className?: string }) {
  const t = useTranslations("ModeToggle");
  const tAppearance = useTranslations("Settings.appearance");
  const { mode, toggleMode } = useTheme();
  const reduceMotion = useReducedMotion();
  const goingTo = mode === "dark" ? "light" : "dark";
  const switchLabel = t("switchMode", { mode: tAppearance(`modes.${goingTo}`) });

  return (
    <button
      type="button"
      onClick={(e) => toggleMode(e)}
      aria-label={switchLabel}
      title={switchLabel}
      className={cn(
        "flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card-2 text-muted-foreground transition-colors hover:border-foreground/20 hover:bg-muted hover:text-foreground",
        className,
      )}
    >
      <motion.span
        key={mode}
        initial={reduceMotion ? false : { scale: 0.7, rotate: -90, opacity: 0.5 }}
        animate={{ scale: 1, rotate: 0, opacity: 1 }}
        transition={{ type: "spring", stiffness: 420, damping: 28 }}
        className="inline-flex items-center justify-center"
      >
        {mode === "dark" ? (
          <Moon className="h-4 w-4" />
        ) : (
          <Sun className="h-4 w-4" />
        )}
      </motion.span>
    </button>
  );
}
