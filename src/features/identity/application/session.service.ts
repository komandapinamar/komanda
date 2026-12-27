import { createHash, randomBytes } from "node:crypto";

import type { Role, TenantPreset } from "@/db/schema/platform";

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const ANDROID_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
export const SESSION_ACTIVITY_INTERVAL_MS = 5 * 60 * 1000;

export type SessionIdentity = {
  sessionId: string;
  client?: string;
  userId: string;
  email: string | null;
  username?: string | null;
  userStatus: "pending_verification" | "active" | "disabled";
  expiresAt: Date;
  revokedAt: Date | null;
  lastSeenAt?: Date;
};

export type LiveMembership = {
  id: string;
  tenantId: string;
  role: Role;
  status: "active" | "revoked";
  tenantStatus: "onboarding" | "active" | "suspended";
  tenantName: string;
  tenantSlug: string;
  tenantPreset?: TenantPreset;
};

export type TenantLocationSummary = {
  id: string;
  name: string;
  timezone: string;
  status: "active" | "inactive";
};

export type MobileTenantSummary = {
  id: string;
  name: string;
  slug: string;
  status: "onboarding" | "active" | "suspended";
  role: Role;
  preset?: TenantPreset;
  primaryLocation: TenantLocationSummary | null;
};

export interface SessionRepository {
  findCredential(identifier: string): Promise<{
    userId: string;
    passwordHash: string | null;
    status: SessionIdentity["userStatus"];
  } | null>;
  insertSession(input: {
    userId: string;
    tokenDigest: string;
    expiresAt: Date;
    metadata: Record<string, unknown>;
  }): Promise<{ id: string }>;
  findSessionByDigest(tokenDigest: string): Promise<SessionIdentity | null>;
  touchSession(sessionId: string, userId: string, seenAt: Date): Promise<void>;
  revokeSession(sessionId: string, userId: string, revokedAt: Date): Promise<void>;
  findLiveMembership(userId: string, tenantId: string): Promise<LiveMembership | null>;
  listLiveMemberships(userId: string): Promise<LiveMembership[]>;
  findActivePrimaryLocation?(tenantId: string): Promise<TenantLocationSummary | null>;
}

type Credentials = ({ username: string } | { email: string }) & { password: string };

export type PasswordVerifier = (
  password: string,
  passwordHash: string,
) => Promise<boolean>;

export class InvalidSessionError extends Error {}
export class InvalidCredentialsError extends Error {}
export class TenantAccessDeniedError extends Error {}

export function digestSessionToken(token: string) {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export class SessionService {
  constructor(
    private readonly repository: SessionRepository,
    private readonly verifyPassword: PasswordVerifier,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async create(input: Credentials & { metadata?: Record<string, unknown> }) {
    const userId = await this.verifyCredentials(input);
    return this.issueVerifiedSession(userId, input.metadata);
  }

  async verifyCredentials(input: Credentials) {
    const identifier = "username" in input ? input.username : input.email;
    const credential = await this.repository.findCredential(identifier.trim().toLowerCase());
    if (
      !credential ||
      credential.status !== "active" ||
      !credential.passwordHash ||
      !(await this.verifyPassword(input.password, credential.passwordHash))
    ) {
      throw new InvalidCredentialsError("Invalid credentials.");
    }

    return credential.userId;
  }

  async issueVerifiedSession(userId: string, metadata: Record<string, unknown> = {}) {
    const token = randomBytes(32).toString("base64url");
    const ttl = metadata.client === "android" ? ANDROID_SESSION_TTL_MS : SESSION_TTL_MS;
    const expiresAt = new Date(this.now().getTime() + ttl);
    const session = await this.repository.insertSession({
      userId,
      tokenDigest: digestSessionToken(token),
      expiresAt,
      metadata,
    });
    return { token, sessionId: session.id, expiresAt };
  }

  async resolve(token: string) {
    if (!token) throw new InvalidSessionError("Invalid session.");
    const session = await this.repository.findSessionByDigest(
      digestSessionToken(token),
    );
    const now = this.now();
    if (
      !session ||
      session.revokedAt ||
      session.expiresAt <= now ||
      session.userStatus !== "active"
    ) {
      throw new InvalidSessionError("Invalid session.");
    }
    if (!session.lastSeenAt || now.getTime() - session.lastSeenAt.getTime() >= SESSION_ACTIVITY_INTERVAL_MS) {
      await this.repository.touchSession(session.sessionId, session.userId, now);
    }
    return session;
  }

  async authorizeTenant(token: string, tenantId: string) {
    const session = await this.resolve(token);
    const membership = await this.repository.findLiveMembership(
      session.userId,
      tenantId,
    );
    if (
      !membership ||
      membership.status !== "active" ||
      membership.tenantStatus === "suspended"
    ) {
      throw new TenantAccessDeniedError("Tenant access is unavailable.");
    }
    return { session, membership };
  }

  async listTenants(token: string) {
    const session = await this.resolve(token);
    const memberships = await this.repository.listLiveMemberships(session.userId);
    return memberships.filter(
      (membership) =>
        membership.status === "active" &&
        membership.tenantStatus !== "suspended",
    );
  }

  async getAuthorizedMobileContext(token: string): Promise<MobileTenantSummary[]> {
    const session = await this.resolve(token);
    const memberships = await this.repository.listLiveMemberships(session.userId);
    const activeMemberships = memberships.filter(
      (membership) =>
        membership.status === "active" &&
        membership.tenantStatus === "active",
    );
    const results: MobileTenantSummary[] = [];
    for (const membership of activeMemberships) {
      const primaryLocation = this.repository.findActivePrimaryLocation
        ? await this.repository.findActivePrimaryLocation(membership.tenantId)
        : null;
      results.push({
        id: membership.tenantId,
        name: membership.tenantName,
        slug: membership.tenantSlug,
        status: membership.tenantStatus,
        role: membership.role,
        preset: membership.tenantPreset ?? "gastronomy",
        primaryLocation,
      });
    }
    return results;
  }

  async revoke(token: string) {
    const session = await this.resolve(token);
    await this.repository.revokeSession(
      session.sessionId,
      session.userId,
      this.now(),
    );
  }
}
