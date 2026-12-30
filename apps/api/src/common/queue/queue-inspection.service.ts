import { Injectable } from '@nestjs/common';
import type { Job } from 'bullmq';
import { QueueAccessor } from './queue-accessor.service';
import { QueueName, REGISTERED_QUEUE_NAMES } from './queue-registry';

export interface QueueDepth {
  readonly name: QueueName;
  readonly waiting: number;
  readonly active: number;
  readonly completed: number;
  readonly failed: number;
  readonly delayed: number;
}

export interface InspectedJob {
  readonly id: string;
  readonly name: string;
  readonly queue: QueueName;
  readonly state: string;
  readonly attemptsMade: number;
  readonly timestamp: number;
  readonly processedOn: number | null;
  readonly finishedOn: number | null;
  readonly failedReason: string | null;
  // The raw enqueued payload. Returned to the CALLER of this service, which is
  // responsible for deciding whether the requester may see it — this layer
  // knows nothing about authorization.
  readonly payload: unknown;
}

/** A job in one of these has not started its next (or only) attempt. */
const CANCELLABLE_STATES: ReadonlySet<string> = new Set([
  'waiting',
  'delayed',
  'prioritized',
]);

/**
 * Operator-facing inspection and recovery for background jobs.
 *
 * Exists as its own service, rather than as methods on `QueueStatusService`,
 * because that one is deliberately narrow: it answers "is the infrastructure
 * healthy", is reachable by the health indicator, and knows nothing about any
 * particular job. Retry and cancel are neither health checks nor enqueues, and
 * folding them in would put a mutating operation within reach of a readiness
 * probe.
 *
 * `QueueAccessor` stays module-private — exporting it from a `@Global()` module
 * would let any domain service grab a raw `Queue` and enqueue around
 * `QueueProducerService`, losing the retry, retention, and lifecycle-logging
 * guarantees resolved there. This service exposes exactly the operator verbs
 * and nothing that can create work.
 */
@Injectable()
export class QueueInspectionService {
  constructor(private readonly queueAccessor: QueueAccessor) {}

  async summarizeDepths(): Promise<QueueDepth[]> {
    return Promise.all(
      REGISTERED_QUEUE_NAMES.map(async (queueName) => {
        const counts = await this.queueAccessor
          .getQueue(queueName)
          .getJobCounts('waiting', 'active', 'completed', 'failed', 'delayed');
        return {
          name: queueName,
          waiting: counts.waiting ?? 0,
          active: counts.active ?? 0,
          completed: counts.completed ?? 0,
          failed: counts.failed ?? 0,
          delayed: counts.delayed ?? 0,
        };
      }),
    );
  }

  async findJob(
    queueName: QueueName,
    jobId: string,
  ): Promise<InspectedJob | null> {
    const job = await this.queueAccessor.getQueue(queueName).getJob(jobId);
    if (!job) return null;
    return {
      id: String(job.id),
      name: job.name,
      queue: queueName,
      state: await job.getState(),
      attemptsMade: job.attemptsMade,
      timestamp: job.timestamp,
      processedOn: job.processedOn ?? null,
      finishedOn: job.finishedOn ?? null,
      failedReason: job.failedReason ?? null,
      payload: job.data,
    };
  }

  /**
   * Re-runs a failed job.
   *
   * Returns the state it found, so the caller can report a precise conflict.
   * Only `failed` is retryable: re-running an active job duplicates work
   * already in flight, and re-running a completed one repeats a side effect
   * that already succeeded. Handlers must tolerate duplicate delivery anyway,
   * but "the handler copes" is a weaker guarantee than "an operator cannot
   * trigger it".
   */
  async retryFailedJob(
    queueName: QueueName,
    jobId: string,
  ): Promise<{ isRetried: boolean; state: string | null }> {
    const job = await this.loadJob(queueName, jobId);
    if (!job) return { isRetried: false, state: null };

    const state = await job.getState();
    if (state !== 'failed') return { isRetried: false, state };

    await job.retry();
    return { isRetried: true, state };
  }

  /**
   * Removes a job that is still waiting to run.
   *
   * Everything else is refused. BullMQ cannot interrupt a running handler. A
   * completed or failed job has nothing left to cancel, and removing a failed
   * one would destroy the record of the failure and the chance to retry it. A
   * recurring schedule's next run belongs to its scheduler
   * (`recurring-schedule-registry.ts`), which BullMQ does not let anyone remove
   * a job from.
   */
  async cancelJob(
    queueName: QueueName,
    jobId: string,
  ): Promise<{
    isCancelled: boolean;
    state: string | null;
    isScheduled: boolean;
  }> {
    const job = await this.loadJob(queueName, jobId);
    if (!job) return { isCancelled: false, state: null, isScheduled: false };

    const state = await job.getState();
    if (!CANCELLABLE_STATES.has(state)) {
      return { isCancelled: false, state, isScheduled: false };
    }
    if (job.repeatJobKey !== undefined) {
      return { isCancelled: false, state, isScheduled: true };
    }
    try {
      await job.remove();
    } catch (error) {
      // A worker took it between the check and the removal.
      const stateNow = await job.getState();
      if (CANCELLABLE_STATES.has(stateNow)) throw error;
      return { isCancelled: false, state: stateNow, isScheduled: false };
    }
    return { isCancelled: true, state, isScheduled: false };
  }

  private async loadJob(
    queueName: QueueName,
    jobId: string,
  ): Promise<Job | undefined> {
    return this.queueAccessor.getQueue(queueName).getJob(jobId);
  }
}
