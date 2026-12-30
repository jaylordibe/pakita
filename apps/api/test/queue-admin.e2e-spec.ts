import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { type Job, Queue, Worker } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { SeededRoleName } from '../src/common/enums/seeded-role-name.enum';
import { JobName } from '../src/common/queue/job-registry';
import { QueueName } from '../src/common/queue/queue-registry';
import { PrismaService } from '../src/prisma/prisma.service';
import { truncateAll } from './setup/db';
import {
  createRegularUser,
  createUser,
  seedRbacCatalog,
  SeededUser,
} from './setup/rbac';
import { createTestApp } from './setup/test-app';

const QUEUE = QueueName.MAINTENANCE;

/** Cancelling and retrying background jobs over HTTP. */
describe('Queue administration (e2e)', () => {
  let app: INestApplication<App>;
  let queue: Queue;
  let engineer: SeededUser;

  beforeAll(async () => {
    app = await createTestApp();
    queue = app.get<Queue>(getQueueToken(QUEUE));
  });

  beforeEach(async () => {
    await truncateAll(app);
    await seedRbacCatalog(app);
    engineer = await createUser(app, {
      email: 'engineer@example.com',
      roles: [SeededRoleName.PLATFORM_ENGINEER],
    });
  });

  afterAll(async () => {
    await app.close();
  });

  const send = (
    user: SeededUser,
    method: 'get' | 'post' | 'delete',
    path: string,
  ) =>
    request(app.getHttpServer())
      [method](`/api/queues${path}`)
      .set('Authorization', `Bearer ${user.token}`);
  const pathOf = (jobId: string | undefined) => `/${QUEUE}/jobs/${jobId}`;
  const addJob = (options: object = {}) =>
    queue.add(JobName.MAINTENANCE_QUEUE_HEARTBEAT_V1, {}, options);

  async function failedJob(
    add: () => Promise<Job | undefined> = () => addJob({ attempts: 1 }),
  ): Promise<Job> {
    const job = await add();
    if (!job) throw new Error('no job was added');
    const worker = new Worker(
      QUEUE,
      () => Promise.reject(new Error('the job failed')),
      { connection: queue.opts.connection, prefix: queue.opts.prefix },
    );
    try {
      await new Promise<void>((resolve) => {
        worker.on('failed', () => resolve());
      });
    } finally {
      await worker.close();
    }
    return job;
  }

  it('is refused to anyone who does not run the platform’s jobs', async () => {
    const person = await createRegularUser(app);
    const job = await addJob();
    await send(person, 'get', '').expect(403);
    await send(person, 'delete', pathOf(job.id)).expect(403);
    await send(person, 'post', `${pathOf(job.id)}/retry`).expect(403);
  });

  it.each([
    ['waiting', {}],
    ['delayed', { delay: 60_000 }],
    ['prioritized', { priority: 5 }],
  ])('cancels a %s job and audits it', async (_state, options) => {
    const job = await addJob(options);
    await send(engineer, 'delete', pathOf(job.id)).expect(204);
    await send(engineer, 'get', pathOf(job.id)).expect(404);
    expect(
      await app.get(PrismaService).auditLog.count({
        where: { actorId: engineer.id },
      }),
    ).toBe(1);
  });

  it('keeps a failed job, which can still be retried', async () => {
    const job = await failedJob();
    await send(engineer, 'delete', pathOf(job.id)).expect(409);
    await send(engineer, 'get', pathOf(job.id)).expect(200);

    await send(engineer, 'post', `${pathOf(job.id)}/retry`).expect(204);
    expect(await job.getState()).toBe('waiting');
  });

  it('keeps the next run of a recurring schedule (409, not 500)', async () => {
    const next = await queue.upsertJobScheduler(
      'test-schedule',
      { every: 60_000 },
      { name: JobName.MAINTENANCE_QUEUE_HEARTBEAT_V1, data: {} },
    );
    await send(
      engineer,
      'delete',
      pathOf(encodeURIComponent(next?.id ?? '')),
    ).expect(409);
    expect(await queue.getJobSchedulersCount()).toBe(1);
  });

  it('says a failed run of a recurring schedule has failed', async () => {
    const job = await failedJob(() =>
      queue.upsertJobScheduler(
        'failing-schedule',
        { every: 60_000 },
        {
          name: JobName.MAINTENANCE_QUEUE_HEARTBEAT_V1,
          data: {},
          opts: { attempts: 1 },
        },
      ),
    );
    const refused = await send(
      engineer,
      'delete',
      pathOf(encodeURIComponent(job.id ?? '')),
    ).expect(409);
    expect((refused.body as { message: string }).message).toContain('"failed"');
  });

  it('answers 404 for a job that does not exist', async () => {
    await send(engineer, 'delete', pathOf('missing')).expect(404);
  });
});
