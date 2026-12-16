"use client";

import { useRef, useState, useTransition } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { Check, CircleCheck, ImagePlus, Loader2, Phone, RotateCcw, Send, X } from "lucide-react";
import { respondToInquiry, sendMessage } from "@/lib/actions/inquiries";
import { trackMessageSent } from "@/lib/analytics";
import { MessageImages } from "@/components/MessageImages";
import { createClient } from "@/lib/supabase/client";
import {
  MAX_MESSAGE_IMAGES,
  MAX_PICKED_IMAGE_BYTES,
  MESSAGE_IMAGE_BUCKET,
  messageImagePath,
  toMessageJpeg,
} from "@/lib/message-images";
import type { InquiryThread } from "@/lib/data/inquiries";

// iPhones convert their HEIC photos to JPEG when only these are accepted.
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** A photo waiting to be sent, already shrunk. */
type PhotoDraft = { id: string; blob: Blob; preview: string; uploaded: boolean };

export function MessageThread({ thread }: { thread: InquiryThread }) {
  const t = useTranslations("Messages");
  const tDash = useTranslations("Dashboard");
  const tEnum = useTranslations("Enums");
  const router = useRouter();

  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [photos, setPhotos] = useState<PhotoDraft[]>([]);
  const [preparing, setPreparing] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const canSend = !pending && !preparing && (body.trim() !== "" || photos.length > 0);

  async function onPickPhotos(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (picked.length === 0) return;
    setError(null);

    const room = MAX_MESSAGE_IMAGES - photos.length;
    if (picked.length > room) setError(t("tooManyPhotos", { max: MAX_MESSAGE_IMAGES }));

    setPreparing(true);
    const ready: PhotoDraft[] = [];
    for (const file of picked.slice(0, room)) {
      if (!PHOTO_TYPES.includes(file.type)) {
        setError(t("photoTypeNotAllowed"));
      } else if (file.size > MAX_PICKED_IMAGE_BYTES) {
        setError(t("photoTooLarge"));
      } else {
        try {
          const blob = await toMessageJpeg(file);
          ready.push({
            id: crypto.randomUUID(),
            blob,
            preview: URL.createObjectURL(blob),
            uploaded: false,
          });
        } catch {
          setError(t("photoUnreadable"));
        }
      }
    }
    setPhotos((ps) => [...ps, ...ready]);
    setPreparing(false);
  }

  function removePhoto(photo: PhotoDraft) {
    URL.revokeObjectURL(photo.preview);
    setPhotos((ps) => ps.filter((p) => p.id !== photo.id));
  }

  function onSend(e: React.FormEvent) {
    e.preventDefault();
    if (!canSend) return;
    setError(null);

    startTransition(async () => {
      const storage = createClient().storage.from(MESSAGE_IMAGE_BUCKET);
      for (const photo of photos) {
        if (photo.uploaded) continue;
        const { error: uploadError } = await storage.upload(
          messageImagePath(thread.id, photo.id),
          photo.blob,
          { contentType: "image/jpeg" },
        );
        if (uploadError) {
          setError(t("photoUploadFailed"));
          return;
        }
        // Remembered, so retrying after a later failure doesn't send it twice.
        setPhotos((ps) => ps.map((p) => (p.id === photo.id ? { ...p, uploaded: true } : p)));
      }

      const result = await sendMessage({
        inquiryId: thread.id,
        body,
        imageIds: photos.map((p) => p.id),
      });
      if (!result.ok) {
        setError(result.error ?? "Failed to send.");
        return;
      }
      // A reply within an existing thread — not a new inquiry.
      trackMessageSent(false);
      setBody("");
      photos.forEach((p) => URL.revokeObjectURL(p.preview));
      setPhotos([]);
      router.refresh();
    });
  }

  function onRespond(status: "accepted" | "declined" | "closed" | "pending") {
    const confirmText = {
      accepted: tDash("acceptConfirm"),
      declined: tDash("declineConfirm"),
      closed: tDash("markDoneConfirm"),
      pending: tDash("reopenConfirm"),
    }[status];
    if (!window.confirm(confirmText)) return;
    setError(null);

    startTransition(async () => {
      const result = await respondToInquiry({ inquiryId: thread.id, status });
      if (!result.ok) {
        setError(result.error ?? "Failed to respond.");
        return;
      }
      router.refresh();
    });
  }

  const contact = thread.counterparty;
  const hasContactDetails =
    thread.status === "accepted" &&
    (contact?.phone || contact?.kakao_id || contact?.whatsapp);

  return (
    <div className="flex flex-col gap-4">
      {/* Status banner */}
      <div
        className={`rounded-[var(--radius-card)] border p-4 ${
          thread.status === "accepted"
            ? "border-emerald-300 bg-emerald-50"
            : thread.status === "declined" || thread.status === "closed"
              ? "border-ink-300 bg-ink-50"
              : "border-amber-300 bg-amber-50"
        }`}
      >
        <p className="text-sm font-medium text-ink-800">
          {thread.status === "accepted"
            ? t("acceptedNotice")
            : thread.status === "declined"
              ? t("declinedNotice")
              : thread.status === "closed"
                ? t("closedNotice")
                : t("pendingNotice")}
        </p>

        {hasContactDetails ? (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-ink-700">
            <Phone className="h-4 w-4 text-ink-500" aria-hidden />
            {contact?.phone ? <span>{contact.phone}</span> : null}
            {contact?.kakao_id ? <span>KakaoTalk: {contact.kakao_id}</span> : null}
            {contact?.whatsapp ? <span>WhatsApp: {contact.whatsapp}</span> : null}
          </div>
        ) : null}

        {/* Only the host sees accept/decline, and only while pending. */}
        {thread.viewerIsOwner && thread.status !== "declined" ? (
          <div className="mt-3 flex flex-wrap gap-2">
            {thread.status === "pending" ? (
              <>
            <button
              type="button"
              onClick={() => onRespond("accepted")}
              disabled={pending}
              className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-sm font-medium text-white transition hover:bg-emerald-700 disabled:opacity-60"
            >
              <Check className="h-4 w-4" aria-hidden />
              {tDash("accept")}
            </button>
            <button
              type="button"
              onClick={() => onRespond("declined")}
              disabled={pending}
              className="flex items-center gap-1.5 rounded-lg border border-ink-300 px-3.5 py-2 text-sm font-medium text-ink-700 transition hover:bg-ink-100 disabled:opacity-60"
            >
              <X className="h-4 w-4" aria-hidden />
              {tDash("decline")}
            </button>
              </>
            ) : null}
            {/* The host can file any open conversation under Completed — or
                bring a closed one back. A confirmed move-in is already
                Completed, so it doesn't need the button. */}
            {thread.status === "closed" ? (
              <button
                type="button"
                onClick={() => onRespond("pending")}
                disabled={pending}
                className="flex items-center gap-1.5 rounded-lg border border-ink-300 bg-white px-3.5 py-2 text-sm font-medium text-ink-700 transition hover:bg-ink-100 disabled:opacity-60"
              >
                <RotateCcw className="h-4 w-4" aria-hidden />
                {tDash("reopen")}
              </button>
            ) : !thread.stay ? (
              <button
                type="button"
                onClick={() => onRespond("closed")}
                disabled={pending}
                className="flex items-center gap-1.5 rounded-lg border border-ink-300 bg-white px-3.5 py-2 text-sm font-medium text-ink-700 transition hover:bg-ink-100 disabled:opacity-60 sm:ml-auto"
              >
                <CircleCheck className="h-4 w-4" aria-hidden />
                {tDash("markDone")}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* Messages */}
      <div className="min-h-[240px] space-y-3 rounded-[var(--radius-card)] border border-ink-200 p-4">
        {thread.messages.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-ink-700">{t("empty")}</p>
            <p className="mt-1 text-sm text-ink-400">{t("emptyHint")}</p>
          </div>
        ) : (
          thread.messages.map((message) => {
            const isMine = message.sender_id === thread.viewerId;
            // Neither current party: the listing's previous owner, before a
            // claim moved this inquiry. Without a label a new host would read
            // these replies as coming from the renter.
            const fromPreviousOwner =
              message.sender_id !== thread.tenant_id &&
              message.sender_id !== thread.owner_id;
            return (
              <div
                key={message.id}
                className={`flex ${isMine ? "justify-end" : "justify-start"}`}
              >
                <div
                  className={`max-w-[75%] rounded-2xl px-3.5 py-2.5 text-sm whitespace-pre-line ${
                    isMine
                      ? "bg-brand-500 text-white"
                      : "bg-ink-100 text-ink-800"
                  }`}
                >
                  {fromPreviousOwner ? (
                    <span className="mb-1 block text-xs font-semibold text-ink-500">
                      {t("fromTeam")}
                    </span>
                  ) : null}
                  {message.image_ids?.length > 0 ? (
                    <div className={`-mx-1.5 -mt-0.5 ${message.body ? "mb-2" : ""}`}>
                      <MessageImages inquiryId={thread.id} imageIds={message.image_ids} />
                    </div>
                  ) : null}
                  {message.body}
                  <span
                    className={`mt-1 block text-[11px] ${isMine ? "text-white/70" : "text-ink-400"}`}
                  >
                    {new Date(message.created_at).toLocaleString()}
                  </span>
                </div>
              </div>
            );
          })
        )}
      </div>

      {error ? (
        <p role="alert" className="text-sm text-red-600">
          {error}
        </p>
      ) : null}

      {/* Composer — closed threads are read-only. */}
      {thread.status !== "closed" && thread.status !== "declined" ? (
        <form onSubmit={onSend} className="space-y-2">
          {photos.length > 0 ? (
            <ul className="flex flex-wrap gap-2">
              {photos.map((photo, i) => (
                <li key={photo.id} className="relative">
                  <div
                    role="img"
                    aria-label={t("openPhoto", { n: i + 1, total: photos.length })}
                    style={{ backgroundImage: `url("${photo.preview}")` }}
                    className="h-20 w-20 rounded-xl border border-ink-200 bg-cover bg-center"
                  />
                  <button
                    type="button"
                    onClick={() => removePhoto(photo)}
                    disabled={pending}
                    aria-label={t("removePhoto")}
                    className="absolute -top-2 -right-2 rounded-full bg-ink-800 p-1 text-white shadow-sm transition hover:bg-ink-900 disabled:opacity-50"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden />
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex gap-2">
          <input
            ref={fileInput}
            type="file"
            accept={PHOTO_TYPES.join(",")}
            multiple
            onChange={onPickPhotos}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            disabled={pending || preparing || photos.length >= MAX_MESSAGE_IMAGES}
            aria-label={t("addPhoto")}
            title={t("addPhoto")}
            className="flex w-11 shrink-0 items-center justify-center rounded-xl border border-ink-200 text-ink-600 transition hover:bg-ink-100 disabled:opacity-50"
          >
            {preparing ? (
              <Loader2 className="h-5 w-5 animate-spin" aria-hidden />
            ) : (
              <ImagePlus className="h-5 w-5" aria-hidden />
            )}
          </button>
          <input
            type="text"
            value={body}
            onChange={(e) => setBody(e.target.value)}
            placeholder={t("placeholder")}
            maxLength={4000}
            className="min-w-0 flex-1 rounded-xl border border-ink-200 px-3.5 py-2.5 text-sm text-ink-800 transition focus:border-brand-400 focus:ring-2 focus:ring-brand-500/20 focus:outline-none"
          />
          <button
            type="submit"
            disabled={!canSend}
            className="flex shrink-0 items-center gap-1.5 rounded-xl bg-brand-500 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-brand-600 disabled:opacity-50"
          >
            {pending ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            ) : (
              <Send className="h-4 w-4" aria-hidden />
            )}
            {t("send")}
          </button>
          </div>
        </form>
      ) : (
        <p className="text-center text-sm text-ink-400">
          {tEnum(`inquiryStatus.${thread.status}`)}
        </p>
      )}
    </div>
  );
}
