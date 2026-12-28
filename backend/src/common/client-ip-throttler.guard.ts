import { Injectable } from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerRequest } from '@nestjs/throttler';
import { throttleKey } from './client-ip';
import {
  internalThrottleTracker,
  SERVER_READS_PER_MINUTE,
  serverReadTracker,
} from './internal-auth';

// The stock guard keys on req.ip verbatim; this normalises it (see
// throttleKey). req.ip itself is what TRUST_PROXY governs.
//
// A request the storefront server signed with INTERNAL_API_SECRET (see
// common/internal-auth.ts) gets its own bucket instead of the shared loopback
// one. That is ALL the signature does: it never authenticates anything.
@Injectable()
export class ClientIpThrottlerGuard extends ThrottlerGuard {
  protected getTracker(req: Record<string, any>): Promise<string> {
    const internal = internalThrottleTracker(
      req as Parameters<typeof internalThrottleTracker>[0],
    );
    return Promise.resolve(
      internal ??
        serverReadTracker(req as Parameters<typeof serverReadTracker>[0]) ??
        throttleKey(req.ip as string | undefined),
    );
  }

  // The storefront server's own page reads: a higher ceiling, still a ceiling.
  protected handleRequest(props: ThrottlerRequest): Promise<boolean> {
    const { req } = this.getRequestResponse(props.context);
    const own = serverReadTracker(
      req as Parameters<typeof serverReadTracker>[0],
    );
    return super.handleRequest(
      own
        ? { ...props, limit: Math.max(props.limit, SERVER_READS_PER_MINUTE) }
        : props,
    );
  }
}
