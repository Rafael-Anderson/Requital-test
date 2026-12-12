import {
  buildConfirmationMessage,
  deliveryEstimate,
  firstName,
  pickConfirmationTemplate,
} from './order-confirmation-template';

const base = {
  enabled: true,
  templateName: null,
  templateLanguage: null,
  templateNameAr: null,
  templateLanguageAr: null,
};

describe('order confirmation template', () => {
  it('defaults to order_confirmation / en, Arabic only when configured and the shop is Arabic', () => {
    expect(pickConfirmationTemplate(base, 'en')).toEqual({
      name: 'order_confirmation',
      language: 'en',
      arabic: false,
    });
    expect(pickConfirmationTemplate(base, 'ar')).toMatchObject({
      name: 'order_confirmation',
      arabic: false,
    });
    expect(
      pickConfirmationTemplate({ ...base, templateNameAr: 'oc_ar' }, 'ar'),
    ).toEqual({ name: 'oc_ar', language: 'ar', arabic: true });
    expect(
      pickConfirmationTemplate(
        { ...base, templateName: 'my_tpl', templateLanguage: 'en_US' },
        null,
      ),
    ).toEqual({ name: 'my_tpl', language: 'en_US', arabic: false });
  });

  it('first name falls back to "there"', () => {
    expect(firstName('  Sara   Ahmed ')).toBe('Sara');
    expect(firstName('')).toBe('there');
    expect(firstName(null)).toBe('there');
  });

  it('formats the delivery estimate from the date and slot, else "soon"', () => {
    expect(deliveryEstimate('2026-12-19', '2:00 PM - 4:00 PM')).toBe(
      'Sat 19 Dec, 2:00 PM - 4:00 PM',
    );
    expect(deliveryEstimate('2026-12-19', null)).toBe('Sat 19 Dec');
    expect(deliveryEstimate(null, '2:00 PM - 4:00 PM')).toBe('soon');
    expect(deliveryEstimate('2026-12-19', null, true)).not.toMatch(/Sat/);
  });

  it('builds the Cloud API payload and strips newlines from parameters', () => {
    const m = buildConfirmationMessage({
      to: '+971501234567',
      templateName: 'order_confirmation',
      language: 'en',
      firstName: 'Sa\nra',
      orderNumber: '#12',
      estimate: 'soon',
      trackingSuffix: 'ABC',
    });
    expect(m.to).toBe('971501234567');
    expect(m.template.components[0].parameters.map((p) => p.text)).toEqual([
      'Sa ra',
      '#12',
      'soon',
    ]);
    expect(m.template.components[1]).toEqual({
      type: 'button',
      sub_type: 'url',
      index: '0',
      parameters: [{ type: 'text', text: 'ABC' }],
    });
  });
});
