"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { messageImageUrl } from "@/lib/message-images";

/**
 * Photos in a conversation, with a full-screen view.
 *
 * Drawn as backgrounds, not <img>, with the context menu off: people should
 * look at these here, not save them with a right-click or a long press. That
 * discourages copying; nothing on the web can stop a screenshot.
 */
const noSave = {
  onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  style: { WebkitTouchCallout: "none" } as React.CSSProperties,
};

export function MessageImages({ inquiryId, imageIds }: { inquiryId: string; imageIds: string[] }) {
  const t = useTranslations("Messages");
  const [open, setOpen] = useState<number | null>(null);
  const count = imageIds.length;
  const isOpen = open !== null;

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(null);
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + count) % count));
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % count));
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen, count]);

  if (count === 0) return null;
  const background = (id: string) => `url("${messageImageUrl(inquiryId, id)}")`;

  return (
    <>
      <div className={`grid gap-1.5 ${count > 1 ? "grid-cols-2" : ""}`}>
        {imageIds.map((id, i) => (
          <button
            key={id}
            type="button"
            onClick={() => setOpen(i)}
            aria-label={t("openPhoto", { n: i + 1, total: count })}
            onContextMenu={noSave.onContextMenu}
            style={{ ...noSave.style, backgroundImage: background(id) }}
            className={`rounded-xl bg-ink-200 bg-cover bg-center transition select-none hover:brightness-95 ${
              count > 1 ? "h-28 w-28 sm:h-36 sm:w-36" : "h-52 w-52 sm:h-60 sm:w-60"
            }`}
          />
        ))}
      </div>

      {open !== null ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("openPhoto", { n: open + 1, total: count })}
          onContextMenu={noSave.onContextMenu}
          onClick={() => setOpen(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/92"
        >
          <div
            role="img"
            aria-label={t("openPhoto", { n: open + 1, total: count })}
            style={{ ...noSave.style, backgroundImage: background(imageIds[open]) }}
            className="h-[85vh] w-[94vw] max-w-5xl bg-contain bg-center bg-no-repeat select-none"
          />
          <button
            type="button"
            autoFocus
            onClick={() => setOpen(null)}
            aria-label={t("closePhoto")}
            className="absolute top-4 right-4 rounded-full bg-black/40 p-2 text-white transition hover:bg-white/20"
          >
            <X className="h-6 w-6" aria-hidden />
          </button>
          {count > 1 ? (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen((open - 1 + count) % count);
                }}
                aria-label={t("previousPhoto")}
                className="absolute left-2 rounded-full bg-black/40 p-2 text-white transition hover:bg-white/20 sm:left-4"
              >
                <ChevronLeft className="h-7 w-7" aria-hidden />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen((open + 1) % count);
                }}
                aria-label={t("nextPhoto")}
                className="absolute right-2 rounded-full bg-black/40 p-2 text-white transition hover:bg-white/20 sm:right-4"
              >
                <ChevronRight className="h-7 w-7" aria-hidden />
              </button>
            </>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
