import type { Metadata } from "next";
import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { pickMessages } from "@/lib/i18n/pick-messages";

const AUTH_NAMESPACES = [
  "LoginPage",
  "SignupPage",
  "ForgotPasswordPage",
  "ResetPasswordPage",
  "MfaPage",
] as const;

// Shared metadata for auth pages (login / signup / forgot-password).
// None of these should be indexed — they'd compete with the marketing
// landing in SERPs and offer nothing to a searcher who hasn't already
// signed up. Each page still gets its own <title> via its own
// metadata.title override below the route group layout.
export const metadata: Metadata = {
  robots: {
    index: false,
    follow: false,
    nocache: true,
    googleBot: {
      index: false,
      follow: false,
      noimageindex: true,
    },
  },
};

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  const scopedMessages = pickMessages(
    messages as Record<string, unknown>,
    AUTH_NAMESPACES
  );

  return (
    <NextIntlClientProvider locale={locale} messages={scopedMessages}>
      <div data-mode="dark" className="auth-beam-stage text-foreground">
        <div className="relative z-10">{children}</div>
      </div>
    </NextIntlClientProvider>
  );
}
