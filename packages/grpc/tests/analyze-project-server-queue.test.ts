/*
 * SonarQube JavaScript Plugin
 * Copyright (C) SonarSource Sàrl
 * mailto:info AT sonarsource DOT com
 *
 * You can redistribute and/or modify this program under the terms of
 * the Sonar Source-Available License Version 1, as published by SonarSource Sàrl.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the Sonar Source-Available License for more details.
 *
 * You should have received a copy of the Sonar Source-Available License
 * along with this program; if not, see https://sonarsource.com/license/ssal/
 */

import { describe, it } from 'node:test';
import { expect } from 'expect';
import {
  AnalysisQueueClosedError,
  AnalysisTransportCancelledError,
  AnalysisRequestQueue,
  type AnalysisQueueAdmission,
  type AnalysisQueueSubmission,
} from '../src/analyze-project-server-queue.js';

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, reject, resolve };
}

function acceptedSubmission<T>(admission: AnalysisQueueAdmission<T>): AnalysisQueueSubmission<T> {
  if (!admission.accepted) {
    throw new Error(`Expected queue admission, got ${admission.reason}`);
  }
  return admission.submission;
}

describe('analyze-project request queue', () => {
  it('should run queued analyses in arrival order', async () => {
    const releases = [createDeferred<void>(), createDeferred<void>(), createDeferred<void>()];
    const started: number[] = [];
    const queue = new AnalysisRequestQueue();
    const submissions = releases.map((release, index) =>
      acceptedSubmission(
        queue.enqueue(
          async () => {
            started.push(index);
            await release.promise;
            return index;
          },
          async () => true,
        ),
      ),
    );

    expect(started).toEqual([0]);
    for (let index = 0; index < releases.length; index++) {
      releases[index].resolve();
      await submissions[index].result;
      expect(started).toEqual(Array.from({ length: index + 2 }, (_, i) => i).slice(0, 3));
    }
  });

  it('should start the next analysis after a synchronous failure', async () => {
    const queue = new AnalysisRequestQueue();
    const failure = new Error('Analysis failed');
    const first = acceptedSubmission(
      queue.enqueue(
        () => {
          throw failure;
        },
        async () => true,
      ),
    );
    const next = acceptedSubmission(
      queue.enqueue(
        async () => 'done',
        async () => true,
      ),
    );

    expect(queue.pendingCount).toBe(1);
    await expect(first.result).rejects.toBe(failure);
    await expect(next.result).resolves.toBe('done');
  });

  it('should remove a transport-cancelled pending analysis', async () => {
    const activeRelease = createDeferred<void>();
    let pendingStarted = false;
    const queue = new AnalysisRequestQueue();
    const active = acceptedSubmission(
      queue.enqueue(
        () => activeRelease.promise,
        async () => true,
      ),
    );
    const pending = acceptedSubmission(
      queue.enqueue(
        async () => {
          pendingStarted = true;
        },
        async () => true,
      ),
    );

    expect(pending.cancelTransportCall()).toEqual({ active: false });
    await expect(pending.result).rejects.toBeInstanceOf(AnalysisTransportCancelledError);
    activeRelease.resolve();
    await active.result;

    expect(pendingStarted).toBe(false);
    expect(queue.pendingCount).toBe(0);
  });

  it('should reject admission when the pending queue is full', async () => {
    const activeRelease = createDeferred<void>();
    const queue = new AnalysisRequestQueue(1);
    const active = acceptedSubmission(
      queue.enqueue(
        () => activeRelease.promise,
        async () => true,
      ),
    );
    const pending = acceptedSubmission(
      queue.enqueue(
        async () => {},
        async () => true,
      ),
    );

    expect(
      queue.enqueue(
        async () => {},
        async () => true,
      ),
    ).toEqual({
      accepted: false,
      reason: 'full',
    });
    activeRelease.resolve();
    await Promise.all([active.result, pending.result]);
  });

  it('should reject active and pending analyses when the queue closes', async () => {
    const queue = new AnalysisRequestQueue();
    const active = acceptedSubmission(
      queue.enqueue(
        () => new Promise<void>(() => {}),
        async () => true,
      ),
    );
    const pending = acceptedSubmission(
      queue.enqueue(
        async () => {},
        async () => true,
      ),
    );
    const activeResult = expect(active.result).rejects.toBeInstanceOf(AnalysisQueueClosedError);
    const pendingResult = expect(pending.result).rejects.toBeInstanceOf(AnalysisQueueClosedError);

    queue.close();

    await Promise.all([activeResult, pendingResult]);
    expect(
      queue.enqueue(
        async () => {},
        async () => true,
      ),
    ).toEqual({
      accepted: false,
      reason: 'closed',
    });
  });

  it('should report a worker failure only to the active request', async () => {
    const queue = new AnalysisRequestQueue();
    const enqueue = () =>
      acceptedSubmission(
        queue.enqueue(
          async () => {},
          async () => true,
        ),
      );
    const active = enqueue();
    const pending = enqueue();
    const error = new Error('worker failure');

    queue.close(error);

    await Promise.all([
      expect(active.result).rejects.toBe(error),
      expect(pending.result).rejects.toBeInstanceOf(AnalysisQueueClosedError),
    ]);
  });

  it('should keep queued analyses blocked until the cancelled active analysis finishes', async () => {
    const activeRelease = createDeferred<void>();
    let pendingStarted = false;
    const queue = new AnalysisRequestQueue();
    const active = acceptedSubmission(
      queue.enqueue(
        () => activeRelease.promise,
        async () => true,
      ),
    );
    const pending = acceptedSubmission(
      queue.enqueue(
        async () => {
          pendingStarted = true;
        },
        async () => true,
      ),
    );

    const cancellation = active.cancelTransportCall();
    expect(cancellation.active).toBe(true);
    if (cancellation.active) {
      await expect(cancellation.result).resolves.toBe(true);
    }
    expect(pendingStarted).toBe(false);

    activeRelease.resolve();
    await Promise.all([active.result, pending.result]);

    expect(pendingStarted).toBe(true);
  });

  it('should deduplicate transport and explicit active-analysis cancellation', async () => {
    const activeRelease = createDeferred<void>();
    let cancellationRequests = 0;
    const queue = new AnalysisRequestQueue();
    const active = acceptedSubmission(
      queue.enqueue(
        () => activeRelease.promise,
        async () => {
          cancellationRequests += 1;
          return true;
        },
      ),
    );

    const transportCancellation = active.cancelTransportCall();
    const explicitCancellation = queue.cancelActiveAnalysis();
    expect(transportCancellation.active).toBe(true);
    expect(explicitCancellation.active).toBe(true);
    if (transportCancellation.active && explicitCancellation.active) {
      await Promise.all([transportCancellation.result, explicitCancellation.result]);
    }
    activeRelease.resolve();
    await active.result;

    expect(cancellationRequests).toBe(1);
  });

  it('should retry active cancellation after it is not acknowledged', async () => {
    const activeRelease = createDeferred<void>();
    let cancellationRequests = 0;
    const queue = new AnalysisRequestQueue();
    const active = acceptedSubmission(
      queue.enqueue(
        () => activeRelease.promise,
        async () => ++cancellationRequests > 1,
      ),
    );

    const firstCancellation = queue.cancelActiveAnalysis();
    expect(firstCancellation.active).toBe(true);
    if (firstCancellation.active) {
      await expect(firstCancellation.result).resolves.toBe(false);
    }
    const secondCancellation = queue.cancelActiveAnalysis();
    expect(secondCancellation.active).toBe(true);
    if (secondCancellation.active) {
      await expect(secondCancellation.result).resolves.toBe(true);
    }

    activeRelease.resolve();
    await active.result;
    expect(cancellationRequests).toBe(2);
  });

  for (const failure of ['synchronous', 'promise']) {
    it(`should retry active cancellation after a ${failure} failure`, async () => {
      const activeRelease = createDeferred<void>();
      let cancellationRequests = 0;
      const queue = new AnalysisRequestQueue();
      const active = acceptedSubmission(
        queue.enqueue(
          () => activeRelease.promise,
          () => {
            cancellationRequests += 1;
            if (cancellationRequests === 1) {
              const error = new Error('Cancellation signal failed');
              if (failure === 'synchronous') {
                throw error;
              }
              return Promise.reject(error);
            }
            return Promise.resolve(true);
          },
        ),
      );

      const firstCancellation = queue.cancelActiveAnalysis();
      expect(firstCancellation.active).toBe(true);
      if (firstCancellation.active) {
        await expect(firstCancellation.result).rejects.toThrow('Cancellation signal failed');
      }
      const secondCancellation = queue.cancelActiveAnalysis();
      expect(secondCancellation.active).toBe(true);
      if (secondCancellation.active) {
        await expect(secondCancellation.result).resolves.toBe(true);
      }

      activeRelease.resolve();
      await active.result;
      expect(cancellationRequests).toBe(2);
    });
  }
});
