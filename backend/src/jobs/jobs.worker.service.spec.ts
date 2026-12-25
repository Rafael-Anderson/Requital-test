import type { DatabaseService } from '../database/database.service';
import type { JobRecord, JobsService } from './jobs.service';
import { JobsWorkerService } from './jobs.worker.service';

describe('JobsWorkerService.drain', () => {
  const worker = (due: number, msPerJob = 0) => {
    let left = due;
    const done: number[] = [];
    const jobs = {
      claimNextJob: () =>
        Promise.resolve(
          left > 0
            ? ({ id: left--, type: 'x', shopId: 1, payload: {} } as unknown as JobRecord)
            : null,
        ),
      completeJob: (id: number) => {
        done.push(id);
        return Promise.resolve();
      },
      failJob: () => Promise.resolve(),
    };
    const service = new JobsWorkerService(
      jobs as unknown as JobsService,
      {} as DatabaseService,
    );
    service.registerHandler('x' as never, () => new Promise((r) => setTimeout(r, msPerJob)));
    return { service, done };
  };

  it('empties a backlog longer than one batch in one tick', async () => {
    const w = worker(57);
    expect(await w.service.drain(5000)).toBe(57);
    expect(w.done).toHaveLength(57);
  });

  it('stops at the end of its time, so ticks do not pile up, but always does one batch', async () => {
    const w = worker(1000, 2);
    expect(await w.service.drain(0)).toBe(10);
  });
});
