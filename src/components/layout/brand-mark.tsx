import { cn } from "@/lib/utils";

export function BrandMark({ className }: { className?: string }) {
  return (
    <div
      className={cn(
        "relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border border-white/15 bg-[#0b0d12] text-white shadow-sm",
        className,
      )}
    >
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-45"
        style={{
          background:
            "radial-gradient(circle at 30% 25%, var(--accent-2), transparent 60%), radial-gradient(circle at 80% 80%, var(--primary), transparent 65%)",
        }}
      />
      <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        className="relative z-10"
        aria-hidden
      >
        <path
          d="M12 3L4.5 20h3.6l1.55-3.8h4.7L15.9 20h3.6L12 3zm-1.15 10.2L12 9.4l1.15 3.8h-2.3z"
          fill="currentColor"
        />
        <circle cx="18.6" cy="5.4" r="2.2" fill="var(--accent-2)" />
      </svg>
    </div>
  );
}
