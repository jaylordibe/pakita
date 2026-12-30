import { Injectable, Logger } from '@nestjs/common';
import { JobName } from '../../common/queue/job-registry';
import {
  RegisterQueueJobHandler,
  type QueueJobHandler,
} from '../../common/queue/queue-job-handler';
import {
  completedJob,
  type JobOutcome,
} from '../../common/queue/queue-job-outcome';
import { PrismaService } from '../../prisma/prisma.service';
import { OAuthPayloadRetentionPayloadDto } from './dto/oauth-payload-retention-payload.dto';

const UNUSED_CLIENT_DAYS = 30;

/**
 * Deletes MCP OAuth records past their expiry: authorization codes, access
 * and refresh tokens, grants, sign-in interactions and browser sessions.
 * Registered clients have no expiry; one is deleted once nothing it was
 * granted remains and it registered more than `UNUSED_CLIENT_DAYS` ago.
 * Registration is open to anyone, so without this the table only ever grows.
 * An app whose client is gone registers again when its user next signs in.
 *
 * An expired row already authorizes nothing (the adapter reads it as absent);
 * it still names a user and a client, so it goes. A recurring BullMQ job for
 * the same reasons as `RefreshTokenRetentionHandler`, and idempotent the same
 * way: the delete is bounded by `expires_at < now`.
 */
@Injectable()
@RegisterQueueJobHandler()
export class OAuthPayloadRetentionHandler implements QueueJobHandler<OAuthPayloadRetentionPayloadDto> {
  readonly jobName = JobName.MCP_OAUTH_PAYLOAD_RETENTION_V1;
  readonly payloadType = OAuthPayloadRetentionPayloadDto;

  private readonly logger = new Logger(OAuthPayloadRetentionHandler.name);

  constructor(private readonly prisma: PrismaService) {}

  async handle(): Promise<JobOutcome> {
    const deletedCount = await this.runOnce();
    return completedJob(
      deletedCount > 0
        ? `purged ${deletedCount} MCP OAuth record(s)`
        : undefined,
    );
  }

  async runOnce(): Promise<number> {
    const { count: expiredCount } = await this.prisma.oAuthPayload.deleteMany({
      where: { expiresAt: { lt: new Date() } },
    });
    // After the sweep above, so a client whose last grant just expired counts
    // as unused.
    const unusedClientCount = await this.prisma.$executeRaw`
      DELETE FROM "oauth_payloads" AS "client"
      WHERE "client"."model" = 'Client'
        AND "client"."created_at" < now() - make_interval(days => ${UNUSED_CLIENT_DAYS}::int)
        AND NOT EXISTS (
          SELECT 1 FROM "oauth_payloads" AS "issued"
          WHERE "issued"."model" <> 'Client'
            -- A sign-in under way names its client in the request it came with.
            AND "client"."id" IN (
              "issued"."payload" ->> 'clientId',
              "issued"."payload" #>> '{params,client_id}'
            )
        )
    `;
    const count = expiredCount + unusedClientCount;
    if (count > 0) {
      this.logger.log(
        `Purged ${expiredCount} expired MCP OAuth record(s) and ${unusedClientCount} unused client(s)`,
      );
    }
    return count;
  }
}
