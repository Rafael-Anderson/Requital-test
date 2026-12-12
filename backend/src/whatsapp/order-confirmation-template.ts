// The WhatsApp "order confirmation" utility template sent to the CUSTOMER when an
// order is confirmed (the same trigger as the confirmation email).
//
// The template the merchant creates in WhatsApp Manager (category Utility):
//   Header (text): Order confirmed
//   Body: Hi {{1}},\n\nThank you for your purchase! Your order number is {{2}}.
//         \n\nWe'll start getting your order ready.\n\nEstimated delivery: {{3}}.
//         \n\nWe will let you know when your order ships.
//   Button: URL "Visit order details", https://<shop host>/orders/{{1}}
// Body {{1}} first name, {{2}} order number, {{3}} delivery estimate; the URL
// button's {{1}} is the order's tracking token (the dynamic suffix).
//
// Cloud API message shape (developers.facebook.com/docs/whatsapp/cloud-api/
// guides/send-message-templates): type "template", template.name,
// template.language.code, and components: one "body" with the parameters in
// order, and one "button" with sub_type "url", index "0" and the suffix. A
// static text header takes no parameters, so no header component is sent.

export const DEFAULT_CONFIRMATION_TEMPLATE = 'order_confirmation';
export const DEFAULT_CONFIRMATION_LANGUAGE = 'en';

export const CONFIRMATION_TEMPLATE_BODY =
  "Hi {{1}},\n\nThank you for your purchase! Your order number is {{2}}.\n\nWe'll start getting your order ready.\n\nEstimated delivery: {{3}}.\n\nWe will let you know when your order ships.";
export const CONFIRMATION_TEMPLATE_HEADER = 'Order confirmed';
export const CONFIRMATION_TEMPLATE_BUTTON = 'Visit order details';

// Template names are lowercase letters, digits and underscores (WhatsApp
// Manager's own rule); language codes look like en, en_US, ar.
export const TEMPLATE_NAME_PATTERN = /^[a-z0-9_]{1,512}$/;
export const TEMPLATE_LANGUAGE_PATTERN = /^[a-z]{2,3}(_[A-Z]{2})?$/;

export interface ConfirmationSettings {
  enabled: boolean;
  templateName: string | null;
  templateLanguage: string | null;
  templateNameAr: string | null;
  templateLanguageAr: string | null;
}

// Which template to send. Arabic when the shop's language is Arabic and an
// Arabic template is configured; otherwise the default one.
export function pickConfirmationTemplate(
  settings: ConfirmationSettings,
  shopLanguage: string | null | undefined,
): { name: string; language: string; arabic: boolean } {
  const wantsArabic = (shopLanguage ?? '').toLowerCase().startsWith('ar');
  if (wantsArabic && settings.templateNameAr) {
    return {
      name: settings.templateNameAr,
      language: settings.templateLanguageAr || 'ar',
      arabic: true,
    };
  }
  return {
    name: settings.templateName || DEFAULT_CONFIRMATION_TEMPLATE,
    language: settings.templateLanguage || DEFAULT_CONFIRMATION_LANGUAGE,
    arabic: false,
  };
}

// WhatsApp rejects a body parameter containing a newline, a tab or more than
// four consecutive spaces (error 132018); trimmed and collapsed here.
function param(text: string, max = 200): string {
  return text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/ {2,}/g, ' ')
    .trim()
    .slice(0, max);
}

export function firstName(customerName: string | null | undefined): string {
  const first = param(customerName ?? '').split(' ')[0];
  return first || 'there';
}

// "Sat, 14 Dec, 2:00 PM - 4:00 PM", or the date alone, or "soon". The date is
// a calendar date (the delivery day the shop chose in its own timezone), so it
// is formatted as such, never shifted through another timezone.
export function deliveryEstimate(
  dateKey: string | null | undefined,
  timeSlot: string | null | undefined,
  arabic = false,
): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey ?? '');
  if (!m) return arabic ? 'قريبا' : 'soon';
  const date = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  const day = new Intl.DateTimeFormat(arabic ? 'ar-AE' : 'en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(date);
  const slot = param(timeSlot ?? '', 60);
  return slot ? `${day}, ${slot}` : day;
}

export interface TemplateMessage {
  messaging_product: 'whatsapp';
  to: string;
  type: 'template';
  template: {
    name: string;
    language: { code: string };
    components: Array<{
      type: 'body' | 'button';
      sub_type?: 'url';
      index?: string;
      parameters: Array<{ type: 'text'; text: string }>;
    }>;
  };
}

export function buildConfirmationMessage(input: {
  to: string;
  templateName: string;
  language: string;
  firstName: string;
  orderNumber: string;
  estimate: string;
  trackingSuffix: string;
}): TemplateMessage {
  return {
    messaging_product: 'whatsapp',
    // Cloud API wants the E.164 number without the leading '+'.
    to: input.to.replace(/^\+/, ''),
    type: 'template',
    template: {
      name: input.templateName,
      language: { code: input.language },
      components: [
        {
          type: 'body',
          parameters: [
            { type: 'text', text: param(input.firstName, 60) || 'there' },
            { type: 'text', text: param(input.orderNumber, 40) },
            { type: 'text', text: param(input.estimate, 120) || 'soon' },
          ],
        },
        {
          type: 'button',
          sub_type: 'url',
          index: '0',
          parameters: [{ type: 'text', text: input.trackingSuffix }],
        },
      ],
    },
  };
}
