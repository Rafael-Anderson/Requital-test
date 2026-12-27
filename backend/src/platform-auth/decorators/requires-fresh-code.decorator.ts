import { SetMetadata } from '@nestjs/common';

export const REQUIRES_FRESH_CODE_KEY = 'requiresFreshCode';

// Marks a platform admin action that must be confirmed: the session must have
// proved its two-factor code (its password, for an admin without one) within
// the last STEP_UP_MINUTES. PlatformAdminGuard answers 403 `step_up_required`
// otherwise, and the admin panel asks for the code and tries again.
export const RequiresFreshCode = () =>
  SetMetadata(REQUIRES_FRESH_CODE_KEY, true);
