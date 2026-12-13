import "server-only";

import { createClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import type {
  ApplicantReputation,
  Inquiry,
  Message,
  Profile,
  Property,
  Room,
  Stay,
  StayReview,
} from "@/lib/types/database";

export interface InquiryListItem extends Inquiry {
  properties: Pick<Property, "id" | "slug" | "name_ko" | "name_en" | "address_ko" | "address_en"> | null;
  rooms: Pick<Room, "id" | "name"> | null;
}

export interface InquiryThread extends InquiryListItem {
  messages: Message[];
  /** The other party's profile. Contact fields are only filled once accepted. */
  counterparty: Pick<Profile, "id" | "full_name" | "phone" | "kakao_id" | "whatsapp"> | null;
  viewerId: string;
  viewerIsOwner: boolean;
  /**
   * The applicant's aggregate stay record. Non-null only when the viewer is
   * the host AND the tenant consented on this application — the RPC returns
   * nothing otherwise, so this can't leak by forgetting a UI check.
   */
  applicantReputation: ApplicantReputation | null;
  /** The tenancy opened from this inquiry, once the host confirms move-in. */
  stay: Stay | null;
  /** The viewer's own review of that stay, if they've written it. */
  myReview: StayReview | null;
}

const LIST_SELECT = `
  *,
  properties (id, slug, name_ko, name_en, address_ko, address_en),
  rooms (id, name)
` as const;

/**
 * Inquiries where the signed-in user is the tenant (`as: "tenant"`)
 * or the host (`as: "owner"`). RLS already scopes rows to the two parties;
 * the explicit filter picks which side of the conversation we want.
 */
export async function getMyInquiries(
  as: "tenant" | "owner",
): Promise<InquiryListItem[]> {
  if (!isSupabaseConfigured()) return [];

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return [];

  const { data, error } = await supabase
    .from("inquiries")
    .select(LIST_SELECT)
    .eq(as === "tenant" ? "tenant_id" : "owner_id", user.id)
    .order("created_at", { ascending: false });

  if (error) throw new Error(`Failed to load inquiries: ${error.message}`);
  return (data ?? []) as unknown as InquiryListItem[];
}

/** Where a host's inquiry stands, for the dashboard's three tabs. */
export type InquiryStage = "waiting" | "talking" | "done";

export interface OwnerInquiryItem extends InquiryListItem {
  stage: InquiryStage;
  /** Latest message (or the inquiry itself) — what the lists sort by. */
  lastActivityAt: string;
  movedIn: boolean;
}

/**
 * The host's inquiries, each placed in a stage:
 *  - waiting: still pending and nobody on the host side has replied
 *  - talking: replied to or accepted, and no move-in yet
 *  - done:    declined, closed, or a move-in was confirmed
 */
export async function getOwnerInquiryBoard(): Promise<OwnerInquiryItem[]> {
  const inquiries = await getMyInquiries("owner");
  if (inquiries.length === 0) return [];

  const supabase = await createClient();
  const ids = inquiries.map((i) => i.id);
  const replied = new Set<string>();
  const lastAt = new Map<string, string>();
  const movedIn = new Set<string>();
  const tenantOf = new Map(inquiries.map((q) => [q.id, q.tenant_id]));

  // Chunked so the id list stays well inside URL limits.
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    const [{ data: messages, error: msgError }, { data: stays, error: stayError }] =
      await Promise.all([
        supabase
          .from("messages")
          .select("inquiry_id, sender_id, created_at")
          .in("inquiry_id", chunk),
        supabase.from("stays").select("inquiry_id").in("inquiry_id", chunk),
      ]);
    if (msgError) throw new Error(`Failed to load messages: ${msgError.message}`);
    if (stayError) throw new Error(`Failed to load stays: ${stayError.message}`);

    for (const m of messages ?? []) {
      // The host or the Campusflat team answering counts as a reply.
      if (m.sender_id !== tenantOf.get(m.inquiry_id)) replied.add(m.inquiry_id);
      const prev = lastAt.get(m.inquiry_id);
      if (!prev || m.created_at > prev) lastAt.set(m.inquiry_id, m.created_at);
    }
    for (const s of stays ?? []) if (s.inquiry_id) movedIn.add(s.inquiry_id);
  }

  return inquiries
    .map((q) => {
      const isMovedIn = movedIn.has(q.id);
      const stage: InquiryStage =
        isMovedIn || q.status === "declined" || q.status === "closed"
          ? "done"
          : q.status === "accepted" || replied.has(q.id)
            ? "talking"
            : "waiting";
      return {
        ...q,
        stage,
        movedIn: isMovedIn,
        lastActivityAt: lastAt.get(q.id) ?? q.created_at,
      };
    })
    .sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));
}

export async function getInquiryThread(
  inquiryId: string,
): Promise<InquiryThread | null> {
  if (!isSupabaseConfigured()) return null;

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;

  const { data: inquiry, error } = await supabase
    .from("inquiries")
    .select(LIST_SELECT)
    .eq("id", inquiryId)
    .maybeSingle();

  if (error) throw new Error(`Failed to load inquiry: ${error.message}`);
  if (!inquiry) return null;

  const typed = inquiry as unknown as InquiryListItem;
  const viewerIsOwner = typed.owner_id === user.id;

  const [{ data: messages }, { data: counterpartyRows }, { data: reputationRows }] =
    await Promise.all([
    supabase
      .from("messages")
      .select("*")
      .eq("inquiry_id", inquiryId)
      .order("created_at", { ascending: true }),
    // Not a plain `profiles` select: the table policy only exposes your own
    // row. This definer function returns the counterparty's name always, and
    // their contact details only once the inquiry is accepted.
    supabase.rpc("get_inquiry_counterparty", { p_inquiry_id: inquiryId }),
    // Returns zero rows unless the caller is the host and the tenant consented.
    supabase.rpc("get_applicant_reputation", { p_inquiry_id: inquiryId }),
  ]);

  // The tenancy this inquiry turned into, plus whatever review the viewer has
  // already written for it. RLS scopes both to the two parties.
  const { data: stay } = await supabase
    .from("stays")
    .select("*")
    .eq("inquiry_id", inquiryId)
    .maybeSingle();

  let myReview: StayReview | null = null;
  if (stay) {
    const { data } = await supabase
      .from("stay_reviews")
      .select("*")
      .eq("stay_id", stay.id)
      .eq("author_id", user.id)
      .maybeSingle();
    myReview = data ?? null;
  }

  return {
    ...typed,
    messages: (messages ?? []) as Message[],
    counterparty:
      (counterpartyRows as InquiryThread["counterparty"][] | null)?.[0] ?? null,
    viewerId: user.id,
    viewerIsOwner,
    applicantReputation:
      (reputationRows as ApplicantReputation[] | null)?.[0] ?? null,
    stay,
    myReview,
  };
}
