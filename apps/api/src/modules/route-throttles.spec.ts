import { SIGN_IN_ADDRESS_THROTTLE } from '../common/util/login-throttle.util';
import { AppVersionsController } from './app-versions/app-versions.controller';
import { EnumsController } from './enums/enums.controller';
import { PublicController } from './public/public.controller';
import { SyncController } from './sync/sync.controller';
import { WorkspaceMembershipsController } from './workspaces/memberships/workspace-memberships.controller';

// The e2e suite runs with throttling skipped (`skipIf: isTest` in AppModule),
// so per-route limits are pinned here instead. The key is @nestjs/throttler's
// own metadata name; if the library renames it, these read `undefined` and
// fail loudly rather than pass.
const THROTTLER_LIMIT_KEY = 'THROTTLER:LIMITdefault';
const THROTTLER_TTL_KEY = 'THROTTLER:TTLdefault';

/** The limit, once its window is known to be a minute. */
function limitAMinuteOf(
  controller: { prototype: object },
  handlerName: string,
): unknown {
  const handler = Object.getOwnPropertyDescriptor(
    controller.prototype,
    handlerName,
  )?.value as object;
  expect(Reflect.getMetadata(THROTTLER_TTL_KEY, handler)).toBe(60_000);
  return Reflect.getMetadata(THROTTLER_LIMIT_KEY, handler) as unknown;
}

describe('Route throttles', () => {
  it('adding a member by email, which tells whether an account exists, allows 20 a minute', () => {
    expect(limitAMinuteOf(WorkspaceMembershipsController, 'create')).toBe(20);
  });

  it('the sync feed allows a large first download', () => {
    expect(limitAMinuteOf(SyncController, 'findChanges')).toBe(600);
  });

  it('the public surface allows as much as sign-in does from one address', () => {
    expect(Reflect.getMetadata(THROTTLER_LIMIT_KEY, PublicController)).toBe(
      SIGN_IN_ADDRESS_THROTTLE.limit,
    );
    expect(Reflect.getMetadata(THROTTLER_TTL_KEY, PublicController)).toBe(
      SIGN_IN_ADDRESS_THROTTLE.ttl,
    );
  });

  it.each(['findPaginated', 'findLatest', 'findById'])(
    'public app-versions %s allows 60 a minute',
    (handlerName) => {
      expect(limitAMinuteOf(AppVersionsController, handlerName)).toBe(60);
    },
  );

  it('every enums route allows 60 a minute', () => {
    const handlerNames = Object.getOwnPropertyNames(
      EnumsController.prototype,
    ).filter(
      (name) =>
        name !== 'constructor' &&
        Reflect.hasMetadata(
          'path',
          Object.getOwnPropertyDescriptor(EnumsController.prototype, name)
            ?.value as object,
        ),
    );
    expect(handlerNames.length).toBeGreaterThan(1);
    for (const handlerName of handlerNames) {
      expect(limitAMinuteOf(EnumsController, handlerName)).toBe(60);
    }
  });
});
