import "server-only";

/**
 * Server-side helpers for the listing editor: place a Korean address on the
 * map (Kakao Local) and put a Korean description into English (Google Cloud
 * Translation). Both are best-effort — a listing saves fine without them, it
 * just has no map pin or no English description until they work.
 */

type KakaoDoc = { x: string; y: string };

async function kakaoSearch(path: string, query: string): Promise<KakaoDoc | null> {
  const key = process.env.KAKAO_REST_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(
      `https://dapi.kakao.com${path}?query=${encodeURIComponent(query)}&size=1`,
      { headers: { Authorization: `KakaoAK ${key}` }, cache: "no-store" },
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { documents?: KakaoDoc[] };
    return data.documents?.[0] ?? null;
  } catch {
    return null;
  }
}

/** Korean address → coordinates, or null if Kakao can't place it. */
export async function geocodeAddress(
  address: string,
): Promise<{ lat: number; lng: number } | null> {
  const query = address.trim();
  if (!query) return null;
  // A street or lot address first; a building or shop name as a fallback.
  const doc =
    (await kakaoSearch("/v2/local/search/address.json", query)) ??
    (await kakaoSearch("/v2/local/search/keyword.json", query));
  if (!doc) return null;
  const lat = Number(doc.y);
  const lng = Number(doc.x);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

/**
 * Korean → English via Google Cloud Translation (v2, API key). Uses
 * GOOGLE_TRANSLATE_API_KEY, or the existing server-side Google key once the
 * Cloud Translation API is enabled on its project. Null when unavailable.
 */
export async function translateKoToEn(text: string): Promise<string | null> {
  const key =
    process.env.GOOGLE_TRANSLATE_API_KEY ?? process.env.GOOGLE_GEOCODING_SERVER_KEY;
  const q = text.trim();
  if (!key || !q) return null;
  try {
    const res = await fetch(
      `https://translation.googleapis.com/language/translate/v2?key=${key}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ q, source: "ko", target: "en", format: "text" }),
        cache: "no-store",
      },
    );
    if (!res.ok) {
      console.warn("translateKoToEn: Google returned", res.status);
      return null;
    }
    const data = (await res.json()) as {
      data?: { translations?: { translatedText?: string }[] };
    };
    return data.data?.translations?.[0]?.translatedText?.trim() || null;
  } catch {
    return null;
  }
}
