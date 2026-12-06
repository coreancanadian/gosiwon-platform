import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { landingPathFor } from "@/lib/auth-landing";

/**
 * Shared landing for Supabase email links that hand back a one-time `code`
 * (password recovery, and signup confirmations sent before the "Confirm
 * signup" template moved to /api/auth/confirm). We exchange the code for a
 * session cookie before sending the browser onward.
 *
 * Lives under /api so the i18n proxy's matcher skips it.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next");

  if (!code) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.exchangeCodeForSession(code);

  if (error) {
    // Supabase only hands out a code after the email link itself checked out,
    // so for a signup the address *is* confirmed — the exchange fails when
    // the link is opened in another browser than the one that signed up.
    // Say so and let them sign in, rather than calling the link broken.
    return NextResponse.redirect(
      next?.startsWith("/reset-password")
        ? `${origin}/login?error=exchange_failed`
        : `${origin}/login?confirmed=1`,
    );
  }

  const dest = new URL(next ?? (await landingPathFor(supabase, { withLocale: true })), origin);
  // The "email verified, start browsing" banner is signup-specific copy —
  // wrong message for someone who just clicked a password-reset link.
  if (!next?.startsWith("/reset-password")) {
    dest.searchParams.set("verified", "1");
  }
  return NextResponse.redirect(dest);
}
