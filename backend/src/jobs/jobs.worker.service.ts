import type { RowDataPacket } from 'mysql2/promise';
import { DatabaseService } from '../database/database.service';
import { Injectable } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { JobsService, type JobRecord } from './jobs.service';
import { createLogger } from '../common/logging/logger';
import { handleSendEmailJob } from './handlers/send-email.handler';
import { handleSendMerchantWhatsAppAlertJob } from './handlers/send-merchant-whatsapp-alert.handler';
import type {
  JobPayload,
  JobType,
  SendEmailJobPayload,
  SendMerchantWhatsAppAlertJobPayload,
} from './jobs.types';

const logger = createLogger('JobsWorker');
const POLL_INTERVAL_MS = 5000;
// Jobs done one after another before looking at the clock. A tick keeps taking batches
// until nothing is due or the next tick starts, so a rush is not held to one batch every
// five seconds (that was 120 jobs a minute for all shops together: messages fell behind at
// about 40 orders a minute). Still one at a time, so no provider is called any faster.
const JOBS_PER_BATCH = 10;

// Each handler is only ever invoked with the payload shape matching its own
// job.type (processJob below looks the handler up by that same type), so
// the per-branch cast here is safe despite JobPayload being a union.
//
// An instance field (not the module-level const this used to be) so a
// feature module can register a handler that needs real DI (a DB-touching
// service, not just a standalone function) without JobsModule importing
// that feature module back — see SliderWebhookJobHandler.onModuleInit for
// the one registrant that needs this today. Avoids a circular module
// dependency (JobsModule -> DeliveryProvidersModule -> JobsModule) that a
// static HANDLERS map listing every job type up front would otherwise
// force.
@Injectable()
export class JobsWorkerService {
  private readonly handlers: Partial<
    Record<JobType, (payload: JobPayload, shopId: number) => Promise<void>>
  > = {
    send_email: (payload, shopId) =>
      handleSendEmailJob(payload as SendEmailJobPayload, shopId),
    send_merchant_whatsapp_alert: (payload, shopId) =>
      handleSendMerchantWhatsAppAlertJob(
        payload as SendMerchantWhatsAppAlertJobPayload,
        shopId,
        (id) => this.shopOwnerEmail(id),
      ),
  };

  constructor(
    private readonly jobsService: JobsService,
    private readonly db: DatabaseService,
  ) {}

  // The shop owner for an emailed merchant alert: the shop's first admin.
  private async shopOwnerEmail(shopId: number): Promise<string | null> {
    const rows = await this.db.query<RowDataPacket[]>(
      `SELECT email FROM user WHERE shopId = ? AND role = 'admin' ORDER BY isOwner DESC, id ASC LIMIT 1`,
      [shopId],
    );
    const email = rows[0]?.email as string | undefined;
    return email && email.includes('@') ? email : null;
  }

  registerHandler(
    type: JobType,
    handler: (payload: JobPayload, shopId: number) => Promise<void>,
  ): void {
    this.handlers[type] = handler;
  }

  // Every e2e spec bootstraps the real AppModule (see .claude/rules/testing.md), so a live
  // 5s-interval poller would otherwise run inside every one of those specs'
  // app instances — racing jobs.e2e-spec.ts's own manual claim/fail/complete
  // assertions, and (with ~50 spec files, some run in parallel) doing
  // unrequested background work in every other spec too. Same
  // skip-under-test idiom as ThrottlerModule's skipIf in app.module.ts.
  // pollOnce() itself stays unguarded so tests can still drive a real,
  // deterministic poll tick by calling it directly.
  @Interval(POLL_INTERVAL_MS)
  async tick(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    await this.drain(POLL_INTERVAL_MS);
  }

  @Interval(5 * 60_000)
  async sweepStuck(): Promise<void> {
    if (process.env.NODE_ENV === 'test') return;
    const { resumed, parked } = await this.jobsService.recoverStuck();
    if (resumed || parked) {
      logger.warn('picked up jobs whose worker went away', { resumed, parked });
    }
  }

  // Returns how many jobs it actually processed this tick — the live
  // @Interval caller ignores it, but jobs.e2e-spec.ts and other e2e specs
  // use it to drain the full due-queue deterministically (loop until 0)
  // rather than guessing how many calls a given backlog needs.
  // Test-oriented: process one specific job, by id, in THIS process — rather
  // than pollOnce()'s "whatever's globally next due" claim. Needed by e2e
  // specs that must observe a side effect (a fetch/console.log spy) which
  // only fires in the process that actually executes the handler: Jest runs
  // each e2e spec file in its own OS process, so pollOnce()'s claim query
  // has no process affinity and can just as easily be won by a different
  // spec file's own worker racing the same shared job table — whose side
  // effects this process's spies could then never observe. Returns false
  // (a no-op) if the job isn't claimable right now (already
  // claimed/processing elsewhere, not yet due, or doesn't exist).
  async processJobById(id: number): Promise<boolean> {
    const job = await this.jobsService.claimJobById(id);
    if (!job) return false;
    await this.processJob(job);
    return true;
  }

  // Batches until nothing is due or `ms` has passed; always at least one.
  async drain(ms: number): Promise<number> {
    const until = Date.now() + ms;
    let total = 0;
    for (;;) {
      const done = await this.pollOnce();
      total += done;
      if (done < JOBS_PER_BATCH || Date.now() >= until) return total;
    }
  }

  async pollOnce(): Promise<number> {
    let processed = 0;
    for (let i = 0; i < JOBS_PER_BATCH; i++) {
      const job = await this.jobsService.claimNextJob();
      if (!job) return processed;
      await this.processJob(job);
      processed += 1;
    }
    return processed;
  }

  private async processJob(job: JobRecord): Promise<void> {
    const handler = this.handlers[job.type as JobType];
    if (!handler) {
      await this.jobsService.failJob(
        job.id,
        `no handler registered for job type "${job.type}"`,
      );
      return;
    }
    try {
      await handler(job.payload as unknown as JobPayload, job.shopId);
      await this.jobsService.completeJob(job.id, job.payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.error(
        `job ${job.id} (${job.type}) failed on attempt ${job.attempts}`,
        {
          jobId: job.id,
          type: job.type,
          shopId: job.shopId,
          attempts: job.attempts,
          error: message,
        },
      );
      await this.jobsService.failJob(job.id, message);
    }
  }
}
