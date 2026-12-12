import {
  friendlyMetaError,
  isRetryableMetaError,
  parseMetaError,
} from './meta-graph-error';

const body = (code: number, subcode?: number) =>
  JSON.stringify({
    error: {
      message: 'Meta said no',
      type: 'OAuthException',
      code,
      ...(subcode !== undefined ? { error_subcode: subcode } : {}),
      fbtrace_id: 'AbCdTrace1',
    },
  });

describe('Meta Graph API error mapping', () => {
  it('190 is an invalid or expired token', () => {
    const f = friendlyMetaError(parseMetaError(401, body(190)));
    expect(f.reason).toBe('invalid_token');
    expect(f.message).toMatch(/access token/);
    expect(f.details).toMatchObject({
      metaMessage: 'Meta said no',
      fbtraceId: 'AbCdTrace1',
      code: 190,
    });
  });

  it('100/33 is a Phone Number ID Meta cannot find', () => {
    const f = friendlyMetaError(parseMetaError(400, body(100, 33)));
    expect(f.reason).toBe('phone_number_id_not_found');
    expect(f.message).toMatch(/Phone Number ID/);
  });

  it('10 and 200 are missing permissions', () => {
    expect(friendlyMetaError(parseMetaError(400, body(10))).reason).toBe(
      'missing_permission',
    );
    expect(friendlyMetaError(parseMetaError(403, body(200))).reason).toBe(
      'missing_permission',
    );
  });

  it('anything else is unknown, with Meta message and fbtrace_id kept as details', () => {
    const f = friendlyMetaError(parseMetaError(400, body(131999)));
    expect(f.reason).toBe('unknown');
    expect(f.details.fbtraceId).toBe('AbCdTrace1');
  });

  it('a non-JSON body still maps (no details) and the raw body is never kept', () => {
    const d = parseMetaError(502, '<html>Bad gateway with EAABsecret</html>');
    expect(d).toEqual({
      metaMessage: null,
      fbtraceId: null,
      code: null,
      subcode: null,
      status: 502,
    });
    expect(JSON.stringify(friendlyMetaError(d))).not.toContain('EAAB');
  });

  it('maps template, delivery and blocked-access errors to clear reasons', () => {
    const r = (status: number, code: number, msg?: string) =>
      friendlyMetaError(
        parseMetaError(
          status,
          JSON.stringify({ error: { message: msg ?? 'x', code } }),
        ),
      );
    expect(r(404, 132001).reason).toBe('template_not_found');
    expect(r(400, 132000).reason).toBe('template_parameters');
    expect(r(400, 132015).reason).toBe('template_paused');
    expect(r(400, 131026).reason).toBe('not_on_whatsapp');
    expect(r(400, 131030).reason).toBe('recipient_not_allowed');
    expect(r(429, 130429).reason).toBe('rate_limited');
    const blocked = r(403, 200, 'API access blocked.');
    expect(blocked.reason).toBe('api_access_blocked');
    expect(blocked.message).toMatch(
      /System users.*Generate new token.*Account quality/s,
    );
    const perm = r(403, 10);
    expect(perm.reason).toBe('missing_permission');
    expect(perm.message).toMatch(
      /whatsapp_business_messaging.*whatsapp_business_management.*Never/s,
    );
  });

  it('only busy and rate-limit answers are retried', () => {
    const f = (status: number, code: number) =>
      isRetryableMetaError(
        friendlyMetaError(
          parseMetaError(status, JSON.stringify({ error: { code } })),
        ),
      );
    expect(f(429, 130429)).toBe(true);
    expect(f(500, 1)).toBe(true);
    expect(f(404, 132001)).toBe(false);
    expect(f(403, 10)).toBe(false);
  });
});
