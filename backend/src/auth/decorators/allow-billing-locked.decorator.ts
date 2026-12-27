import { SetMetadata } from '@nestjs/common';

export const ALLOW_BILLING_LOCKED_KEY = 'allowBillingLocked';

// Marks a route an admin may still use while their shop is offline for an unpaid or
// ended plan: see the plan, pay, download data. Default deny: AuthGuard refuses every
// other route for such a shop. A shop suspended by Requital staff gets none of them.
export const AllowBillingLocked = () =>
  SetMetadata(ALLOW_BILLING_LOCKED_KEY, true);
