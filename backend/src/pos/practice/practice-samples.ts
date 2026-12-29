import type { PosSettings } from '../pos-access.service';

// What "Set up a sample restaurant" and "Set up a sample counter" fill practice mode with.
// Prices are for a currency with two decimals; the ones with three are worth about ten
// times as much, so there they are a tenth.
export interface SampleProduct {
  name: string;
  price: number;
  // Counted, with this many on the shelf.
  stock?: number;
  options?: { name: string; values: string[] };
}
export interface Sample {
  shop: string;
  settings: Partial<PosSettings>;
  categories: { name: string; station?: string; products: SampleProduct[] }[];
  stations: { name: string; takesRest: boolean }[];
  floors: { name: string; tables: SampleTable[] }[];
  choices: {
    name: string;
    of: string[];
    min: number;
    max: number;
    choices: { product?: string; name?: string; extra?: number }[];
  }[];
}
export interface SampleTable {
  name: string;
  seats: number;
  shape: 'square' | 'round';
  x: number;
  y: number;
  w: number;
  h: number;
}

const rows = (
  from: number,
  count: number,
  perRow: number,
  seats: (i: number) => number,
): SampleTable[] =>
  Array.from({ length: count }, (_, i) => ({
    name: String(from + i),
    seats: seats(i),
    shape: seats(i) === 2 ? 'round' : 'square',
    x: (i % perRow) * 4,
    y: Math.floor(i / perRow) * 3,
    w: seats(i) > 4 ? 3 : 2,
    h: 2,
  }));

export const SAMPLES: Record<'restaurant' | 'counter', Sample> = {
  restaurant: {
    shop: 'Sample restaurant',
    settings: { mode: 'restaurant' },
    stations: [
      { name: 'Kitchen', takesRest: true },
      { name: 'Bar', takesRest: false },
    ],
    categories: [
      {
        name: 'Starters',
        products: [
          { name: 'Lentil soup', price: 22 },
          { name: 'Hummus', price: 24 },
          { name: 'Fattoush', price: 28 },
          { name: 'Grilled halloumi', price: 32 },
        ],
      },
      {
        name: 'Mains',
        products: [
          { name: 'Mixed grill', price: 78 },
          { name: 'Chicken shawarma plate', price: 46 },
          { name: 'Rib eye steak', price: 120 },
          { name: 'Grilled sea bass', price: 95 },
          { name: 'Vegetable biryani', price: 42 },
          { name: 'Margherita pizza', price: 48 },
        ],
      },
      {
        name: 'Desserts',
        products: [
          { name: 'Umm Ali', price: 28 },
          { name: 'Kunafa', price: 32 },
          { name: 'Chocolate cake', price: 30, stock: 12 },
        ],
      },
      {
        name: 'Drinks',
        station: 'Bar',
        products: [
          { name: 'Still water', price: 10, stock: 120 },
          { name: 'Fresh orange juice', price: 24 },
          { name: 'Lemon and mint', price: 22 },
          { name: 'Karak tea', price: 8 },
          {
            name: 'Coffee',
            price: 18,
            options: { name: 'Size', values: ['Small', 'Large'] },
          },
        ],
      },
      {
        name: 'Set menus',
        products: [
          { name: 'Lunch menu', price: 65 },
          { name: 'Dinner menu', price: 135 },
        ],
      },
    ],
    choices: [
      {
        name: 'How cooked?',
        of: ['Rib eye steak'],
        min: 1,
        max: 1,
        choices: [{ name: 'Rare' }, { name: 'Medium' }, { name: 'Well done' }],
      },
      {
        name: 'Extras',
        of: ['Margherita pizza', 'Mixed grill'],
        min: 0,
        max: 2,
        choices: [
          { name: 'Extra cheese', extra: 8 },
          { name: 'Chilli', extra: 0 },
        ],
      },
      {
        name: 'Starter',
        of: ['Lunch menu', 'Dinner menu'],
        min: 1,
        max: 1,
        choices: [{ product: 'Lentil soup' }, { product: 'Fattoush' }],
      },
      {
        name: 'Main',
        of: ['Lunch menu', 'Dinner menu'],
        min: 1,
        max: 1,
        choices: [
          { product: 'Chicken shawarma plate' },
          { product: 'Vegetable biryani' },
          { product: 'Grilled sea bass', extra: 20 },
        ],
      },
      {
        name: 'Drink',
        of: ['Lunch menu', 'Dinner menu'],
        min: 1,
        max: 1,
        choices: [{ product: 'Still water' }, { product: 'Lemon and mint' }],
      },
    ],
    floors: [
      { name: 'Inside', tables: rows(1, 12, 4, (i) => [2, 4, 4, 6][i % 4]) },
      { name: 'Terrace', tables: rows(21, 4, 4, () => 4) },
    ],
  },
  counter: {
    shop: 'Sample shop',
    settings: { mode: 'counter' },
    stations: [],
    floors: [],
    choices: [
      {
        name: 'Gift wrap',
        of: ['Scented candle', 'Ceramic mug', 'Photo frame'],
        min: 0,
        max: 1,
        choices: [
          { name: 'Plain paper', extra: 0 },
          { name: 'Box and ribbon', extra: 15 },
        ],
      },
      {
        name: 'Mug in the set',
        of: ['Tea gift set'],
        min: 1,
        max: 1,
        choices: [{ name: 'White' }, { name: 'Blue' }],
      },
    ],
    categories: [
      {
        name: 'Gifts',
        products: [
          { name: 'Scented candle', price: 65, stock: 24 },
          { name: 'Ceramic mug', price: 45, stock: 30 },
          { name: 'Photo frame', price: 80, stock: 10 },
          { name: 'Tea gift set', price: 140, stock: 8 },
        ],
      },
      {
        name: 'Clothes',
        products: [
          {
            name: 'Cotton T-shirt',
            price: 90,
            stock: 10,
            options: { name: 'Size', values: ['S', 'M', 'L', 'XL'] },
          },
          { name: 'Baseball cap', price: 70, stock: 15 },
          { name: 'Canvas bag', price: 55, stock: 40 },
        ],
      },
      {
        name: 'Snacks',
        products: [
          { name: 'Date box', price: 60, stock: 20 },
          { name: 'Dark chocolate', price: 25, stock: 50 },
          { name: 'Roasted almonds', price: 30, stock: 35 },
          { name: 'Still water', price: 3, stock: 100 },
        ],
      },
      {
        name: 'Cards',
        products: [
          { name: 'Birthday card', price: 15, stock: 60 },
          { name: 'Thank you card', price: 15, stock: 60 },
        ],
      },
    ],
  },
};
