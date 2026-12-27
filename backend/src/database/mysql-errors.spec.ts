import { retryOnLockConflict } from './mysql-errors';

const lockError = () =>
  Object.assign(new Error('Deadlock found'), {
    code: 'ER_LOCK_DEADLOCK',
    errno: 1213,
  });

describe('retryOnLockConflict', () => {
  it('runs again after a deadlock and gives the later answer', async () => {
    const run = jest
      .fn()
      .mockRejectedValueOnce(lockError())
      .mockResolvedValue('ok');
    await expect(retryOnLockConflict(run)).resolves.toBe('ok');
    expect(run).toHaveBeenCalledTimes(2);
  });

  it('gives up when the deadlock keeps coming back', async () => {
    const run = jest.fn().mockRejectedValue(lockError());
    await expect(retryOnLockConflict(run)).rejects.toThrow('Deadlock');
    expect(run.mock.calls.length).toBeLessThan(10);
  });

  it('never repeats another kind of failure', async () => {
    const run = jest.fn().mockRejectedValue(new Error('nope'));
    await expect(retryOnLockConflict(run)).rejects.toThrow('nope');
    expect(run).toHaveBeenCalledTimes(1);
  });
});
