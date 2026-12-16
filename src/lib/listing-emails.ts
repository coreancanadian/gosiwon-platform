import { SITE_URL, type NotificationEmail } from "@/lib/email";
import type { Locale } from "@/i18n/routing";

/**
 * What a host receives when their listing goes live or is deleted. Written as
 * service notices with practical tips, not promotions: Korean law requires
 * consent and an "(광고)" label on advertising email.
 */
export interface ListingEmailInput {
  locale: Locale;
  hostName: string | null;
  listingName: string;
  address: string;
  slug: string;
}

const link = (locale: Locale, path: string) => `${SITE_URL}${locale === "en" ? "/en" : ""}${path}`;

const FOOTER = {
  ko: "이 메일은 발신 전용이에요. 궁금한 점은 사이트의 문의하기로 알려 주세요.",
  en: "This address doesn't accept replies. If you have a question, use Contact on the site.",
};

export function listingPublishedEmail(input: ListingEmailInput): NotificationEmail {
  const { locale, hostName, listingName, address, slug } = input;
  const url = link(locale, `/property/${slug}`);

  if (locale === "en") {
    return {
      subject: `[Campusflat] ${listingName} is now live`,
      intro: [
        `Hello${hostName ? ` ${hostName}` : ""},`,
        `${listingName} is now live on Campusflat. People looking for a room can see it and message you.`,
      ],
      rows: [
        { label: "Listing", value: listingName, href: url },
        { label: "Address", value: address },
      ],
      message: [
        "To get more inquiries",
        "• Reply quickly. People looking for a room often contact several places at once.",
        "• Update your listing as soon as a price, room or photo changes.",
        "• Check in once a week to see new inquiries and keep your details current.",
      ].join("\n"),
      cta: { label: "Manage my listing", href: link(locale, "/dashboard/properties") },
      footer: FOOTER.en,
    };
  }

  return {
    subject: `[캠퍼스플랫] ‘${listingName}’ 매물이 공개되었어요`,
    intro: [
      `${hostName ? `${hostName} 사장님` : "사장님"}, 안녕하세요.`,
      `‘${listingName}’ 매물이 캠퍼스플랫에 공개되었어요. 이제 방을 찾는 분들이 매물을 보고 문의할 수 있어요.`,
    ],
    rows: [
      { label: "매물", value: listingName, href: url },
      { label: "주소", value: address },
    ],
    message: [
      "문의를 더 많이 받으려면",
      "• 문의에는 빨리 답해 주세요. 방을 찾는 분들은 여러 곳에 함께 문의하는 경우가 많아요.",
      "• 가격, 빈방, 사진이 바뀌면 바로 고쳐 주세요.",
      "• 일주일에 한 번은 들러서 새 문의와 매물 정보를 확인해 주세요.",
    ].join("\n"),
    cta: { label: "내 매물 관리하기", href: link(locale, "/dashboard/properties") },
    footer: FOOTER.ko,
  };
}

export function listingDeletedEmail(input: ListingEmailInput): NotificationEmail {
  const { locale, hostName, listingName, address } = input;

  if (locale === "en") {
    return {
      subject: `[Campusflat] ${listingName} was deleted`,
      intro: [
        `Hello${hostName ? ` ${hostName}` : ""},`,
        `${listingName} was deleted and no longer appears on the site or in My listings. Thank you for hosting with Campusflat.`,
      ],
      rows: [
        { label: "Listing", value: listingName },
        { label: "Address", value: address },
      ],
      message: [
        "Good to know",
        "• Running it again? Campusflat keeps the listing's information, so contact us and we can bring it back.",
        "• You can still see the inquiries you received under Inquiries.",
        "• Do you run another place? Add it and start receiving inquiries there too.",
        "• If you didn't delete this listing, please contact us right away.",
      ].join("\n"),
      cta: { label: "Add another listing", href: link(locale, "/dashboard/properties/new") },
      footer: FOOTER.en,
    };
  }

  return {
    subject: `[캠퍼스플랫] ‘${listingName}’ 매물이 삭제되었어요`,
    intro: [
      `${hostName ? `${hostName} 사장님` : "사장님"}, 안녕하세요.`,
      `‘${listingName}’ 매물이 삭제되어 사이트와 ‘내 매물’에 더 이상 보이지 않아요. 그동안 캠퍼스플랫과 함께해 주셔서 감사해요.`,
    ],
    rows: [
      { label: "매물", value: listingName },
      { label: "주소", value: address },
    ],
    message: [
      "알아 두세요",
      "• 다시 운영하게 되셨나요? 매물 정보를 보관하고 있으니, 문의하기로 알려 주시면 다시 시작할 수 있어요.",
      "• 그동안 받은 문의는 ‘문의 관리’에서 계속 볼 수 있어요.",
      "• 다른 곳도 운영하고 계신가요? 새 매물로 등록하고 문의를 받아 보세요.",
      "• 직접 삭제하지 않으셨다면 바로 문의하기로 알려 주세요.",
    ].join("\n"),
    cta: { label: "새 매물 등록하기", href: link(locale, "/dashboard/properties/new") },
    footer: FOOTER.ko,
  };
}
