/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument -- untyped supertest JSON */
import 'dotenv/config';
import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import request, { type Response } from 'supertest';
import type { App } from 'supertest/types';
import { AppModule } from '../src/app.module';
import { DatabaseService } from '../src/database/database.service';
import { addDays, todayIn } from '../src/fulfilment-limits/day-plan';
import { booksOf, dubaiDay } from './helpers/books';
import { createStaffToken } from './helpers/staff-login';
import { addProduct, newKey, signUpPosShop, type PosShop } from './helpers/pos';

// A full evening in a restaurant, played by many people at the same time: 30 tables,
// 6 waiters, 2 tills, a kitchen, a bar, guests ordering with the code on their table and
// bookings coming in. Every person writes down on paper what they did. At the end the
// paper, the orders, the money, the stock and the cash drawers must say the same thing.
//
// The paper is kept in fils and never reads a total from the server.
//
// The books are on and post while people work; EVENING_BOOKS=0 leaves them off, to compare
// the times.
//
// EVENING_MS: how long one simulated minute takes. SEED: another evening.
const MS = Number(process.env.EVENING_MS ?? 60);
const SEED = Number(process.env.SEED ?? 20261229);
const WITH_BOOKS = process.env.EVENING_BOOKS !== '0';
const MINUTES = 180;
const PARTIES = Number(process.env.EVENING_PARTIES ?? 78);
const COUNTER_SALES = 36;
const LATE_WAITER = { who: 2, from: 70, to: 90 };
const LATE_TILL = { who: 1, from: 80, to: 95 };

jest.setTimeout(20 * 60_000);

const fils = (n: string | number) => Math.round(Number(n) * 100);
const aed = (n: number) => n / 100;
const sleep = (ms: number) =>
  new Promise((r) => setTimeout(r, Math.max(0, ms)));

// Does one thing at a time, as people do.
class Person {
  private last: Promise<unknown> = Promise.resolve();
  constructor(
    readonly name: string,
    readonly token: string,
  ) {}
  do<T>(work: () => Promise<T>): Promise<T> {
    const next = this.last.then(work, work);
    this.last = next.catch(() => undefined);
    return next;
  }
}

interface Dish {
  name: string;
  price: number;
  id: number;
  variantId?: number;
  label?: string;
  bar?: boolean;
  // Asked when it is ordered: how to answer.
  answer?: () => { picks: { id: number; quantity: number }[]; with: Sold[] };
}
// What ends up on a bill: a name, a size and a price.
interface Sold {
  name: string;
  label?: string;
  price: number;
}
const sign = (s: Sold) => `${s.name}|${s.label ?? ''}|${s.price}`;

// The paper of one bill.
class PaperBill {
  items = new Map<string, number>();
  // Lines somebody typed: their key, and everything that belongs to one of it.
  lines = new Map<string, { each: Sold[]; quantity: number }>();
  discount = 0;
  paid: { method: string; amount: number }[] = [];
  constructor(
    readonly key: string,
    // Service is charged at a table, not at the counter.
    readonly service = 10,
  ) {}
  put(each: Sold[], quantity: number) {
    for (const s of each)
      this.items.set(sign(s), (this.items.get(sign(s)) ?? 0) + quantity);
    for (const [k, v] of this.items) if (!v) this.items.delete(k);
  }
  line(key: string, each: Sold[], quantity: number) {
    this.lines.set(key, { each, quantity });
    this.put(each, quantity);
  }
  change(key: string, by: number) {
    const l = this.lines.get(key)!;
    const next = Math.max(0, l.quantity + by);
    this.put(l.each, next - l.quantity);
    l.quantity = next;
    if (!next) this.lines.delete(key);
  }
  sums() {
    let goods = 0;
    for (const [k, n] of this.items) goods += Number(k.split('|')[2]) * n;
    const off = Math.round((goods * this.discount) / 100);
    const service = Math.round(((goods - off) * this.service) / 100);
    return { goods, off, service, total: goods - off + service };
  }
}

describe('A busy evening (e2e)', () => {
  let app: INestApplication<App>;
  let db: DatabaseService;
  let shop: PosShop;
  let books: ReturnType<typeof booksOf>;
  const run = Date.now();
  const slug = `eve-${run}`;

  let state = SEED;
  const rnd = () => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state / 4294967296;
  };
  const chance = (p: number) => rnd() < p;
  const between = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const pick = <T>(list: T[]): T => list[Math.floor(rnd() * list.length)];

  const count: Record<string, number> = {};
  const note = (what: string, n = 1) => (count[what] = (count[what] ?? 0) + n);
  const slow: number[] = [];

  let start = 0;
  const now = () => (Date.now() - start) / MS;
  const until = (minute: number) => sleep((minute - now()) * MS);
  const pause = (minutes: number) => sleep(minutes * MS);

  const send = async (
    method: 'get' | 'post' | 'put' | 'patch',
    path: string,
    body?: object,
    token: string | null = shop.token,
  ): Promise<Response> => {
    const from = Date.now();
    const r = request(app.getHttpServer())[method](path);
    if (token) void r.set('Authorization', `Bearer ${token}`);
    const res = await (body ? r.send(body) : r);
    slow.push(Date.now() - from);
    if (res.status >= 500)
      note(`SERVER ERROR ${res.status} ${method} ${path.split('?')[0]}`);
    return res;
  };
  const ok = async (...a: Parameters<typeof send>) => {
    const res = await send(...a);
    if (res.status >= 300)
      throw new Error(
        `${a[0]} ${a[1]}: ${res.status} ${JSON.stringify(res.body)}`,
      );
    return res.body;
  };
  // A bad connection: now and then the answer is lost and the same thing is sent again,
  // or a double tap sends it twice at once. Answers everything the server said.
  const shaky = async (
    path: string,
    body: object,
    token: string | null,
  ): Promise<Response[]> => {
    const luck = rnd();
    if (luck < 0.05) {
      note('answers lost and sent again');
      return [
        await send('post', path, body, token),
        await send('post', path, body, token),
      ];
    }
    if (luck < 0.1) {
      note('double taps');
      return Promise.all([
        send('post', path, body, token),
        send('post', path, body, token),
      ]);
    }
    return [await send('post', path, body, token)];
  };
  const good = (all: Response[]) => all.find((r) => r.status < 300);

  // ------------------------------------------------------------ the restaurant
  const food: Dish[] = [];
  const drinks: Dish[] = [];
  let special: Dish;
  let setMenu: Dish;
  let tables: { id: number; code: string }[];
  let waiters: Person[];
  let cashiers: Person[];
  let cooks: { person: Person; station: number }[];
  let kitchen: number;
  let bar: number;
  let tills: { id: number; shift: number; paper: Map<string, number> }[];
  let gifts: { id: number; code: string; left: number; first: number }[];
  let people: { id: number; left: number; first: number }[];
  const stockAtStart = new Map<string, number>();
  const FLOAT = [50000, 75050];

  // ------------------------------------------------------------------ the paper
  const bills: PaperBill[] = [];
  const thrownAway: string[] = [];
  const restocked = new Map<string, number>();
  const refunds: { key: string; amount: number }[] = [];
  const inTill = (till: number, what: string, amount: number) =>
    tills[till].paper.set(what, (tills[till].paper.get(what) ?? 0) + amount);

  beforeAll(async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = module.createNestApplication({ rawBody: true });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );
    await app.listen(0);
    db = app.get(DatabaseService);
    shop = await signUpPosShop(app, db, slug);
    await db.query(
      `UPDATE shop SET currency = 'AED', taxInclusive = 1, published = 1, timezone = 'Asia/Dubai', countryCode = 'AE' WHERE id = ?`,
      [shop.shopId],
    );
    await db.query(
      `UPDATE taxclass SET rate = 5 WHERE shopId = ? AND isDefault = 1`,
      [shop.shopId],
    );
    const always = { open: '00:00', close: '23:30', closed: false };
    await db.query(
      `UPDATE outlet SET businessHours = ? WHERE id = ? AND shopId = ?`,
      [
        JSON.stringify(
          Object.fromEntries(
            ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].map((d) => [
              d,
              always,
            ]),
          ),
        ),
        shop.outletId,
        shop.shopId,
      ],
    );
    await ok('put', '/pos/settings', {
      mode: 'restaurant',
      serviceChargePercent: 10,
      cashierMaxDiscountPercent: 15,
      cashierRefunds: true,
      guestOrders: 'direct',
      bookingOn: true,
      bookingAuto: true,
    });

    const barId = (await ok('post', '/collections', { name: 'Drinks' })).id;
    const make = async (
      name: string,
      price: number,
      stock: number | null = null,
      extra: object = {},
    ): Promise<Dish> => {
      const id = await addProduct(app, shop.token, name, aed(price), {
        trackInventory: stock !== null,
        ...extra,
      });
      if (stock !== null) {
        await ok('patch', '/products/stock/bulk-adjust', {
          outletId: shop.outletId,
          adjustments: [{ productId: id, delta: stock }],
        });
        stockAtStart.set(`${name}|`, stock);
      }
      return { name, price, id };
    };
    const drink = async (
      name: string,
      price: number,
      stock: number | null = null,
    ) => {
      const d = await make(name, price, stock, { collectionIds: [barId] });
      d.bar = true;
      drinks.push(d);
      return d;
    };
    food.push(
      await make('Soup', 2375),
      await make('Salad', 3150),
      await make('Fries', 1425, 900),
      await make('Cake', 2765, 400),
    );
    const pasta = await make('Pasta', 5235, 700);
    const steak = await make('Steak', 11890, 500);
    food.push(pasta, steak);
    await drink('Water', 635, 1500);
    const cola = await drink('Cola', 1195, 1200);
    const lemonade = await drink('Lemonade', 1840);
    await drink('Coffee', 1310);

    // A dish with sizes, each with its own stock.
    const pizza = await make('Pizza', 4870, null, { trackInventory: true });
    await ok('put', `/products/${pizza.id}/options`, {
      options: [{ name: 'Size', values: ['Small', 'Large'] }],
    });
    const sizes = (await ok('get', `/products/${pizza.id}`)).variants as {
      id: number;
      label: string;
    }[];
    for (const v of sizes) {
      await ok('patch', '/products/stock/bulk-adjust', {
        outletId: shop.outletId,
        adjustments: [{ productId: pizza.id, variantId: v.id, delta: 300 }],
      });
      stockAtStart.set(`Pizza|${v.label}`, 300);
      food.push({ ...pizza, variantId: v.id, label: v.label });
    }
    // A dish made from a recipe.
    const ingredient = async (name: string, stock: number) => {
      const { id } = await ok('post', '/shop/ingredients', {
        name,
        unit: 'pieces',
      });
      await ok('post', '/products/stock/adjust', {
        ingredientId: id,
        outletId: shop.outletId,
        delta: stock,
        reason: 'received',
      });
      stockAtStart.set(`${name}|`, stock);
      return id as number;
    };
    const fish = await ingredient('Fillet', 300);
    const lemon = await ingredient('Lemon', 900);
    food.push(
      await make('Sea bass', 8995, null, {
        trackInventory: true,
        usesIngredients: true,
        ingredients: [
          { ingredientId: fish, quantityPerUnit: 1 },
          { ingredientId: lemon, quantityPerUnit: 2 },
        ],
      }),
    );
    // Less than the evening wants: the till warns, and the cashier sells it anyway.
    special = await make('Dish of the day', 6645, 12);
    food.push(special);

    // A set menu that asks two questions.
    setMenu = await make('Set menu', 9950);
    const main = (
      await ok('post', '/pos/choices', {
        name: 'Main',
        minPick: 1,
        maxPick: 1,
        choices: [
          { productId: pasta.id, extraPrice: 0 },
          { productId: steak.id, extraPrice: 24.95 },
        ],
        productIds: [setMenu.id],
      })
    ).find((g: any) => g.name === 'Main');
    const glass = (
      await ok('post', '/pos/choices', {
        name: 'Drink',
        minPick: 1,
        maxPick: 1,
        choices: [
          { productId: cola.id, extraPrice: 0 },
          { productId: lemonade.id, extraPrice: 3.15 },
          { name: 'Tap water', extraPrice: 0 },
        ],
        productIds: [setMenu.id],
      })
    ).find((g: any) => g.name === 'Drink');
    const mains: Sold[] = [
      { name: 'Pasta', price: 0 },
      { name: 'Steak', price: 2495 },
    ];
    const glasses: Sold[] = [
      { name: 'Cola', price: 0 },
      { name: 'Lemonade', price: 315 },
      { name: 'Tap water', price: 0 },
    ];
    setMenu.answer = () => {
      const [a, b] = [between(0, 1), between(0, 2)];
      return {
        picks: [
          { id: main.choices[a].id, quantity: 1 },
          { id: glass.choices[b].id, quantity: 1 },
        ],
        with: [mains[a], glasses[b]],
      };
    };
    food.push(setMenu);

    const stations = await ok('put', '/pos/stations', {
      stations: [
        { name: 'Kitchen', takesRest: true, collectionIds: [] },
        { name: 'Bar', takesRest: false, collectionIds: [barId] },
      ],
    });
    [kitchen, bar] = stations.map((s: any) => s.id);

    const plan = await ok('put', '/pos/plan', {
      outletId: shop.outletId,
      floors: ['Inside', 'Garden'].map((name, f) => ({
        name,
        tables: Array.from({ length: 15 }, (_, i) => ({
          name: `${f * 15 + i + 1}`,
          seats: [2, 4, 4, 6][i % 4],
          shape: i % 2 ? 'round' : 'square',
          x: (i % 6) * 2,
          y: Math.floor(i / 6) * 2,
          w: 2,
          h: 2,
        })),
      })),
    });
    const codes = await ok('post', '/pos/codes', { outletId: shop.outletId });
    tables = plan.floors.flatMap((f: any) =>
      f.tables.map((t: any) => ({
        id: t.id,
        code: new URL(
          codes.tables.find((c: any) => c.id === t.id).url,
        ).searchParams.get('token')!,
      })),
    );
    expect(tables).toHaveLength(30);

    const hire = async (role: 'waiter' | 'cashier' | 'kitchen', n: number) => {
      const out: Person[] = [];
      for (let i = 1; i <= n; i++)
        out.push(
          new Person(
            `${role} ${i}`,
            await createStaffToken(
              app,
              shop.token,
              `eve${i}`,
              role,
              shop.outletId,
            ),
          ),
        );
      return out;
    };
    waiters = await hire('waiter', 6);
    cashiers = await hire('cashier', 2);
    cooks = (await hire('kitchen', 2)).map((person, i) => ({
      person,
      station: [kitchen, bar][i],
    }));

    books = booksOf(app, db, {
      shopId: shop.shopId,
      adminToken: shop.token,
    });
    if (WITH_BOOKS) {
      await books.flag();
      await books.start(dubaiDay(), { tills: aed(FLOAT[0] + FLOAT[1]) });
    }

    // The first till is there from the start.
    await ok('get', `/pos/tills?outletId=${shop.outletId}`);
    await ok('post', '/pos/tills', { outletId: shop.outletId, name: 'Till 2' });
    const list = await ok('get', `/pos/tills?outletId=${shop.outletId}`);
    tills = [];
    for (const [i, t] of list.entries()) {
      const after = await ok(
        'post',
        '/pos/shifts',
        { key: newKey('open'), tillId: t.id, openingCash: aed(FLOAT[i]) },
        cashiers[i].token,
      );
      tills.push({
        id: t.id,
        shift: after.find((x: any) => x.id === t.id).shift.id,
        paper: new Map(),
      });
    }
    expect(tills).toHaveLength(2);

    gifts = [];
    for (const value of [30000, 12345, 50000]) {
      const g = await ok('post', '/gift-cards', { initialValue: aed(value) });
      gifts.push({ id: g.id, code: g.code, left: value, first: value });
    }
    people = [];
    for (const value of [20000, 7575]) {
      const c = await db.execute(
        `INSERT INTO customer (shopId, name, phone) VALUES (?, ?, ?)`,
        [
          shop.shopId,
          `Regular ${value}`,
          `+97150${String(run + value).slice(-7)}`,
        ],
      );
      const id = c.insertId;
      await ok('post', `/customers/${id}/store-credit/adjustments`, {
        direction: 'grant',
        amount: String(aed(value)),
        currency: 'AED',
        reason: 'Evening test',
      });
      people.push({ id, left: value, first: value });
    }
  });
  afterAll(() => app.close());

  // --------------------------------------------------------------- what people do
  const makeAdd = (dish: Dish, quantity: number) => {
    const line = newKey('line');
    const a = dish.answer?.();
    return {
      step: {
        key: newKey('step'),
        type: 'add',
        line,
        productId: dish.id,
        variantId: dish.variantId,
        quantity,
        picks: a?.picks,
        course: dish.bar ? null : pick([null, 1, 2]),
      },
      paper: (bill: PaperBill) =>
        bill.line(line, [dish, ...(a?.with ?? [])], quantity),
    };
  };
  const makeChange = (line: string, by: number) => ({
    step: { key: newKey('step'), type: 'change', line, by },
    paper: (bill: PaperBill) => bill.change(line, by),
  });
  type Act = { step: object & { key: string }; paper: (b: PaperBill) => void };

  // Sends what somebody typed, and writes down only what the server took.
  const apply = async (who: Person, bill: PaperBill, acts: Act[]) => {
    const all = await shaky(
      `/pos/tabs/${bill.key}/steps`,
      { outletId: shop.outletId, steps: acts.map((a) => a.step) },
      who.token,
    );
    const said = all.filter((r) => r.status < 300);
    if (!said.length)
      throw new Error(`steps: ${all[0].status} ${JSON.stringify(all[0].body)}`);
    for (const a of acts) {
      const taken = said.some(
        (r) => !r.body.refused.some((x: any) => x.key === a.step.key),
      );
      if (taken) a.paper(bill);
      else note('items refused because the bill was being paid');
    }
  };
  const someDishes = (guests: number) => {
    const acts = Array.from({ length: between(1, Math.min(4, guests)) }, () =>
      makeAdd(
        chance(0.55) ? pick(food) : pick(drinks),
        chance(0.75) ? 1 : between(2, 3),
      ),
    );
    return acts;
  };

  // The waiter whose phone loses its connection keeps typing. Everything waits.
  const waiting: { bill: PaperBill; acts: Act[] }[] = [];
  const offline = (w: Person) =>
    w === waiters[LATE_WAITER.who] &&
    now() >= LATE_WAITER.from &&
    now() < LATE_WAITER.to;
  const type = async (w: Person, bill: PaperBill, acts: Act[]) => {
    if (offline(w)) {
      waiting.push({ bill, acts });
      note('items typed while the waiter was offline', acts.length);
      return;
    }
    await apply(w, bill, acts);
  };
  const online = (w: Person) =>
    offline(w) ? until(LATE_WAITER.to + 0.5) : Promise.resolve();

  const freeTables: number[] = [];
  const inLine: (() => void)[] = [];
  const takeTable = async (): Promise<number> => {
    while (!freeTables.length) await new Promise<void>((r) => inLine.push(r));
    return freeTables.splice(between(0, freeTables.length - 1), 1)[0];
  };
  const giveTable = (i: number) => {
    freeTables.push(i);
    inLine.shift()?.();
  };

  const guestOrder = async (table: number, bill: PaperBill) => {
    const dishes = Array.from({ length: between(1, 3) }, () => ({
      dish: chance(0.4) ? pick(drinks) : pick(food),
      quantity: between(1, 2),
    }));
    const items = dishes.map(({ dish, quantity }) => ({
      dish,
      quantity,
      answer: dish.answer?.(),
    }));
    const each = (i: (typeof items)[number]): Sold[] => [
      i.dish,
      ...(i.answer?.with ?? []),
    ];
    const total = items.reduce(
      (n, i) => n + i.quantity * each(i).reduce((m, s) => m + s.price, 0),
      0,
    );
    const answers = await shaky(
      `/public/${slug}/table/orders?token=${tables[table].code}`,
      {
        key: newKey('guest'),
        items: items.map((i) => ({
          productId: i.dish.id,
          variantId: i.dish.variantId,
          quantity: i.quantity,
          picks: i.answer?.picks,
        })),
        expectedTotal: aed(total),
      },
      null,
    );
    const said = good(answers);
    if (answers[0].body.code === 'guest_menu_changed') {
      // The dish of the day is gone; the phone shows the menu again.
      note('guest orders refused: sold out');
      return;
    }
    if (!said)
      throw new Error(
        `guest: ${answers[0].status} ${JSON.stringify(answers[0].body)}`,
      );
    if (!answers.some((r) => r.body.status === 'accepted'))
      throw new Error(`guest order is ${said.body.status}`);
    for (const i of items) bill.put(each(i), i.quantity);
    note('orders by code from a table');
  };

  // ------------------------------------------------------------------- at the till
  const tillOffline = (i: number) =>
    i === LATE_TILL.who && now() >= LATE_TILL.from && now() < LATE_TILL.to;
  let lostPayment = false;

  // Takes the money for one bill, in one to three parts.
  const takePayment = async (till: number, bill: PaperBill) => {
    const who = cashiers[till];
    const { shift } = tills[till];
    if (tillOffline(till)) await until(LATE_TILL.to + 0.5);
    const person =
      chance(0.12) && !bill.paid.length
        ? people.find((p) => p.left > 0)
        : undefined;
    if (person)
      await apply(who, bill, [
        {
          step: {
            key: newKey('step'),
            type: 'customer',
            customerId: person.id,
          } as Act['step'],
          paper: () => undefined,
        },
      ]);
    if (chance(0.15)) {
      const percent = pick([5, 10, 12.5]);
      await apply(who, bill, [
        {
          step: {
            key: newKey('step'),
            type: 'discount',
            discountKind: 'percent',
            discountValue: percent,
            text: 'Regular guest',
          } as Act['step'],
          paper: (b) => (b.discount = percent),
        },
      ]);
      note('discounts');
    }
    let parts = chance(0.25) ? between(2, 3) : 1;
    let mistake = chance(0.06);
    let sellAnyway = false;
    const used = new Set<string>();
    for (let tries = 0; ; tries++) {
      if (tries > 40) {
        const tab = await ok('get', `/pos/tabs/${bill.key}`);
        throw new Error(
          `the paper and the till do not agree: ${JSON.stringify([
            [...bill.items],
            bill.discount,
            bill.sums(),
            bill.paid,
            tab,
          ])}`,
        );
      }
      const { total } = bill.sums();
      const due = total - bill.paid.reduce((n, p) => n + p.amount, 0);
      if (due === 0) break;
      let amount = parts > 1 && due > 500 ? between(100, due - 100) : due;
      let method = pick([
        'cash',
        'cash',
        'card_terminal',
        'card_terminal',
        'bank_transfer',
      ]);
      const card = pick(gifts);
      if (chance(0.15) && card.left > 0 && !used.has('gift_card')) {
        // Somebody at the other till may just have emptied it.
        const seen = await send(
          'post',
          '/pos/gift-card',
          { code: card.code },
          who.token,
        );
        const holds = seen.status < 300 ? fils(seen.body.balance) : 0;
        if (holds > 0) {
          method = 'gift_card';
          amount = Math.min(amount, holds);
        }
      } else if (person && person.left > 0 && !used.has('store_credit')) {
        const ways = await ok(
          'get',
          `/pos/tabs/${bill.key}/ways`,
          undefined,
          who.token,
        );
        if (fils(ways.storeCredit ?? 0) > 0) {
          method = 'store_credit';
          amount = Math.min(amount, fils(ways.storeCredit));
        }
      }
      const body = {
        key: newKey('pay'),
        shiftId: shift,
        method,
        amount: aed(amount),
        expectedDue: aed(due),
        ...(method === 'cash' && {
          tendered: aed(Math.ceil(amount / 5000) * 5000),
        }),
        ...(method === 'gift_card' && { giftCode: card.code }),
        ...(sellAnyway && { sellAnyway }),
      };
      const path = `/pos/tabs/${bill.key}/payments`;
      let answers: Response[];
      if (
        till === LATE_TILL.who &&
        now() >= LATE_TILL.from - 4 &&
        !lostPayment
      ) {
        // The connection breaks right after the payment was sent. The till does not
        // know if it arrived, and asks again when it is back, with the same key.
        lostPayment = true;
        await send('post', path, body, who.token);
        note('payments whose answer was lost when the till went offline');
        await until(LATE_TILL.to + 0.5);
        answers = [await send('post', path, body, who.token)];
      } else answers = await shaky(path, body, who.token);
      const said = good(answers);
      if (!said) {
        const { code } = answers[0].body;
        if (code === 'pos_stock') {
          sellAnyway = true;
          note('stock warnings answered with "sell anyway"');
        } else if (
          ![
            'pos_total_changed',
            'pos_card_low',
            'pos_card_wrong',
            'pos_credit_low',
          ].includes(code)
        )
          throw new Error(
            `pay: ${answers[0].status} ${JSON.stringify(answers[0].body)} ${JSON.stringify(body)}`,
          );
        else note(`payments refused: ${code}`);
        // A friend is still typing on this bill.
        await sleep(30);
        continue;
      }
      note('payments');
      note(`paid with ${method}`);
      if (mistake && amount < due) {
        // Typed on the wrong button: taken off again, and nothing of it may stay.
        mistake = false;
        const off = await shaky(
          `${path}/${body.key}/remove`,
          { reason: 'Wrong button' },
          who.token,
        );
        if (!good(off)) throw new Error(JSON.stringify(off[0].body));
        note('payments taken off again');
        continue;
      }
      if (['gift_card', 'store_credit'].includes(method)) used.add(method);
      if (method === 'gift_card') card.left -= amount;
      if (method === 'store_credit') person!.left -= amount;
      bill.paid.push({ method, amount });
      inTill(till, `taken ${method}`, amount);
      parts--;
    }
  };

  const refund = async (till: number, bill: PaperBill) => {
    const who = cashiers[till];
    if (tillOffline(till)) await until(LATE_TILL.to + 0.5);
    const sale = await ok(
      'get',
      `/pos/sales/${bill.key}`,
      undefined,
      who.token,
    );
    const line = pick(
      (sale.lines as any[]).filter(
        (l) => l.quantity > l.returned && Number(l.unitPrice) > 0,
      ),
    );
    if (!line) return;
    const restock = chance(0.5);
    const method = pick(['cash', 'card_terminal']);
    const answers = await shaky(
      `/pos/sales/${bill.key}/refund`,
      {
        key: newKey('refund'),
        items: [{ orderItemId: line.id, quantity: 1 }],
        reason: 'wrong_item',
        method,
        shiftId: tills[till].shift,
        restock,
      },
      who.token,
    );
    const said = good(answers);
    if (!said)
      throw new Error(`refund: ${JSON.stringify(answers.map((a) => a.body))}`);
    const back = fils(said.body.amount);
    inTill(till, `refunded ${method}`, back);
    let all = back;
    for (const p of said.body.also as { method: string; amount: string }[]) {
      inTill(till, `refunded ${p.method}`, fils(p.amount));
      all += fils(p.amount);
    }
    refunds.push({ key: bill.key, amount: all });
    if (restock) {
      const what = `${line.name}|${line.variantLabel ?? ''}`;
      restocked.set(what, (restocked.get(what) ?? 0) + 1);
    }
    note('refunds');
  };

  const cashMove = async (till: number) => {
    const direction = pick(['in', 'out'] as const);
    const amount = between(500, 9999);
    const answers = await shaky(
      `/pos/shifts/${tills[till].shift}/moves`,
      {
        key: newKey('move'),
        direction,
        amount: aed(amount),
        reason: direction === 'in' ? 'More coins' : 'Ice from next door',
      },
      cashiers[till].token,
    );
    if (!good(answers)) throw new Error(JSON.stringify(answers[0].body));
    inTill(till, `moved ${direction}`, amount);
    note('cash put in or taken out');
  };

  // ------------------------------------------------------------------ one table
  let seq = 0;
  const party = async (arrives: number, bookingId?: number) => {
    await until(arrives);
    const w = waiters[seq++ % waiters.length];
    const guests = between(1, 6);
    let table = await takeTable();
    const beside: number[] = [];
    const open = async (at: number, booking?: number) => {
      await online(w);
      const key = newKey('tab');
      const path = booking
        ? `/pos/bookings/${booking}/seat`
        : `/pos/tables/${tables[at].id}/open`;
      const answers = await shaky(
        path,
        booking ? { key, tableId: tables[at].id } : { key, guests },
        booking ? shop.token : w.token,
      );
      const said = good(answers);
      if (!said) throw new Error(`open: ${JSON.stringify(answers[0].body)}`);
      const bill = new PaperBill(said.body.key);
      if (bill.key !== key) throw new Error('somebody else is at this table');
      bills.push(bill);
      return bill;
    };
    const bill = await w.do(() => open(table, bookingId));
    note(bookingId ? 'booked tables seated' : 'tables seated');
    await w.do(() => type(w, bill, someDishes(guests)));

    // A friend at the table orders by code while two waiters type on the same bill.
    const together: Promise<unknown>[] = [];
    if (chance(0.45)) together.push(guestOrder(table, bill));
    if (chance(0.35)) {
      const other = pick(waiters.filter((x) => x !== w));
      together.push(
        other.do(() => type(other, bill, [makeAdd(pick(drinks), 1)])),
      );
      note('two waiters on one bill');
    }
    together.push(w.do(() => type(w, bill, someDishes(guests))));
    await Promise.all(together);

    const toKitchen = async () => {
      await online(w);
      const answers = await shaky(`/pos/tabs/${bill.key}/send`, {}, w.token);
      if (!good(answers))
        throw new Error(`send: ${JSON.stringify(answers[0].body)}`);
    };
    await w.do(toKitchen);
    await pause(between(4, 9));
    if (chance(0.5))
      await w.do(async () => {
        await online(w);
        await ok(
          'post',
          `/pos/tabs/${bill.key}/course`,
          { course: 2 },
          w.token,
        );
      });
    // Somebody changes their mind after the kitchen has it.
    if (chance(0.35) && bill.lines.size) {
      const line = pick([...bill.lines.keys()]);
      const by = chance(0.6) ? -1 : 1;
      await w.do(() => type(w, bill, [makeChange(line, by)]));
      note(by < 0 ? 'items taken off after sending' : 'one more of the same');
    }
    if (chance(0.12) && freeTables.length) {
      const to = await takeTable();
      await w.do(async () => {
        await online(w);
        const res = await send(
          'put',
          `/pos/tabs/${bill.key}/tables`,
          { tableIds: [tables[to].id] },
          w.token,
        );
        if (res.status >= 300) throw new Error(JSON.stringify(res.body));
      });
      giveTable(table);
      table = to;
      note('moved to another table');
    }
    // Friends sit next to them and come onto the same bill.
    if (chance(0.1) && freeTables.length) {
      const next = await takeTable();
      const second = await w.do(() => open(next));
      await w.do(async () => {
        await online(w);
        await apply(w, second, someDishes(2));
        const answers = await shaky(
          `/pos/tabs/${bill.key}/join`,
          { from: second.key },
          w.token,
        );
        if (!good(answers))
          throw new Error(`join: ${JSON.stringify(answers[0].body)}`);
      });
      for (const [k, l] of second.lines) bill.line(k, l.each, l.quantity);
      bills.splice(bills.indexOf(second), 1);
      thrownAway.push(second.key);
      // One bill at two tables now.
      beside.push(next);
      note('bills joined');
    }
    if (chance(0.5)) {
      await pause(between(6, 14));
      await w.do(() => type(w, bill, someDishes(guests)));
      if (chance(0.4)) await guestOrder(table, bill);
      await w.do(toKitchen);
    }
    await pause(between(8, 20));

    // What was typed without a connection has to arrive before the bill is asked for.
    await online(w);
    await w.do(() => flush());
    if (!bill.items.size)
      await w.do(() => apply(w, bill, [makeAdd(pick(drinks), 1)]));

    const toPay = [bill];
    const whole = [...bill.lines].filter(([, l]) => l.quantity > 0);
    if (chance(0.15) && whole.length > 1) {
      const [line, l] = pick(whole);
      const quantity = between(1, l.quantity);
      const second = new PaperBill(newKey('split'));
      const answers = await w.do(() =>
        shaky(
          `/pos/tabs/${bill.key}/split`,
          { key: second.key, lines: [{ line, quantity }] },
          w.token,
        ),
      );
      if (!good(answers))
        throw new Error(`split: ${JSON.stringify(answers[0].body)}`);
      bill.change(line, -quantity);
      second.put(l.each, quantity);
      bills.push(second);
      toPay.push(second);
      note('bills split');
    }
    // While one bill is being paid, another waiter still tries to add a coffee.
    const late = chance(0.2)
      ? (async () => {
          const other = pick(waiters.filter((x) => x !== w && !offline(x)));
          await other.do(() => apply(other, bill, [makeAdd(drinks[3], 1)]));
        })()
      : null;
    late?.catch(() => undefined);
    await Promise.all(
      toPay.map((b) => {
        const till = between(0, 1);
        return cashiers[till].do(async () => {
          await takePayment(till, b);
          if (chance(0.12)) await refund(till, b);
        });
      }),
    );
    await late;
    [table, ...beside].forEach(giveTable);
  };

  // The guests of the waiter who loses the connection: ordered before it, during it (also
  // by somebody else), and paid after it.
  const throughTheBreak = async () => {
    const w = waiters[LATE_WAITER.who];
    await until(LATE_WAITER.from - 6);
    const table = await takeTable();
    const key = newKey('tab');
    await w.do(() =>
      ok('post', `/pos/tables/${tables[table].id}/open`, { key }, w.token),
    );
    const bill = new PaperBill(key);
    bills.push(bill);
    await w.do(() => apply(w, bill, someDishes(4)));
    await until(LATE_WAITER.from + 3);
    waiting.push({ bill, acts: someDishes(4) });
    note('orders typed while the waiter was offline');
    await waiters[0].do(() => apply(waiters[0], bill, [makeAdd(drinks[0], 2)]));
    await until(LATE_WAITER.to + 1);
    await w.do(() => flush());
    await cashiers[0].do(() => takePayment(0, bill));
    giveTable(table);
  };

  let flushing: Promise<void> | null = null;
  const flush = async () => {
    if (!waiting.length) return;
    flushing ??= (async () => {
      const list = waiting.splice(0);
      for (const { bill, acts } of list) {
        await apply(waiters[LATE_WAITER.who], bill, acts);
        // The phone did not hear the answer, and sends the list once more.
        await ok(
          'post',
          `/pos/tabs/${bill.key}/steps`,
          { outletId: shop.outletId, steps: acts.map((a) => a.step) },
          waiters[LATE_WAITER.who].token,
        );
      }
      flushing = null;
    })();
    await flushing;
  };

  // Somebody buys at the counter.
  const counterSale = async (at: number) => {
    await until(at);
    const till = between(0, 1);
    await cashiers[till].do(async () => {
      const bill = new PaperBill(newKey('counter'), 0);
      const acts = someDishes(2);
      // Without a connection the till keeps what was tapped and sends it later.
      if (tillOffline(till)) {
        note('items tapped while the till was offline', acts.length);
        await until(LATE_TILL.to + 0.5);
      }
      await apply(cashiers[till], bill, acts);
      bills.push(bill);
      await takePayment(till, bill);
      note('counter sales');
      if (chance(0.1)) await refund(till, bill);
      if (chance(0.15)) await cashMove(till);
    });
  };

  let evening = true;
  const cook = async ({ person, station }: (typeof cooks)[number]) => {
    const kind = station === kitchen ? 'kitchen' : 'bar';
    for (let last = false; ;) {
      const board = await ok(
        'get',
        `/pos/kitchen?outletId=${shop.outletId}&stationId=${station}`,
        undefined,
        person.token,
      );
      const items = (board.tickets as any[]).flatMap((t) => t.items as any[]);
      const changed = items.filter((i) => i.changed).map((i) => i.id);
      if (changed.length)
        await ok(
          'post',
          '/pos/kitchen/seen',
          { outletId: shop.outletId, ids: changed },
          person.token,
        );
      const cooking = items
        .filter((i) => i.quantity > 0 && !i.readyAt && (last || chance(0.5)))
        .map((i) => i.id)
        .slice(0, 300);
      if (cooking.length) {
        await ok(
          'post',
          '/pos/kitchen/ready',
          { outletId: shop.outletId, ids: cooking, ready: true },
          person.token,
        );
        note(`made in the ${kind}`, cooking.length);
      }
      if (last && !items.length) return;
      last = !evening;
      await pause(1.5);
    }
  };
  const runner = async (done: () => boolean) => {
    for (;;) {
      const end = done();
      const ready = await ok(
        'get',
        `/pos/ready?outletId=${shop.outletId}`,
        undefined,
        waiters[0].token,
      );
      const ids = (ready as any[]).flatMap((t) =>
        t.items.map((i: any) => i.id),
      );
      if (ids.length)
        await ok(
          'post',
          '/pos/ready/served',
          { outletId: shop.outletId, ids: ids.slice(0, 300) },
          waiters[0].token,
        );
      else if (end) return;
      await pause(2);
    }
  };

  // Tonight on the phone, tomorrow on the website.
  const bookingsMade: { id?: number; when: string }[] = [];
  const bookOnline = async (at: number, day: string) => {
    await until(at);
    const guests = between(1, 6);
    const { times } = await ok(
      'get',
      `/public/${slug}/booking/times?outletId=${shop.outletId}&day=${day}&guests=${guests}`,
      undefined,
      null,
    );
    // Everybody wants the same hour.
    const startsAt = pick((times as string[]).slice(0, 4));
    if (!startsAt) return note('bookings refused: full');
    const answers = await shaky(
      `/public/${slug}/booking`,
      {
        key: newKey('book'),
        outletId: shop.outletId,
        startsAt,
        guests,
        name: 'Guest online',
        phone: `05${String(Math.random()).slice(2, 10)}`,
      },
      null,
    );
    if (good(answers)) {
      bookingsMade.push({ when: startsAt });
      note('bookings made online');
    } else if (answers[0].body.code === 'booking_taken')
      note('bookings refused: just taken');
    else throw new Error(`booking: ${JSON.stringify(answers[0].body)}`);
  };

  it('plays the evening', async () => {
    freeTables.push(...tables.map((_, i) => i));
    const tomorrow = addDays(todayIn('Asia/Dubai'), 1);
    // Taken on the phone before opening: these guests come tonight.
    const phoned: number[] = [];
    for (let i = 0; i < 10; i++) {
      const b = await ok('post', '/pos/bookings', {
        key: newKey('phone'),
        outletId: shop.outletId,
        day: tomorrow,
        time: `${String(10 + i).padStart(2, '0')}:00`,
        guests: 2,
        name: `Booked ${i}`,
      });
      phoned.push(b.id);
    }
    start = Date.now();
    const kitchens = cooks.map(cook);
    let cooked = false;
    const running = runner(() => cooked);
    // Two waves, as evenings have.
    const arrivals = Array.from({ length: PARTIES }, (_, i) =>
      Math.min(MINUTES - 45, (i / PARTIES) * (MINUTES - 45) + rnd() * 4),
    );
    const failed: string[] = [];
    // Far more often than in real life, where the job comes by every 20 seconds.
    const posting = (async () => {
      while (WITH_BOOKS && evening) {
        await books.run();
        note('times the books were posted meanwhile');
        await sleep(500);
      }
    })();
    await Promise.all(
      [
        ...arrivals.map((at, i) =>
          party(at, i % 8 === 3 ? phoned[(i - 3) / 8] : undefined),
        ),
        ...Array.from({ length: COUNTER_SALES }, (_, i) =>
          counterSale((i / COUNTER_SALES) * (MINUTES - 5) + rnd() * 4),
        ),
        ...Array.from({ length: 40 }, (_, i) =>
          bookOnline((Math.floor(i / 4) * MINUTES) / 10, tomorrow),
        ),
        throughTheBreak(),
        until(LATE_WAITER.to + 0.6).then(() => flush()),
      ].map((p) => p.catch((e: Error) => failed.push(e.message))),
    );
    evening = false;
    expect(failed).toEqual([]);
    await posting;
    await Promise.all(kitchens);
    cooked = true;
    await running;
    note('simulated minutes', Math.round(now()));
    expect(Object.keys(count).filter((k) => k.startsWith('SERVER'))).toEqual(
      [],
    );
    expect(waiting).toEqual([]);
    // The connection of one till really broke in the middle of a payment.
    expect(lostPayment).toBe(true);
  });

  // ------------------------------------------------------------------- the count
  it('has every item of every table on exactly one order, and nothing else', async () => {
    const rows = await db.query<any[]>(
      `SELECT t.clientKey, t.status, o.id AS orderId, o.total, o.paymentStatus, o.discountAmount, o.taxAmount
         FROM postab t LEFT JOIN \`order\` o ON o.posTabId = t.id AND o.shopId = t.shopId WHERE t.shopId = ?`,
      [shop.shopId],
    );
    expect(rows.filter((r) => ['open', 'closing'].includes(r.status))).toEqual(
      [],
    );
    expect(
      rows
        .filter((r) => r.status === 'cancelled')
        .map((r) => r.clientKey)
        .sort(),
    ).toEqual([...thrownAway].sort());
    const paid = rows.filter((r) => r.status === 'paid');
    expect(paid.map((r) => r.clientKey).sort()).toEqual(
      bills.map((b) => b.key).sort(),
    );
    const orders = await db.query<any[]>(
      `SELECT COUNT(*) AS n FROM \`order\` WHERE shopId = ?`,
      [shop.shopId],
    );
    expect(Number(orders[0].n)).toBe(bills.length);
    const items = await db.query<any[]>(
      `SELECT o.posTabId, t.clientKey, i.productName, i.variantLabel, i.priceAtPurchase, i.quantity
         FROM orderitem i JOIN \`order\` o ON o.id = i.orderId JOIN postab t ON t.id = o.posTabId WHERE o.shopId = ?`,
      [shop.shopId],
    );
    const wrong: unknown[] = [];
    for (const bill of bills) {
      const order = paid.find((r) => r.clientKey === bill.key);
      const got = new Map<string, number>();
      let service = 0;
      for (const i of items.filter((x) => x.clientKey === bill.key)) {
        const s = sign({
          name: i.productName,
          label: i.variantLabel ?? undefined,
          price: fils(i.priceAtPurchase),
        });
        if (i.productName.startsWith('Service charge'))
          service += fils(i.priceAtPurchase);
        else got.set(s, (got.get(s) ?? 0) + i.quantity);
      }
      const want = bill.sums();
      const list = (m: Map<string, number>) => JSON.stringify([...m].sort());
      const tax = Math.round((want.total * 5) / 105);
      if (
        list(got) !== list(bill.items) ||
        service !== want.service ||
        fils(order.total) !== want.total ||
        fils(order.discountAmount) !== want.off ||
        Math.abs(fils(order.taxAmount) - tax) > 1
      )
        wrong.push({
          key: bill.key,
          got: [...got],
          paper: [...bill.items],
          order: [order.total, order.discountAmount, order.taxAmount, service],
          want: { ...want, tax },
        });
      if (bill.paid.reduce((n, p) => n + p.amount, 0) !== want.total)
        wrong.push({ key: bill.key, paid: bill.paid, want });
    }
    expect(wrong).toEqual([]);
  });

  it('agrees on the money, per till, for the day and with the drawer', async () => {
    const on = (i: number, what: string) => tills[i].paper.get(what) ?? 0;
    const WAYS = [
      'cash',
      'card_terminal',
      'bank_transfer',
      'gift_card',
      'store_credit',
    ];
    for (const [i, till] of tills.entries()) {
      const drawer =
        FLOAT[i] +
        on(i, 'taken cash') -
        on(i, 'refunded cash') +
        on(i, 'moved in') -
        on(i, 'moved out');
      const counts = WAYS.slice(0, 3).map((method) => ({
        method,
        counted: aed(
          method === 'cash'
            ? drawer
            : Math.max(
                0,
                on(i, `taken ${method}`) - on(i, `refunded ${method}`),
              ),
        ),
      }));
      await ok(
        'post',
        `/pos/shifts/${till.shift}/close`,
        { counts },
        cashiers[i].token,
      );
      const report = await ok('get', `/pos/shifts/${till.shift}`);
      for (const method of WAYS) {
        const line = report.methods.find((m: any) => m.method === method);
        expect([
          method,
          fils(line?.taken ?? 0),
          fils(line?.refunded ?? 0),
        ]).toEqual([
          method,
          on(i, `taken ${method}`),
          on(i, `refunded ${method}`),
        ]);
      }
      const cash = report.methods.find((m: any) => m.method === 'cash');
      expect([fils(cash.counted), fils(cash.difference)]).toEqual([drawer, 0]);
      note(`drawer of till ${i + 1} in fils`, drawer);
    }
    const day = await ok('get', `/pos/day?outletId=${shop.outletId}`);
    const sum = day.sums[0];
    const sold = bills.reduce((n, b) => n + b.sums().total, 0);
    expect(sum.sales.count).toBe(bills.length);
    expect(fils(sum.sales.total)).toBe(sold);
    expect(fils(sum.refunds.total)).toBe(
      refunds.reduce((n, r) => n + r.amount, 0),
    );
    expect(sum.refunds.count).toBe(refunds.length);
    const taken = sum.methods.reduce(
      (n: number, m: any) => n + fils(m.taken),
      0,
    );
    expect(taken).toBe(sold);
    note('sales in fils', sold);
  });

  it('agrees on gift cards and store credit', async () => {
    const back = async (method: string, column: string, id: number) => {
      const rows = await db.query<any[]>(
        method === 'gift_card'
          ? `SELECT COALESCE(SUM(p.amount), 0) AS b FROM pospayment p JOIN pospayment g ON g.tabId = p.tabId AND g.kind = 'payment' AND g.removedAt IS NULL AND g.giftCardId = ?
              WHERE p.shopId = ? AND p.kind = 'refund' AND p.method = 'gift_card'`
          : `SELECT COALESCE(SUM(p.amount), 0) AS b FROM pospayment p JOIN postab t ON t.id = p.tabId AND t.customerId = ?
              WHERE p.shopId = ? AND p.kind = 'refund' AND p.method = 'store_credit'`,
        [id, shop.shopId],
      );
      return fils(rows[0].b);
    };
    for (const g of gifts) {
      const [row] = await db.query<any[]>(
        `SELECT remainingBalance AS b FROM giftcard WHERE id = ?`,
        [g.id],
      );
      expect(fils(row.b)).toBe(
        g.left + (await back('gift_card', 'giftCardId', g.id)),
      );
    }
    for (const p of people) {
      const [row] = await db.query<any[]>(
        `SELECT COALESCE(SUM(amount), 0) AS b FROM storecreditentry WHERE customerId = ? AND shopId = ?`,
        [p.id, shop.shopId],
      );
      expect(fils(row.b)).toBe(
        p.left + (await back('store_credit', 'customerId', p.id)),
      );
    }
  });

  it('has the same evening in the books', async () => {
    if (!WITH_BOOKS) return;
    await books.run();
    expect(await books.problems()).toEqual([]);
    const has = await books.balances();
    const of = (...roles: string[]) =>
      roles.reduce((n, role) => n + fils(has[role] ?? 0), 0);
    const all = (what: string) =>
      tills.reduce((n, t) => n + (t.paper.get(what) ?? 0), 0);
    const way = (method: string) =>
      all(`taken ${method}`) - all(`refunded ${method}`);
    const sold = bills.reduce((n, b) => n + b.sums().total, 0);
    const back = refunds.reduce((n, x) => n + x.amount, 0);
    // Credit that staff gave away before the evening is a discount from that moment.
    const given = people.reduce((n, p) => n + p.first, 0);
    expect({
      drawers: of('cash'),
      cardMachine: of('gateway'),
      sold: -of('sales', 'service', 'discounts', 'tax_out', 'returns'),
      stillToBePaid: of('receivable', 'prepaid_sales'),
      // Cards made by hand: the books ask whether they were sold or given away.
      cardsToSort: of('to_sort'),
    }).toEqual({
      drawers:
        FLOAT[0] + FLOAT[1] + way('cash') + all('moved in') - all('moved out'),
      cardMachine: way('card_terminal'),
      sold: sold - back - given,
      stillToBePaid: 0,
      cardsToSort: gifts.reduce((n, g) => n + g.first, 0),
    });
    const [left] = await db.query<any[]>(
      `SELECT (SELECT SUM(remainingBalance) FROM giftcard WHERE shopId = ?) AS cards,
              (SELECT SUM(amount) FROM storecreditentry WHERE shopId = ?) AS credit`,
      [shop.shopId, shop.shopId],
    );
    expect([
      of('gift_cards') + fils(left.cards),
      of('store_credit') + fils(left.credit),
    ]).toEqual([0, 0]);
    // The nightly look compares them with the shop's own lists.
    expect(await books.worker.night(shop.shopId)).toEqual([]);
    const [seen] = await db.query<any[]>(
      `SELECT differences, resultJson FROM bookcheck WHERE shopId = ? ORDER BY id DESC LIMIT 1`,
      [shop.shopId],
    );
    expect(seen.differences ? seen.resultJson : null).toBeNull();
  });

  it('agrees on the stock, and the stock list adds up', async () => {
    const sold = new Map<string, number>();
    const add = (k: string, n: number) => sold.set(k, (sold.get(k) ?? 0) + n);
    const use = (name: string, label: string, n: number) => {
      if (name === 'Sea bass') {
        add('Fillet|', n);
        add('Lemon|', 2 * n);
      } else add(`${name}|${label}`, n);
    };
    for (const b of bills)
      for (const [k, n] of b.items) {
        const [name, label] = k.split('|');
        use(name, label, n);
      }
    for (const [k, n] of restocked) {
      const [name, label] = k.split('|');
      use(name, label, -n);
    }
    const rows = await db.query<any[]>(
      `SELECT ing.name AS ingredient, p.name AS product, vp.name AS variantOf, ov.value AS label, s.stockQuantity AS stock,
              (SELECT COALESCE(SUM(m.delta), 0) FROM stockmovement m WHERE m.ingredientId = ing.id AND m.outletId = s.outletId) AS moved
         FROM outletingredientstock s JOIN ingredient ing ON ing.id = s.ingredientId
         LEFT JOIN product p ON p.id = ing.shadowProductId
         LEFT JOIN productvariant v ON v.id = ing.shadowVariantId LEFT JOIN productoptionvalue ov ON ov.id = v.optionValue1Id LEFT JOIN product vp ON vp.id = v.productId
        WHERE ing.shopId = ? AND s.outletId = ?`,
      [shop.shopId, shop.outletId],
    );
    const seen = new Map(
      rows.map((r) => [
        `${r.variantOf ?? r.product ?? r.ingredient}|${r.label ?? ''}`,
        [Number(r.stock), Number(r.moved)],
      ]),
    );
    const got: unknown[] = [];
    const want: unknown[] = [];
    for (const [k, first] of stockAtStart) {
      const left = first - (sold.get(k) ?? 0);
      want.push([k, left, left]);
      got.push([k, ...(seen.get(k) ?? [])]);
    }
    expect(got).toEqual(want);
  });

  it('sent every item to the right screen, once', async () => {
    const rows = await db.query<any[]>(
      `SELECT name, stationId, SUM(quantity - cancelled) AS n, SUM(IF(quantity > cancelled AND servedAt IS NULL, 1, 0)) AS forgotten
         FROM posticketitem WHERE shopId = ? GROUP BY name, stationId HAVING n > 0`,
      [shop.shopId],
    );
    const want = new Map<string, number>();
    const atBar = new Set(drinks.map((d) => d.name));
    for (const b of bills)
      for (const [k, n] of b.items) {
        const name = k.split('|')[0];
        want.set(name, (want.get(name) ?? 0) + n);
      }
    expect(rows.map((r) => [r.name, Number(r.n)]).sort()).toEqual(
      [...want].sort(),
    );
    expect(
      rows.filter((r) => r.stationId !== (atBar.has(r.name) ? bar : kitchen)),
    ).toEqual([]);
    expect(rows.filter((r) => Number(r.forgotten))).toEqual([]);
  });

  it('never gave one table to two bookings', async () => {
    const twice = await db.query<any[]>(
      `SELECT a.id, b.id AS other FROM posbooking a JOIN posbooking b
          ON b.outletId = a.outletId AND b.tableId = a.tableId AND b.id > a.id AND b.startsAt < a.endsAt AND b.endsAt > a.startsAt
        WHERE a.shopId = ? AND a.status = 'confirmed' AND b.status = 'confirmed'`,
      [shop.shopId],
    );
    expect(twice).toEqual([]);
    const made = await db.query<any[]>(
      `SELECT COUNT(*) AS n FROM posbooking WHERE shopId = ? AND source <> 'staff' AND name = 'Guest online'`,
      [shop.shopId],
    );
    expect(Number(made[0].n)).toBe(bookingsMade.length);
    const times = [...slow].sort((a, b) => a - b);
    const at = (p: number) => times[Math.floor(times.length * p)];
    if (process.env.EVENING_REPORT)
      process.stdout.write(
        `EVENING ${JSON.stringify({ seed: SEED, bills: bills.length, requests: times.length, ms: { half: at(0.5), p95: at(0.95), p99: at(0.99), max: times.at(-1) }, ...count }, null, 1)}\n`,
      );
  });
});
