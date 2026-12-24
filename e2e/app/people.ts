import { retryOn429 } from '../retry-429';
import { localDb } from '../phone-seed';
import { api, sessionFromResponse, type AdminSession } from '../seed';
import { API_URL } from '../urls';
import { seed } from './phone';

const PASSWORD = 'phone-check-lantern-77';
export const ROLES = ['admin', 'manager', 'branch', 'order_manager', 'viewer', 'cashier', 'rider'] as const;
export type Role = (typeof ROLES)[number];
export interface Person {
  login: string;
  password: string;
}

let owner: AdminSession | null = null;
let at = 0;
/** The shop's side, done by its owner. */
export async function shop<T = { id: number }>(path: string, method = 'GET', body?: unknown): Promise<T> {
  if (!owner || Date.now() - at > 10 * 60_000) {
    const res = await retryOn429(() =>
      fetch(`${API_URL}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: seed.adminEmail, password: seed.adminPassword }) }),
    );
    owner = sessionFromResponse(res);
    at = Date.now();
  }
  return api<T>(path, { method, body: body === undefined ? undefined : JSON.stringify(body) }, owner);
}
export async function sql(text: string, params: unknown[] = []) {
  const db = await localDb();
  return db.query(text, params).then(([rows]) => rows).finally(() => db.end());
}

export async function openShop() {
  await sql(
    `INSERT INTO shopfeatureoverride (shopId, featureKey, enabled) SELECT shopId, 'rider_accounts', 1 FROM outlet WHERE id = ? ON DUPLICATE KEY UPDATE enabled = 1`,
    [seed.outletId],
  );
  await shop(`/outlets/${seed.outletId}`, 'PATCH', { name: 'Marina branch', deliveryEnabled: true, latitude: 25.0772, longitude: 55.1393, deliveryRadiusKm: 60 });
  await shop('/rider-settings', 'PUT', { proof: 'photo', acceptSeconds: 600 });
}

const people = new Map<string, Person>();
/** Somebody of this role at the shop. A rider signs in with a phone number, like a real one. */
export async function person(role: Role, name = `Test ${role.replace('_', ' ')}`): Promise<Person> {
  const known = people.get(role + name);
  if (known) return known;
  const n = String(Date.now()); // a failed test starts a new worker, which knows nobody yet
  const email = `app-${role}-${n}@example.com`;
  const number = `05${n.slice(-8)}`;
  await shop('/auth/branch-users', 'POST', {
    name, role, email, password: PASSWORD, phone: number,
    ...(role === 'rider' ? { outletIds: [seed.outletId] } : role === 'branch' || role === 'cashier' ? { outletId: seed.outletId } : {}),
  });
  const p = { login: role === 'rider' ? number : email, password: PASSWORD };
  people.set(role + name, p);
  return p;
}

export async function order(cash: boolean): Promise<{ id: number; number: number }> {
  const o = await shop<{ id: number; shopOrderNumber: number }>('/orders', 'POST', {
    outletId: seed.outletId, orderType: 'delivery', customerName: 'Layla Hassan', customerPhone: '0501112233', customerAddress: 'Villa 12, Street 4, Jumeirah 1',
    deliveryNotes: 'Ring the bell twice', deliveryFee: 25, items: [{ productId: seed.simpleProduct.id, quantity: 1 }],
  });
  await sql('UPDATE `order` SET paymentMethod = ?, status = ? WHERE id = ?', [cash ? 'cash_on_delivery' : 'card', 'preparing', o.id]);
  return { id: o.id, number: o.shopOrderNumber };
}
export async function offer(cash: boolean) {
  const o = await order(cash);
  await shop('/order-offers', 'POST', { orderId: o.id, mode: 'all' });
  return o;
}
export const stateOf = async (orderId: number) => (await sql('SELECT status FROM `order` WHERE id = ?', [orderId]))[0].status as string;
