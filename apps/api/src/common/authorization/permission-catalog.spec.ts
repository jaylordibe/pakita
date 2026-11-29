import { PermissionOwnership } from '../enums/permission-ownership.enum';
import { RoleScope } from '../enums/role-scope.enum';
import { SeededRoleName } from '../enums/seeded-role-name.enum';
import {
  AUTHENTICATED_USER_PERMISSIONS,
  PERMISSION_CATALOG,
  ROLE_DEFINITION_CATALOG,
  permissionName,
} from './permission-catalog';
import { isOwnableSubject, isTenantScopedSubject } from './subject-key';

describe('permissionName', () => {
  it('derives a dotted lowercase slug, omitting the suffix for ANY', () => {
    expect(
      permissionName({
        scope: RoleScope.PLATFORM,
        subject: 'User',
        action: 'update',
        ownership: PermissionOwnership.ANY,
      }),
    ).toBe('platform.user.update');
  });

  it('appends `.own` for ownership-scoped permissions', () => {
    expect(
      permissionName({
        scope: RoleScope.PLATFORM,
        subject: 'DeviceToken',
        action: 'manage',
        ownership: PermissionOwnership.OWN,
      }),
    ).toBe('platform.device_token.manage.own');
  });

  it('snake-cases compound subjects and actions', () => {
    expect(
      permissionName({
        scope: RoleScope.WORKSPACE,
        subject: 'WorkspaceMembership',
        action: 'assignRole',
        ownership: PermissionOwnership.ANY,
      }),
    ).toBe('workspace.workspace_membership.assign_role');
  });
});

describe('PERMISSION_CATALOG', () => {
  it('has no duplicate (scope, action, subject, ownership) tuples', () => {
    const names = PERMISSION_CATALOG.map(permissionName);
    expect(new Set(names).size).toBe(names.length);
  });

  it('scopes every OWN permission to a subject with a known owner column', () => {
    for (const permission of PERMISSION_CATALOG) {
      if (permission.ownership === PermissionOwnership.OWN) {
        expect(isOwnableSubject(permission.subject)).toBe(true);
      }
    }
  });

  it('scopes every WORKSPACE permission to a subject with a known tenant column', () => {
    for (const permission of PERMISSION_CATALOG) {
      if (permission.scope === RoleScope.WORKSPACE) {
        expect(isTenantScopedSubject(permission.subject)).toBe(true);
      }
    }
  });

  it('marks every WORKSPACE permission as ANY (its condition is the tenant)', () => {
    for (const permission of PERMISSION_CATALOG) {
      if (permission.scope === RoleScope.WORKSPACE) {
        expect(permission.ownership).toBe(PermissionOwnership.ANY);
      }
    }
  });
});

describe('ROLE_DEFINITION_CATALOG', () => {
  const roleEntries = Object.entries(ROLE_DEFINITION_CATALOG) as Array<
    [SeededRoleName, (typeof ROLE_DEFINITION_CATALOG)[SeededRoleName]]
  >;

  it('defines every seeded role exactly once', () => {
    expect(roleEntries.map(([name]) => name).sort()).toEqual(
      Object.values(SeededRoleName).sort(),
    );
  });

  it('grants only permissions that exist in PERMISSION_CATALOG', () => {
    const catalogNames = new Set(PERMISSION_CATALOG.map(permissionName));
    for (const [roleName, definition] of roleEntries) {
      for (const permission of definition.permissions) {
        expect({
          roleName,
          permission: permissionName(permission),
          known: catalogNames.has(permissionName(permission)),
        }).toEqual({
          roleName,
          permission: permissionName(permission),
          known: true,
        });
      }
    }
  });

  it('grants each role only permissions from its own scope', () => {
    for (const [roleName, definition] of roleEntries) {
      for (const permission of definition.permissions) {
        expect({ roleName, scope: permission.scope }).toEqual({
          roleName,
          scope: definition.scope,
        });
      }
    }
  });

  it('never grants `manage` on a WORKSPACE-scoped role, owner included', () => {
    // `manage` is CASL's wildcard. On `WorkspaceMembership` it silently includes
    // `assignRole`, `suspend`, and `transferOwnership`; on `Workspace` it
    // includes `delete`. The owner legitimately holds all of those TODAY, so
    // `manage` would be equivalent right now — and would silently grant
    // whatever verb is added to the vocabulary NEXT, to every workspace role
    // holding it, with nobody reviewing that decision.
    //
    // That is why this is a guard rather than a style check. The failure mode
    // is not a bad grant someone writes; it is a good grant that widens later,
    // when the person adding the verb has no reason to look here.
    for (const [roleName, definition] of roleEntries) {
      if (definition.scope !== RoleScope.WORKSPACE) continue;
      const wildcardGrants = definition.permissions
        .filter((permission) => permission.action === 'manage')
        .map(permissionName);
      expect({ roleName, wildcardGrants }).toEqual({
        roleName,
        wildcardGrants: [],
      });
    }
  });

  it('never grants a role a permission every authenticated user already has', () => {
    // AUTHENTICATED_USER_PERMISSIONS are injected by `AbilityFactory` for every
    // caller. A role that also lists one compiles a SECOND, identical CASL rule
    // into that user's ability: harmless in outcome, but it bloats every
    // generated `where` clause and the packed rule set shipped to clients, and
    // it reads as though the role confers access that others lack.
    const intrinsic = new Set(
      AUTHENTICATED_USER_PERMISSIONS.map(permissionName),
    );
    for (const [roleName, definition] of roleEntries) {
      const redundant = definition.permissions
        .map(permissionName)
        .filter((name) => intrinsic.has(name));
      expect({ roleName, redundant }).toEqual({ roleName, redundant: [] });
    }
  });

  it('keeps every intrinsic permission ownership-scoped or a shared vocabulary read', () => {
    // The one rule that makes AUTHENTICATED_USER_PERMISSIONS safe: nothing here
    // may reach into a tenant. An `ANY`-ownership grant on a tenant-scoped
    // subject would hand every registered account authority inside every
    // workspace on the platform.
    const SHARED_VOCABULARY_SUBJECTS = new Set(['Role', 'Permission']);
    // Content shared by the whole installation, never by one tenant: a
    // church's Bible licence covers all its branches. Reading only.
    const INSTALLATION_SHARED_SUBJECTS = new Set(['BibleTranslation']);
    for (const permission of AUTHENTICATED_USER_PERMISSIONS) {
      const isSafe =
        permission.ownership === PermissionOwnership.OWN ||
        SHARED_VOCABULARY_SUBJECTS.has(permission.subject) ||
        (permission.action === 'read' &&
          INSTALLATION_SHARED_SUBJECTS.has(permission.subject));
      expect({ permission: permissionName(permission), isSafe }).toEqual({
        permission: permissionName(permission),
        isSafe: true,
      });
    }
  });

  it('withholds platform role assignment from every role except PLATFORM_ADMIN', () => {
    // The separation the platform role split exists to create: PLATFORM_ENGINEER
    // is the highest TECHNICAL authority and must not be able to promote itself
    // — or anyone — into governance.
    for (const [roleName, definition] of roleEntries) {
      const grantsRoleAssignment = definition.permissions.some(
        (permission) =>
          permission.action === 'assignRole' && permission.subject === 'User',
      );
      expect({ roleName, grantsRoleAssignment }).toEqual({
        roleName,
        grantsRoleAssignment: roleName === SeededRoleName.PLATFORM_ADMIN,
      });
    }
  });

  it('withholds the audit trail from every support role', () => {
    // `audit_logs.metadata` carries IP addresses, user agents, parsed device
    // fingerprints, and Cloudflare geolocation for every account on the
    // platform. Support roles are the most widely staffed and the least
    // appropriate default holders of that.
    //
    // Investigative access stays with PLATFORM_ENGINEER and, through
    // `manage all`, PLATFORM_ADMIN. If a project needs support-side
    // visibility it should add a SANITIZED endpoint rather than granting
    // this permission — which is why this is a guard rather than a comment.
    const supportRoles = [
      SeededRoleName.PLATFORM_TECHNICAL_SUPPORT,
      SeededRoleName.PLATFORM_APP_SUPPORT,
    ];
    for (const roleName of supportRoles) {
      const readsAuditLog = ROLE_DEFINITION_CATALOG[roleName].permissions.some(
        (permission) =>
          permission.action === 'read' && permission.subject === 'AuditLog',
      );
      expect({ roleName, readsAuditLog }).toEqual({
        roleName,
        readsAuditLog: false,
      });
    }
  });

  it('withholds raw queue payloads from every support role', () => {
    // `readPayload QueueJob` is what makes "sanitized diagnostic visibility"
    // enforceable. Support roles investigate failures; they do not read the
    // user data those failures carry.
    const supportRoles = [
      SeededRoleName.PLATFORM_TECHNICAL_SUPPORT,
      SeededRoleName.PLATFORM_APP_SUPPORT,
    ];
    for (const roleName of supportRoles) {
      const readsPayloads = ROLE_DEFINITION_CATALOG[roleName].permissions.some(
        (permission) => permission.action === 'readPayload',
      );
      expect({ roleName, readsPayloads }).toEqual({
        roleName,
        readsPayloads: false,
      });
    }
  });

  it('grants `manage all` to no role, PLATFORM_ADMIN included', () => {
    // `manage all` would reach every workspace's content and silently grant
    // whatever subject is added next. The admin's authority is named verb by
    // verb instead.
    for (const [roleName, definition] of roleEntries) {
      const hasManageAll = definition.permissions.some(
        (permission) => permission.subject === 'all',
      );
      expect({ roleName, hasManageAll }).toEqual({
        roleName,
        hasManageAll: false,
      });
    }
    expect(
      PERMISSION_CATALOG.some((permission) => permission.subject === 'all'),
    ).toBe(false);
  });

  it("keeps every platform role out of a workspace's content and roster writes", () => {
    // Platform accounts run the server and never belong to a church. They may
    // READ the roster ("who belongs where"); they may not change it, and they
    // may not touch a church's library at all.
    const CHURCH_CONTENT_SUBJECTS = new Set([
      'Song',
      'DefaultStyle',
      'Background',
      'Playlist',
    ]);
    const ROSTER_SUBJECTS = new Set([
      'WorkspaceMembership',
      'WorkspaceInvitation',
    ]);
    for (const [roleName, definition] of roleEntries) {
      if (definition.scope !== RoleScope.PLATFORM) continue;
      const intrusions = definition.permissions
        .filter(
          (permission) =>
            CHURCH_CONTENT_SUBJECTS.has(permission.subject) ||
            (ROSTER_SUBJECTS.has(permission.subject) &&
              permission.action !== 'read'),
        )
        .map(permissionName);
      expect({ roleName, intrusions }).toEqual({ roleName, intrusions: [] });
    }
  });

  it('lets only PLATFORM_ADMIN create a workspace', () => {
    const creators = roleEntries
      .filter(([, definition]) =>
        definition.permissions.some(
          (permission) =>
            permission.action === 'create' &&
            permission.subject === 'Workspace',
        ),
      )
      .map(([roleName]) => roleName);
    expect(creators).toEqual([SeededRoleName.PLATFORM_ADMIN]);
  });

  // `GET /users` names the workspaces each account belongs to. That shows a
  // reader nothing new only while every role that may list accounts may also
  // read every workspace.
  it('lets every role that reads any account also read any workspace', () => {
    const grantsAny = (
      definition: (typeof roleEntries)[number][1],
      subject: string,
    ) =>
      definition.permissions.some(
        (permission) =>
          permission.action === 'read' &&
          permission.subject === subject &&
          permission.ownership === PermissionOwnership.ANY,
      );
    const accountReaders = roleEntries.filter(([, definition]) =>
      grantsAny(definition, 'User'),
    );
    expect(accountReaders.length).toBeGreaterThan(0);
    for (const [roleName, definition] of accountReaders) {
      expect({
        roleName,
        readsAnyWorkspace: grantsAny(definition, 'Workspace'),
      }).toEqual({ roleName, readsAnyWorkspace: true });
    }
  });

  it('lets only a workspace owner or admin create accounts for their people', () => {
    const creators = roleEntries
      .filter(([, definition]) =>
        definition.permissions.some(
          (permission) =>
            permission.action === 'createAccount' &&
            permission.subject === 'WorkspaceMembership',
        ),
      )
      .map(([roleName]) => roleName)
      .sort();
    expect(creators).toEqual(
      [SeededRoleName.WORKSPACE_ADMIN, SeededRoleName.WORKSPACE_OWNER].sort(),
    );
  });

  it('ranks the owner/admin of each scope above every other role in it', () => {
    const highestByScope = {
      [RoleScope.PLATFORM]: SeededRoleName.PLATFORM_ADMIN,
      [RoleScope.WORKSPACE]: SeededRoleName.WORKSPACE_OWNER,
    };
    for (const [scopeKey, expectedTopRole] of Object.entries(highestByScope)) {
      // `Object.entries` widens the key to `string`; cast at the boundary so
      // the comparison below stays enum-typed (no-unsafe-enum-comparison).
      const scope = scopeKey as RoleScope;
      const rolesInScope = roleEntries.filter(
        ([, definition]) => definition.scope === scope,
      );
      const topRank = Math.max(
        ...rolesInScope.map(([, definition]) => definition.rank),
      );
      const rolesAtTopRank = rolesInScope
        .filter(([, definition]) => definition.rank === topRank)
        .map(([name]) => name);
      expect(rolesAtTopRank).toEqual([expectedTopRole]);
    }
  });
});
