import { DeliverooApiClient } from '../channels/providers/deliveroo/deliveroo-api.client';
import { ResendEmailProvider } from '../email/providers/resend-email.provider';
import { NoonHttp } from '../noon/noon-http';
import { NomodClient } from '../payments/nomod/nomod-client';
import { StripePaymentProvider } from '../payments/providers/stripe-payment.provider';
import { anthropicClient } from '../scan/extractors/anthropic-client';
import { ShopifyHttp } from '../shopify/shopify-http';
import { UdoraHttp } from '../udora/udora-http';
import { MetaWhatsAppProvider } from '../whatsapp/providers/meta-whatsapp.provider';
import {
  OUTBOUND_ENV,
  OUTBOUND_PROVIDERS,
  OutboundBlockedError,
  assertOutboundAllowed,
  outboundFetch,
} from './outbound-guard';

// The network itself is a spy in every test here: "blocked" means it was never
// reached, and the test-mode case restores the real fetch without calling it.
describe('outbound guard', () => {
  const env = { ...process.env };
  const net = jest.fn();
  beforeEach(() => {
    process.env = { ...env };
    delete process.env[OUTBOUND_ENV];
    net.mockReset();
    net.mockImplementation(() =>
      Promise.resolve(new Response('{}', { status: 200 })),
    );
    jest.spyOn(globalThis, 'fetch').mockImplementation(net as typeof fetch);
  });
  afterEach(() => {
    process.env = env;
    jest.restoreAllMocks();
  });
  const mode = (v: string | undefined) => {
    if (v === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = v;
  };

  it('production is unchanged: every provider goes out with the same arguments', async () => {
    mode('production');
    for (const p of OUTBOUND_PROVIDERS) {
      const init = { method: 'POST' };
      await outboundFetch(p)('https://api.example.com/x', init);
      expect(net).toHaveBeenLastCalledWith('https://api.example.com/x', init);
    }
    expect(net).toHaveBeenCalledTimes(OUTBOUND_PROVIDERS.length);
  });

  it.each(['development', 'staging', undefined])(
    'NODE_ENV=%s blocks every provider and names the variable to set',
    async (v) => {
      mode(v);
      for (const p of OUTBOUND_PROVIDERS) {
        await expect(
          outboundFetch(p)('https://api.example.com/x'),
        ).rejects.toThrow(
          `Blocked a real call to ${p}: this backend is not running in production. To allow it, add ${p} to ${OUTBOUND_ENV} in backend/.env.`,
        );
      }
      expect(net).not.toHaveBeenCalled();
    },
  );

  it('the variable allows only the providers it names', async () => {
    mode('development');
    process.env[OUTBOUND_ENV] = ' Slider, stripe ';
    await outboundFetch('slider')('https://api.example.com/x');
    expect(net).toHaveBeenCalledTimes(1);
    expect(() => assertOutboundAllowed('deliveroo')).toThrow(
      OutboundBlockedError,
    );
  });

  it('under test the variable is ignored; only a fake or this machine is reachable', () => {
    mode('test');
    expect(() => assertOutboundAllowed('stripe')).not.toThrow();
    jest.restoreAllMocks();
    process.env[OUTBOUND_ENV] = 'stripe';
    expect(() => assertOutboundAllowed('stripe')).toThrow(OutboundBlockedError);
    expect(() =>
      assertOutboundAllowed('stripe', 'http://127.0.0.1:12111/v1'),
    ).not.toThrow();
    expect(() =>
      assertOutboundAllowed('stripe', 'http://localhost.evil.example/'),
    ).toThrow(OutboundBlockedError);
  });

  it('each client is blocked in development even with credentials', async () => {
    mode('development');
    const blocked = /Blocked a real call to/;
    await expect(
      new DeliverooApiClient().request(
        { clientId: 'a', clientSecret: 'b' },
        'GET',
        'https://api-sandbox.developers.deliveroo.com/order/v2/orders/1',
      ),
    ).rejects.toThrow(blocked);
    await expect(
      new NoonHttp().request('https://noon-api-gateway.noon.partners', '/x', {
        method: 'GET',
        headers: {},
      }),
    ).rejects.toThrow(blocked);
    await expect(
      new UdoraHttp().request('/apiseller/orders', {
        method: 'GET',
        headers: {},
      }),
    ).rejects.toThrow(blocked);
    await expect(
      new ShopifyHttp().request('a.myshopify.com', '/admin/x', {
        method: 'GET',
        headers: {},
      }),
    ).rejects.toThrow(blocked);
    await expect(
      new NomodClient().getCheckout({ apiKey: 'k' }, 'c1'),
    ).rejects.toThrow(blocked);
    await expect(
      new ResendEmailProvider().sendEmail({
        to: 'a@example.com',
        subject: 's',
        text: 't',
        html: 'h',
        fromName: 'n',
        credentials: { apiKey: 'k' },
      }),
    ).rejects.toThrow(blocked);
    await expect(
      new MetaWhatsAppProvider().sendMessage({
        to: '+971500000000',
        body: 'b',
        credentials: { phoneNumberId: '1234567890', accessToken: 't' },
      }),
    ).rejects.toThrow(blocked);
    await expect(
      new StripePaymentProvider().refundPayment({
        chargeReference: 'pi_1',
        amount: 1,
        currency: 'AED',
        idempotencyKey: 'k',
        credentials: { secretKey: 'sk_test_x' },
      }),
    ).rejects.toThrow(blocked);
    expect(() => anthropicClient('k')).toThrow(blocked);
    expect(net).not.toHaveBeenCalled();
  });
});
