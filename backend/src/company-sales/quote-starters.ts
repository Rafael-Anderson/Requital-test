import { TEMPLATE_CONTENT, type QuoteContent } from './quote-content';

// Three quotes to start from. Every price is 0 and every number is an example the shop
// changes: nothing here promises anything, and the page says which prices are still open.
// A shop keeps its own version with "Save as template".

type Piece =
  | { section: string }
  | { note: string }
  | { name: string; text?: string; quantity?: number; optional?: true };

const lines = (pieces: Piece[]): QuoteContent['lines'] =>
  pieces.map((p, i) => ({
    id: `s${i + 1}`,
    kind: 'section' in p ? 'section' : 'note' in p ? 'note' : 'item',
    text: 'section' in p ? p.section : 'note' in p ? p.note : (p.text ?? null),
    productId: null,
    variantId: null,
    name: 'name' in p ? p.name : null,
    variantLabel: null,
    photo: null,
    quantity: 'name' in p ? (p.quantity ?? 1) : 1,
    price: 0,
    autoPrice: false,
    discountPercent: 0,
    optional: 'name' in p && p.optional === true,
    taxable: true,
  }));

const starter = (
  name: string,
  about: string,
  intro: string,
  terms: string,
  pieces: Piece[],
  deposit: QuoteContent['deposit'] = null,
) => ({
  name,
  about,
  content: {
    ...TEMPLATE_CONTENT,
    intro,
    terms,
    deposit,
    lines: lines(pieces),
  } satisfies QuoteContent,
});

export const QUOTE_STARTERS = {
  wedding: starter(
    'Wedding',
    'Bridal flowers, ceremony, tables, and extras the couple adds alone',
    'Thank you for thinking of us for your wedding. Below is what we talked about. Tick the extras you would like, and ask us anything on this page.',
    'Colours and flowers can differ a little with the season. We agree on the final list with you before the day.',
    [
      { section: 'For the couple' },
      { name: 'Bridal bouquet' },
      { name: 'Bridesmaid bouquet', quantity: 4 },
      { name: 'Buttonhole', quantity: 6 },
      { section: 'Ceremony' },
      { name: 'Stage flowers' },
      { name: 'Aisle arrangement', quantity: 10 },
      { section: 'Dinner' },
      { name: 'Table centrepiece', quantity: 15 },
      { name: 'Set-up and removal' },
      { section: 'Extras' },
      { name: 'Flowers for the car', optional: true },
      { name: 'Cake flowers', optional: true },
      { name: 'Petals for the entrance', optional: true },
    ],
    { type: 'percent', value: 50 },
  ),
  weekly: starter(
    'Weekly hotel flowers',
    'Fresh arrangements for a hotel or an office, every week',
    'Fresh flowers for your lobby, restaurant and rooms. The prices are for one week.',
    'We agree on a fixed day for the visits.',
    [
      { section: 'Every week' },
      { name: 'Lobby arrangement, large' },
      { name: 'Reception desk arrangement' },
      { name: 'Restaurant table flowers', quantity: 20 },
      {
        note: 'Write here on which days you come and what happens to the old flowers.',
      },
      { section: 'When you need it' },
      { name: 'Meeting room arrangement', optional: true },
      { name: 'Welcome bouquet for a guest', optional: true },
    ],
  ),
  gifts: starter(
    'Corporate gifts',
    'Gifts for staff or clients, with a card and your logo',
    'Gifts for your team and your clients.',
    'We start after you approve the card and the logo.\nSend us the names and addresses as a list if we deliver to each person.',
    [
      { section: 'The gift' },
      {
        name: 'Gift box',
        text: 'Write here what is in the box.',
        quantity: 50,
      },
      { name: 'Printed card with your message', quantity: 50 },
      { section: 'Make it yours' },
      { name: 'Ribbon with your logo', quantity: 50, optional: true },
      { name: 'Delivery to each person', quantity: 50, optional: true },
    ],
  ),
} as const;

export type QuoteStarter = keyof typeof QUOTE_STARTERS;
export const QUOTE_STARTER_KEYS = Object.keys(QUOTE_STARTERS) as QuoteStarter[];
