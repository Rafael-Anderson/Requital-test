import { Controller, Get, Header, Query } from '@nestjs/common';
import { Public } from '../auth/decorators/public.decorator';
import { platformEnv } from '../platform-config/platform-config.store';
import { APP_VERSION_RE, isOlder } from './app-version';

// The phone app asks this before it opens the admin, and again when it comes back
// to the front. With no minimum set every version is supported, and so is anything
// that does not look like a version: only a clear "too old" may lock a person out.
@Controller('app')
export class AppVersionController {
  @Public()
  @Get('version')
  @Header('Cache-Control', 'no-store')
  version(
    @Query('platform') platform?: string,
    @Query('version') version?: string,
  ) {
    const os =
      platform === 'ios' ? 'IOS' : platform === 'android' ? 'ANDROID' : null;
    const min = os ? platformEnv(`APP_MIN_VERSION_${os}`) : undefined;
    const storeUrl = os ? platformEnv(`APP_STORE_URL_${os}`) : undefined;
    const known =
      typeof version === 'string' &&
      APP_VERSION_RE.test(version) &&
      !!min &&
      APP_VERSION_RE.test(min);
    return {
      supported: !(known && isOlder(version, min)),
      minVersion: min ?? null,
      storeUrl: storeUrl ?? null,
    };
  }
}
