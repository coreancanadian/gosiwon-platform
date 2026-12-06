import { NextResponse, type NextRequest } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";
import { landingPathFor } from "@/lib/auth-landing";

/**
 * Landing for the "Confirm signup" email. The Supabase template links here
 * with a token hash:
 *
 *   {{ .SiteURL }}/api/auth/confirm?token_hash={{ .TokenHash }}&type=email
 *
 * Unlike the code exchange in ../callback, verifying a token hash needs
 * nothing stored in the browser that signed up, so the link signs the person
 * in wherever they open it — a host can sign up on a PC and confirm on their
 * phone and still land, signed in, on the listing form.
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type") as EmailOtpType | null;

  if (!tokenHash || !type) {
    return NextResponse.redirect(`${origin}/login?error=missing_code`);
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type });

  if (error) {
    // Expired or already used. If it was used, they are confirmed already
    // and only need to sign in; the login page says both.
    return NextResponse.redirect(`${origin}/login?error=exchange_failed`);
  }

  if (type === "recovery") {
    return NextResponse.redirect(`${origin}/reset-password`);
  }

  const dest = new URL(await landingPathFor(supabase, { withLocale: true }), origin);
  dest.searchParams.set("verified", "1");
  return NextResponse.redirect(dest);
}
