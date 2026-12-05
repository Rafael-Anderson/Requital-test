import {
  MERCHANT_ALERT_EMAIL_SUBJECT,
  handleSendMerchantWhatsAppAlertJob,
} from './send-merchant-whatsapp-alert.handler';
import * as whatsapp from '../../common/whatsapp';
import * as email from '../../common/email';
import { replacePlatformValues } from '../../platform-config/platform-config.store';

const WA = new Map([
  ['PLATFORM_WHATSAPP_PHONE_NUMBER_ID', '123456789012345'],
  ['PLATFORM_WHATSAPP_ACCESS_TOKEN', 'EAAtoken'],
]);
const owner = jest.fn(() => Promise.resolve<string | null>('owner@shop.test'));

describe('handleSendMerchantWhatsAppAlertJob', () => {
  let wa: jest.SpyInstance;
  let mail: jest.SpyInstance;
  let stub: jest.SpyInstance;
  const saved = {
    id: process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID,
    token: process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN,
  };

  beforeEach(() => {
    delete process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID;
    delete process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN;
    replacePlatformValues(new Map());
    wa = jest.spyOn(whatsapp, 'sendPlatformWhatsAppAlertOrThrow').mockResolvedValue(undefined);
    mail = jest.spyOn(email, 'sendEmailOrThrow').mockResolvedValue(undefined);
    stub = jest.spyOn(whatsapp, 'sendWhatsAppStub').mockImplementation(() => undefined);
    owner.mockClear();
  });
  afterEach(() => {
    jest.restoreAllMocks();
    replacePlatformValues(new Map());
    if (saved.id !== undefined) process.env.PLATFORM_WHATSAPP_PHONE_NUMBER_ID = saved.id;
    if (saved.token !== undefined) process.env.PLATFORM_WHATSAPP_ACCESS_TOKEN = saved.token;
  });

  it('sends by WhatsApp when the platform account is set up, and no email', async () => {
    replacePlatformValues(WA);
    await handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'New order #42', orderId: 42 }, 7, owner);
    expect(wa).toHaveBeenCalledWith('+971501234567', 'New order #42', { sensitive: undefined });
    expect(mail).not.toHaveBeenCalled();
  });

  it('emails the shop owner when WhatsApp is not configured (it used to go to a log-only stub)', async () => {
    await handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'New order #42' }, 7, owner);
    expect(wa).not.toHaveBeenCalled();
    expect(stub).not.toHaveBeenCalled();
    expect(owner).toHaveBeenCalledWith(7);
    expect(mail).toHaveBeenCalledTimes(1);
    const [to, subject, text, options] = mail.mock.calls[0] as [string, string, string, { html?: string }];
    expect([to, subject]).toEqual(['owner@shop.test', MERCHANT_ALERT_EMAIL_SUBJECT]);
    expect(text).toContain('New order #42');
    // Requital's own alert carries the Requital PNG logo.
    expect(options.html).toMatch(/<img [^>]*alt="Requital"/);
  });

  it('emails the owner when the WhatsApp send fails, once, and does not rethrow', async () => {
    replacePlatformValues(WA);
    wa.mockRejectedValue(new Error('WhatsApp API down'));
    await handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'New order #42' }, 7, owner);
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('emails the owner when the outlet has no number', async () => {
    replacePlatformValues(WA);
    await handleSendMerchantWhatsAppAlertJob({ to: null, body: 'Shopify needs reconnecting' }, 7, owner);
    expect(wa).not.toHaveBeenCalled();
    expect(mail).toHaveBeenCalledTimes(1);
  });

  it('propagates an email failure so the queue retries it', async () => {
    mail.mockRejectedValue(new Error('Resend down'));
    await expect(handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'x' }, 7, owner)).rejects.toThrow('Resend down');
  });

  it('never emails a driver message to the owner, and a failed driver send still throws', async () => {
    await handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'run link', audience: 'driver', sensitive: true }, 7, owner);
    expect(mail).not.toHaveBeenCalled();
    expect(stub).toHaveBeenCalledWith('+971501234567', 'run link', true);
    replacePlatformValues(WA);
    wa.mockRejectedValue(new Error('down'));
    await expect(
      handleSendMerchantWhatsAppAlertJob({ to: '+971501234567', body: 'run link', audience: 'driver', sensitive: true }, 7, owner),
    ).rejects.toThrow('down');
    expect(mail).not.toHaveBeenCalled();
  });
});
