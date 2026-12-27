import { tieredCookieName } from '../common/cookies';
import { createTierCsrf } from '../common/csrf';

// One access token per session row (platformadminsession), no refresh cookie:
// 12 hours, or 30 days on a trusted device. See PlatformSessionsService.
export const PLATFORM_ACCESS_COOKIE = tieredCookieName('req-platform-at');

export const platformCsrf = createTierCsrf({
  cookieBaseName: 'req-platform-csrf',
  accessCookieName: PLATFORM_ACCESS_COOKIE,
  path: '/',
});
