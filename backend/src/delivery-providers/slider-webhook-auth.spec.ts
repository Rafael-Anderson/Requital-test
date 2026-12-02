import { checkSliderWebhookAuth } from './slider-webhook-auth';

describe('checkSliderWebhookAuth', () => {
  const T = 'whsec_test_token';

  it.each([
    ['x-slider-webhook-token', T],
    ['x-webhook-token', T],
    ['x-api-key', T],
    ['x-slider-token', T],
    ['authorization', T],
    ['authorization', `Bearer ${T}`],
    ['authorization', `token ${T}`],
  ])('accepts the token in %s', (header, value) => {
    expect(checkSliderWebhookAuth({ [header]: value }, T)).toEqual({
      ok: true,
      header,
    });
  });

  it('rejects everything while no token is configured (fail closed)', () => {
    expect(checkSliderWebhookAuth({ 'x-webhook-token': T }, undefined)).toEqual(
      {
        ok: false,
        reason: 'token_not_configured',
      },
    );
    expect(checkSliderWebhookAuth({}, '')).toEqual({
      ok: false,
      reason: 'token_not_configured',
    });
  });

  it('says missing when no known header carries a value', () => {
    expect(checkSliderWebhookAuth({ 'x-other': T }, T)).toEqual({
      ok: false,
      reason: 'missing_token',
    });
    expect(checkSliderWebhookAuth({ 'x-webhook-token': '  ' }, T)).toEqual({
      ok: false,
      reason: 'missing_token',
    });
  });

  it('says wrong when a header carries another value', () => {
    expect(checkSliderWebhookAuth({ 'x-webhook-token': 'nope' }, T)).toEqual({
      ok: false,
      reason: 'wrong_token',
    });
    expect(
      checkSliderWebhookAuth({ authorization: `Bearer ${T}x` }, T),
    ).toEqual({
      ok: false,
      reason: 'wrong_token',
    });
  });

  it('a wrong value in one header does not stop a right one in another', () => {
    expect(
      checkSliderWebhookAuth(
        { 'x-api-key': 'other-service-key', 'x-webhook-token': T },
        T,
      ),
    ).toEqual({ ok: true, header: 'x-webhook-token' });
  });
});
