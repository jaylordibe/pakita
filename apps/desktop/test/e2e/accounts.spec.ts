import {
  type ElectronApplication,
  expect,
  type Page,
  test,
} from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { launchApp } from './support/launch';
import { startTestApi, type TestApi } from './support/test-api';

// Without email, a church server gets its people this way: the administrator
// (who belongs to no church, and works on the Server screen) creates an
// account and passes on a one-time password; the person signs in, must choose
// their own, and joins a church with an invitation code a church owner passed
// on — or the church's owner creates the account, already in the church. The
// administrator also starts churches, naming their owners.

test.describe.configure({ mode: 'serial' });

const NEW_EMAIL = `newcomer-${process.pid}@example.org`;
const MEMBER_EMAIL = `member-${process.pid}@example.org`;
const ENGINEER_EMAIL = `engineer-${process.pid}@example.org`;
const OWN_PASSWORD = 'my-own-password-7';

let api: TestApi;
let userDataDirectory: string;
let application: ElectronApplication;
let operator: Page;
let temporaryPassword: string;

async function signIn(identifier: string, password: string): Promise<void> {
  await operator.getByTestId('sign-in-identifier').fill(identifier);
  await operator.getByTestId('sign-in-password').fill(password);
  await operator.getByRole('button', { name: 'Sign in' }).click();
}

async function signOut(): Promise<void> {
  await operator.getByTestId('account-menu').click();
  await operator.getByRole('menuitem', { name: 'Sign out' }).click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();
}

test.beforeAll(async () => {
  api = await startTestApi();
  userDataDirectory = mkdtempSync(join(tmpdir(), 'pakita-accounts-'));
  ({ application, operator } = await launchApp(userDataDirectory));
  await operator.getByTestId('server-address').fill(api.origin);
  await operator.getByRole('button', { name: 'Connect' }).click();
});

test.afterAll(async () => {
  await application?.close();
  await api?.dispose();
  rmSync(userDataDirectory, { recursive: true, force: true });
});

async function choosePassword(temporary: string): Promise<void> {
  await operator.getByTestId('change-password-current').fill(temporary);
  await operator.getByTestId('change-password-new').fill(OWN_PASSWORD);
  await operator.getByTestId('change-password-confirmation').fill(OWN_PASSWORD);
  await operator.getByTestId('change-password-submit').click();
}

test('the administrator lands on the Server screen, never the church list', async () => {
  await signIn(api.administrator.identifier, api.administrator.password);
  await expect(operator.getByTestId('tab-churches')).toBeVisible();
  await expect(
    operator.getByTestId(`church-${api.workspace.slug}`),
  ).toBeVisible();
  await expect(operator.getByTestId('invitation-code')).toHaveCount(0);
  await expect(operator.getByTestId('sync-status')).toHaveCount(0);
});

test('the administrator creates an account and is shown its one-time password', async () => {
  await operator.getByTestId('tab-people').click();

  await operator.getByTestId('account-new').click();
  await operator.getByTestId('account-first-name').fill('Nora');
  await operator.getByTestId('account-last-name').fill('Newcomer');
  await operator.getByTestId('account-email').fill(NEW_EMAIL);
  await operator.getByTestId('account-create').click();

  temporaryPassword = (await operator
    .getByTestId('issued-secret')
    .textContent())!.trim();
  expect(temporaryPassword).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  await operator.getByTestId('issued-done').click();
  // Each account says what it belongs to: the new one, nothing yet.
  await expect(
    operator
      .getByTestId(`account-${NEW_EMAIL}`)
      .getByTestId('account-affiliation'),
  ).toHaveText('No church');
  await expect(
    operator
      .getByTestId(`account-${api.administrator.identifier}`)
      .getByTestId('account-affiliation'),
  ).toHaveText('platform admin');
  await expect(
    operator
      .getByTestId(`account-${api.owner.identifier}`)
      .getByTestId('account-affiliation'),
  ).toHaveText(`${api.workspace.name} · owner`);
  await signOut();
});

test('a church member sees no People tab', async () => {
  await signIn(api.owner.identifier, api.owner.password);
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await expect(operator.getByTestId('tab-members')).toBeVisible();
  await expect(operator.getByTestId('tab-people')).toHaveCount(0);
});

let invitationCode: string;

test('the church owner invites the new account and is shown a code', async () => {
  await operator.getByTestId('tab-members').click();
  await operator.getByTestId('invite-identifier').fill(NEW_EMAIL);
  // The least privileged role is preselected, never the owner's own.
  await expect(
    operator.getByTestId('invite-role').locator('option:checked'),
  ).toHaveText('staff');
  await operator.getByTestId('invite-create').click();
  invitationCode = (await operator
    .getByTestId('issued-secret')
    .textContent())!.trim();
  expect(invitationCode.length).toBeGreaterThanOrEqual(20);
  await operator.getByTestId('issued-done').click();
  await expect(operator.getByText('Nora Newcomer')).toBeVisible();
  await signOut();
});

test('the new person must choose their own password before anything else', async () => {
  await signIn(NEW_EMAIL, temporaryPassword);
  await choosePassword(temporaryPassword);

  // The administrator's password no longer signs in.
  await expect(operator.getByTestId('invitation-code')).toBeVisible();
  const refused = await fetch(`${api.origin}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      identifier: NEW_EMAIL,
      password: temporaryPassword,
    }),
  });
  expect(refused.status).toBe(401);
});

test('someone with no church yet can sign out from the church list', async () => {
  await operator.getByTestId('sign-out').click();
  await expect(operator.getByTestId('sign-in-identifier')).toBeVisible();
  await signIn(NEW_EMAIL, OWN_PASSWORD);
  await expect(operator.getByTestId('invitation-code')).toBeVisible();
});

test('joins the church with the invitation code', async () => {
  await operator.getByTestId('invitation-code').fill(invitationCode);
  await operator.getByTestId('invitation-join').click();
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  const members = await api.request<{
    data: Array<{ user: { email: string } | null }>;
  }>('GET', `/api/workspaces/${api.workspace.id}/memberships`);
  expect(members.data.map((member) => member.user?.email)).toContain(NEW_EMAIL);
});

test("the church's owner creates an account, which arrives already in the church", async () => {
  await signOut();
  await signIn(api.owner.identifier, api.owner.password);
  await operator.getByTestId('tab-members').click();
  await operator.getByTestId('member-first-name').fill('Ruth');
  await operator.getByTestId('member-last-name').fill('Member');
  await operator.getByTestId('member-email').fill(MEMBER_EMAIL);
  // The least privileged role is preselected.
  await expect(
    operator.getByTestId('member-role').locator('option:checked'),
  ).toHaveText('staff');
  await operator.getByTestId('member-create').click();
  const memberPassword = (await operator
    .getByTestId('issued-secret')
    .textContent())!.trim();
  expect(memberPassword).toMatch(/^[a-z2-9]{4}(-[a-z2-9]{4}){3}$/);
  await operator.getByTestId('issued-copy').click();
  await expect(operator.getByTestId('issued-copy')).toHaveText('Copied');
  // Another account before Done: its password starts uncopied, since the
  // clipboard still holds the first one.
  await operator.getByTestId('member-first-name').fill('Naomi');
  await operator.getByTestId('member-last-name').fill('Member');
  await operator
    .getByTestId('member-email')
    .fill(`second-member-${process.pid}@example.org`);
  await operator.getByTestId('member-create').click();
  await expect(operator.getByTestId('issued-secret')).not.toHaveText(
    memberPassword,
  );
  await expect(operator.getByTestId('issued-copy')).toHaveText('Copy');
  await operator.getByTestId('issued-done').click();
  await signOut();

  await signIn(MEMBER_EMAIL, memberPassword);
  await choosePassword(memberPassword);
  // No invitation code: the church opens straight away.
  await expect(operator.getByTestId('sync-status')).toContainText('Synced');
  await expect(operator.getByTestId('tab-members')).toHaveCount(0);
  await signOut();
});

test('the administrator starts a church, naming its owner, and later replaces the owner', async () => {
  await signIn(api.administrator.identifier, api.administrator.password);
  await operator.getByTestId('church-new').click();
  await operator.getByTestId('church-name').fill('Grace Church East');
  // The owner is chosen from the server's accounts; until one is, there is
  // nothing to create. The server's own staff are never offered.
  await expect(operator.getByTestId('church-create')).toBeDisabled();
  // Suggestions come from the server as the administrator types: an account
  // created after this screen opened is offered too.
  const LATE_EMAIL = `late-${process.pid}@example.org`;
  await api.adminRequest('POST', '/api/users', {
    email: LATE_EMAIL,
    firstName: 'Lena',
    lastName: 'Latecomer',
    password: 'first-password-1',
  });
  await operator.getByTestId('church-owner-email').fill('latecomer');
  await expect(operator.getByTestId('church-owner-email-option')).toHaveText([
    new RegExp(LATE_EMAIL),
  ]);
  await operator.getByTestId('church-owner-email').fill('example');
  await expect(
    operator
      .getByTestId('church-owner-email-option')
      .filter({ hasText: api.owner.identifier }),
  ).toHaveCount(1);
  await expect(
    operator
      .getByTestId('church-owner-email-option')
      .filter({ hasText: api.administrator.identifier }),
  ).toHaveCount(0);
  // Typing a whole address chooses its account.
  await operator.getByTestId('church-owner-email').fill(api.owner.identifier);
  await operator.getByTestId('church-create').click();
  await expect(operator.getByTestId('church-notice')).toContainText(
    `(${api.owner.identifier}) owns it`,
  );
  await expect(operator.getByTestId('church-grace-church-east')).toBeVisible();
  await expect(operator.getByTestId('church-owner')).toContainText(
    api.owner.identifier,
  );

  // Part of a name is enough: choose from the suggestions.
  await operator.getByTestId('church-new-owner').fill('Nora');
  await operator
    .getByTestId('church-new-owner-option')
    .filter({ hasText: NEW_EMAIL })
    .click();
  await expect(operator.getByTestId('church-new-owner')).toHaveValue(NEW_EMAIL);
  await operator.getByTestId('church-replace-owner').click();
  await expect(operator.getByTestId('church-notice')).toContainText(
    `${NEW_EMAIL} now owns Grace Church East`,
  );
  await expect(operator.getByTestId('church-owner')).toContainText(NEW_EMAIL);
  // The picker is cleared for the next change.
  await expect(operator.getByTestId('church-new-owner')).toHaveValue('');

  const churches = await api.adminRequest<{
    data: Array<{ id: string; slug: string }>;
  }>('GET', '/api/workspaces?perPage=100');
  const east = churches.data.find(
    (church) => church.slug === 'grace-church-east',
  );
  const members = await api.adminRequest<{
    data: Array<{ user: { email: string }; role: { name: string } }>;
  }>('GET', `/api/workspaces/${east!.id}/memberships`);
  expect(
    members.data.map((member) => [member.user.email, member.role.name]),
  ).toEqual(
    expect.arrayContaining([
      [NEW_EMAIL, 'workspace_owner'],
      [api.owner.identifier, 'workspace_admin'],
    ]),
  );
  // The administrator joined neither church.
  expect(
    members.data.some(
      (member) => member.user.email === api.administrator.identifier,
    ),
  ).toBe(false);

  // People shows every church the new owner belongs to.
  await operator.getByTestId('tab-people').click();
  await operator.getByTestId(`account-${NEW_EMAIL}`).click();
  const belongs = operator.getByTestId('account-belongs');
  await expect(belongs).toContainText('Grace Church East · owner');
  await expect(belongs).toContainText(`${api.workspace.name} · staff`);
  await expect(
    operator
      .getByTestId(`account-${NEW_EMAIL}`)
      .getByTestId('account-affiliation'),
  ).toContainText('+1 more');
  await signOut();
});

test("the administrator corrects a person's name, email and username", async () => {
  const MISTYPED_EMAIL = `mistyped-${process.pid}@example.org`;
  const CORRECTED_EMAIL = `corrected-${process.pid}@example.org`;
  await api.adminRequest('POST', '/api/users', {
    email: MISTYPED_EMAIL,
    firstName: 'Marc',
    lastName: 'Mistyped',
    password: 'first-password-1',
  });
  await signIn(api.administrator.identifier, api.administrator.password);
  await operator.getByTestId('tab-people').click();
  await operator.getByTestId(`account-${MISTYPED_EMAIL}`).click();

  await operator.getByTestId('account-edit').click();
  await expect(operator.getByTestId('account-first-name')).toHaveValue('Marc');
  await expect(operator.getByTestId('account-email')).toHaveValue(
    MISTYPED_EMAIL,
  );
  // An email another account has is refused, and the form stays open.
  await operator.getByTestId('account-email').fill(api.owner.identifier);
  await expect(operator.getByTestId('account-email-change-note')).toBeVisible();
  await operator.getByTestId('account-save').click();
  await expect(operator.getByRole('alert')).toBeVisible();
  await expect(operator.getByTestId('account-save')).toBeVisible();

  await operator.getByTestId('account-first-name').fill('Mark');
  await operator.getByTestId('account-last-name').fill('Corrected');
  await operator.getByTestId('account-email').fill(CORRECTED_EMAIL);
  await operator.getByTestId('account-username').fill(`mark-${process.pid}`);
  await operator.getByTestId('account-save').click();

  await expect(
    operator.getByRole('heading', { name: 'Mark Corrected' }),
  ).toBeVisible();
  await expect(operator.getByRole('alert')).toHaveCount(0);
  await expect(
    operator.getByTestId(`account-${CORRECTED_EMAIL}`),
  ).toContainText('Mark Corrected');
  await expect(operator.getByTestId(`account-${MISTYPED_EMAIL}`)).toHaveCount(
    0,
  );

  // The person signs in with the new email; the old one is gone.
  const signInWith = (identifier: string) =>
    fetch(`${api.origin}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ identifier, password: 'first-password-1' }),
    });
  expect((await signInWith(CORRECTED_EMAIL)).ok).toBe(true);
  expect((await signInWith(MISTYPED_EMAIL)).status).toBe(401);

  // A username, once set, can be changed but not left empty.
  await operator.getByTestId('account-edit').click();
  await expect(operator.getByTestId('account-username')).toHaveAttribute(
    'required',
    '',
  );
  await operator.getByTestId('account-edit-cancel').click();
  await signOut();
});

test('platform staff without administration see what their role is for, and no church', async () => {
  const engineer = await api.adminRequest<{ id: string }>(
    'POST',
    '/api/users',
    {
      email: ENGINEER_EMAIL,
      firstName: 'Eli',
      lastName: 'Engineer',
      password: 'first-password-1',
    },
  );
  const roles = await api.adminRequest<{
    data: Array<{ id: string; name: string }>;
  }>('GET', '/api/roles?scope=platform&perPage=100');
  await api.adminRequest('POST', `/api/users/${engineer.id}/roles`, {
    roleId: roles.data.find((role) => role.name === 'platform_engineer')!.id,
  });

  await signIn(ENGINEER_EMAIL, 'first-password-1');
  await choosePassword('first-password-1');
  await expect(operator.getByTestId('server-staff-note')).toBeVisible();
  await expect(operator.getByTestId('tab-churches')).toHaveCount(0);
  await expect(operator.getByTestId('invitation-code')).toHaveCount(0);
});
