import { ConfigService } from '@nestjs/config';
import { SignInDeviceTokenService } from './sign-in-device-token.service';

const serviceWith = (secret: string) =>
  new SignInDeviceTokenService(new ConfigService({ jwt: { secret } }));

const CUTOFF = new Date('2026-01-01T00:00:00Z');
const USER_1 = { id: 'user-1', passwordChangedAt: CUTOFF };
const USER_2 = { id: 'user-2', passwordChangedAt: CUTOFF };

describe('SignInDeviceTokenService', () => {
  const service = serviceWith('a-jwt-secret-for-the-spec');

  it('recognises a token it issued for the same account', () => {
    const token = service.issue(USER_1);
    expect(service.deviceIdFor(USER_1, [token])).toEqual(expect.any(String));
  });

  it('recognises a token for an account that has never had a cutoff', () => {
    const account = { id: 'user-1', passwordChangedAt: null };
    expect(service.deviceIdFor(account, [service.issue(account)])).toEqual(
      expect.any(String),
    );
  });

  it('gives each sign-in a different device', () => {
    const first = service.deviceIdFor(USER_1, [service.issue(USER_1)]);
    const second = service.deviceIdFor(USER_1, [service.issue(USER_1)]);
    expect(first).not.toBe(second);
  });

  it('ignores a token for another account, and finds the right one among several', () => {
    const others = service.issue(USER_2);
    const own = service.issue(USER_1);
    expect(service.deviceIdFor(USER_1, [others])).toBeNull();
    expect(service.deviceIdFor(USER_1, [others, own])).toBe(own.split('.')[1]);
  });

  it.each([
    ['moved', new Date(CUTOFF.getTime() + 1000)],
    ['cleared', null],
  ])(
    'ignores a token issued before the session cutoff was %s',
    (_label, passwordChangedAt) => {
      const token = service.issue(USER_1);
      expect(
        service.deviceIdFor({ id: 'user-1', passwordChangedAt }, [token]),
      ).toBeNull();
    },
  );

  it('ignores a token issued before the account had a cutoff, once it has one', () => {
    const token = service.issue({ id: 'user-1', passwordChangedAt: null });
    expect(service.deviceIdFor(USER_1, [token])).toBeNull();
  });

  it.each([
    ['a tampered device id', (token: string) => token.replace('.', '.x')],
    [
      'a token moved to another account',
      (token: string) => token.replace('user-1', 'user-2'),
    ],
    ['a truncated signature', (token: string) => token.slice(0, -2)],
    ['an extra segment', (token: string) => `${token}.extra`],
    ['garbage', () => 'not-a-token'],
  ])('refuses %s', (_label, alter) => {
    const altered = alter(service.issue(USER_1));
    expect(service.deviceIdFor(USER_1, [altered])).toBeNull();
    expect(service.deviceIdFor(USER_2, [altered])).toBeNull();
  });

  it('refuses a token signed under another secret', () => {
    const foreign = serviceWith('another-secret').issue(USER_1);
    expect(service.deviceIdFor(USER_1, [foreign])).toBeNull();
  });
});
