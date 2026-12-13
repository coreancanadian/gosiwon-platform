"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, Search, X } from "lucide-react";

/**
 * Korean address lookup with the Kakao (Daum) postcode service — the search
 * most Korean sites use. The host types a street or 동 + 번지, picks the exact
 * address from the official list, and we get the road address, lot address
 * and the official English address. Free, no API key.
 */

const SCRIPT_SRC = "https://t1.kakaocdn.net/mapjsapi/bundle/postcode/prod/postcode.v2.js";

/** The fields we use from the service's result. */
type PostcodeResult = {
  address: string;
  addressEnglish: string;
  roadAddress: string;
  roadAddressEnglish: string;
  jibunAddress: string;
  jibunAddressEnglish: string;
  autoJibunAddress: string;
  autoJibunAddressEnglish: string;
  userSelectedType: "R" | "J";
  zonecode: string;
  buildingName: string;
};

type PostcodeCtor = new (options: {
  oncomplete: (data: PostcodeResult) => void;
  width?: string;
  height?: string;
}) => { embed: (element: HTMLElement) => void };

type PostcodeWindow = Window & {
  kakao?: { Postcode?: PostcodeCtor };
  daum?: { Postcode?: PostcodeCtor };
};

export type VerifiedAddress = {
  /** What the host picked — road (도로명) or lot (지번). */
  address: string;
  addressEnglish: string;
  roadAddress: string | null;
  jibunAddress: string | null;
};

let scriptPromise: Promise<void> | null = null;
function loadScript(): Promise<void> {
  if (scriptPromise) return scriptPromise;
  scriptPromise = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_SRC;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null; // allow a retry
      reject(new Error("postcode script failed to load"));
    };
    document.head.appendChild(script);
  });
  return scriptPromise;
}

function postcodeCtor(): PostcodeCtor | undefined {
  const w = window as PostcodeWindow;
  return w.kakao?.Postcode ?? w.daum?.Postcode;
}

export function AddressSearch({
  onSelect,
  invalid = false,
  label,
}: {
  onSelect: (address: VerifiedAddress) => void;
  invalid?: boolean;
  label: string;
}) {
  const t = useTranslations("Dashboard");
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const frame = useRef<HTMLDivElement>(null);
  // Latest callback without re-embedding the search whenever the parent renders.
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadScript()
      .then(() => {
        const Postcode = postcodeCtor();
        if (cancelled || !frame.current || !Postcode) return;
        setLoading(false);
        new Postcode({
          width: "100%",
          height: "100%",
          oncomplete: (data) => {
            const road = data.roadAddress || null;
            const jibun = data.jibunAddress || data.autoJibunAddress || null;
            const pickedRoad = data.userSelectedType === "R" && road;
            onSelectRef.current({
              address: pickedRoad ? road : (jibun ?? data.address),
              // Other listings don't name the country, so drop it here too.
              addressEnglish: (pickedRoad
                ? data.roadAddressEnglish
                : data.jibunAddressEnglish || data.autoJibunAddressEnglish || data.addressEnglish
              ).replace(/,\s*Republic of Korea$/i, ""),
              roadAddress: road,
              jibunAddress: jibun,
            });
            setOpen(false);
          },
        }).embed(frame.current);
      })
      .catch(() => {
        if (!cancelled) {
          setLoading(false);
          setFailed(true);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  // Esc closes the search.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setFailed(false);
          setLoading(true);
          setOpen(true);
        }}
        className={`inline-flex shrink-0 items-center gap-1.5 rounded-xl border px-3.5 py-2.5 text-sm font-medium transition ${
          invalid
            ? "border-brand-500 bg-brand-500 text-white hover:bg-brand-600"
            : "border-ink-300 text-ink-700 hover:bg-ink-50"
        }`}
      >
        <Search className="h-4 w-4" aria-hidden />
        {label}
      </button>

      {open ? (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-ink-900/50 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={t("addressSearchTitle")}
          onClick={(e) => e.target === e.currentTarget && setOpen(false)}
        >
          <div className="flex h-[85vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl bg-white sm:h-[560px] sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-ink-200 px-4 py-3">
              <p className="text-sm font-semibold text-ink-900">{t("addressSearchTitle")}</p>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label={t("close")}
                className="rounded-lg p-1.5 text-ink-500 transition hover:bg-ink-100"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <div className="relative flex-1">
              {loading ? (
                <div className="absolute inset-0 flex items-center justify-center">
                  <Loader2 className="h-6 w-6 animate-spin text-ink-400" aria-hidden />
                </div>
              ) : null}
              {failed ? (
                <p className="p-6 text-center text-sm text-brand-600">{t("addressSearchFailed")}</p>
              ) : null}
              <div ref={frame} className="h-full w-full" />
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
