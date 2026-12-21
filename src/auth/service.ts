import { and, eq, isNull, desc } from 'drizzle-orm';
import type { AppDb } from '../db/index.js';
import { apiTokens, sessions, users, type DietType } from '../db/schema.js';
import { getConfig } from '../config.js';
import { systemClock, type Clock } from '../clock.js';
import { DomainError } from '../domain/errors.js';
import { normalizeAllergenList } from '../domain/allergens.js';
import { normalizeDiet } from '../domain/policy.js';
import {
  genId,
  generateOpaqueToken,
  hashPassword,
  sha256Hex,
  verifyPassword
} from './crypto.js';

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  diet: DietType;
  allergens: string[];
  city: string;
  address: string;
  addressLat: number | null;
  addressLng: number | null;
  budgetPaise: number | null;
  createdAt: string;
  updatedAt: string;
}

export function toPublicUser(u: typeof users.$inferSelect): PublicUser {
  return {
    id: u.id,
    email: u.email,
    name: u.name,
    diet: u.diet,
    allergens: Array.isArray(u.allergens) ? u.allergens : [],
    city: u.city,
    address: u.address,
    addressLat: u.addressLat,
    addressLng: u.addressLng,
    budgetPaise: u.budgetPaise,
    createdAt: u.createdAt.toISOString(),
    updatedAt: u.updatedAt.toISOString()
  };
}

export class AuthService {
  constructor(
    private readonly db: AppDb,
    private readonly clock: Clock = systemClock
  ) {}

  async signup(input: {
    email: string;
    password: string;
    name: string;
    diet?: DietType;
    allergens?: string[];
    city?: string;
    address?: string;
    addressLat?: number | null;
    addressLng?: number | null;
    budgetPaise?: number | null;
  }): Promise<{ user: PublicUser; sessionToken: string; csrfToken: string; expiresAt: Date }> {
    const email = input.email.trim().toLowerCase();
    if (!email || !email.includes('@')) {
      throw new DomainError('VALIDATION_ERROR', 'A valid email address is required.');
    }
    if (!input.password || input.password.length < 8) {
      throw new DomainError('VALIDATION_ERROR', 'Password must be at least 8 characters long.');
    }
    const name = input.name.trim();
    if (!name) {
      throw new DomainError('VALIDATION_ERROR', 'Name is required.');
    }

    const existing = await this.db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
    if (existing.length > 0) {
      throw new DomainError('CONFLICT', 'An account with this email already exists.');
    }

    const now = this.clock.now();
    const userId = genId('usr');
    const diet = normalizeDiet(input.diet ?? 'nonveg');
    const allergens = normalizeAllergenList(input.allergens ?? []).allPreserved;

    const [created] = await this.db
      .insert(users)
      .values({
        id: userId,
        email,
        passwordHash: hashPassword(input.password),
        name,
        diet,
        allergens,
        city: input.city?.trim() || 'Bengaluru',
        address: input.address?.trim() || '',
        addressLat: input.addressLat ?? null,
        addressLng: input.addressLng ?? null,
        budgetPaise: input.budgetPaise ?? null,
        createdAt: now,
        updatedAt: now
      })
      .returning();

    if (!created) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to create user account.');
    }

    const session = await this.createSession(created.id);
    return {
      user: toPublicUser(created),
      ...session
    };
  }

  async login(input: {
    email: string;
    password: string;
  }): Promise<{ user: PublicUser; sessionToken: string; csrfToken: string; expiresAt: Date }> {
    const email = input.email.trim().toLowerCase();
    const [found] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);

    // Generic error message prevents account enumeration.
    if (!found || !verifyPassword(input.password, found.passwordHash)) {
      throw new DomainError('UNAUTHENTICATED', 'Invalid email or password.');
    }

    const session = await this.createSession(found.id);
    return {
      user: toPublicUser(found),
      ...session
    };
  }

  async createSession(
    userId: string
  ): Promise<{ sessionToken: string; csrfToken: string; expiresAt: Date }> {
    const config = getConfig();
    const sessionToken = generateOpaqueToken('sess');
    const csrfToken = generateOpaqueToken('csrf');
    const now = this.clock.now();
    const expiresAt = new Date(now.getTime() + config.SESSION_TTL_SECONDS * 1000);

    await this.db.insert(sessions).values({
      id: genId('sid'),
      userId,
      tokenHash: sha256Hex(sessionToken),
      csrfToken,
      expiresAt,
      createdAt: now
    });

    return { sessionToken, csrfToken, expiresAt };
  }

  async authenticateSession(
    rawToken: string | undefined
  ): Promise<{ user: PublicUser; sessionId: string; csrfToken: string } | null> {
    if (!rawToken) return null;
    const tokenHash = sha256Hex(rawToken);
    const [sess] = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
      .limit(1);

    if (!sess) return null;
    if (sess.expiresAt.getTime() <= this.clock.nowMs()) return null;

    const [user] = await this.db.select().from(users).where(eq(users.id, sess.userId)).limit(1);
    if (!user) return null;

    return {
      user: toPublicUser(user),
      sessionId: sess.id,
      csrfToken: sess.csrfToken
    };
  }

  async revokeSession(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const tokenHash = sha256Hex(rawToken);
    await this.db
      .update(sessions)
      .set({ revokedAt: this.clock.now() })
      .where(eq(sessions.tokenHash, tokenHash));
  }

  async createApiToken(
    userId: string,
    name: string,
    ttlSeconds?: number
  ): Promise<{ id: string; name: string; prefix: string; token: string; expiresAt: string }> {
    const config = getConfig();
    const token = generateOpaqueToken('twg');
    const prefix = token.slice(0, 10);
    const now = this.clock.now();
    const ttl = ttlSeconds ?? config.TOKEN_TTL_SECONDS;
    const expiresAt = new Date(now.getTime() + ttl * 1000);
    const id = genId('tok');

    await this.db.insert(apiTokens).values({
      id,
      userId,
      name: name.trim() || 'MCP Client Token',
      tokenHash: sha256Hex(token),
      prefix,
      expiresAt,
      createdAt: now
    });

    return {
      id,
      name: name.trim() || 'MCP Client Token',
      prefix,
      token,
      expiresAt: expiresAt.toISOString()
    };
  }

  async listApiTokens(userId: string) {
    const rows = await this.db
      .select({
        id: apiTokens.id,
        name: apiTokens.name,
        prefix: apiTokens.prefix,
        expiresAt: apiTokens.expiresAt,
        lastUsedAt: apiTokens.lastUsedAt,
        revokedAt: apiTokens.revokedAt,
        createdAt: apiTokens.createdAt
      })
      .from(apiTokens)
      .where(eq(apiTokens.userId, userId))
      .orderBy(desc(apiTokens.createdAt));

    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      prefix: r.prefix,
      expiresAt: r.expiresAt.toISOString(),
      lastUsedAt: r.lastUsedAt ? r.lastUsedAt.toISOString() : null,
      revokedAt: r.revokedAt ? r.revokedAt.toISOString() : null,
      createdAt: r.createdAt.toISOString()
    }));
  }

  async revokeApiToken(userId: string, tokenId: string): Promise<boolean> {
    const updated = await this.db
      .update(apiTokens)
      .set({ revokedAt: this.clock.now() })
      .where(and(eq(apiTokens.id, tokenId), eq(apiTokens.userId, userId), isNull(apiTokens.revokedAt)))
      .returning();
    return updated.length > 0;
  }

  async authenticateBearer(rawToken: string | undefined): Promise<{ user: PublicUser; tokenId: string } | null> {
    if (!rawToken) return null;
    const tokenHash = sha256Hex(rawToken);
    const [row] = await this.db
      .select()
      .from(apiTokens)
      .where(and(eq(apiTokens.tokenHash, tokenHash), isNull(apiTokens.revokedAt)))
      .limit(1);

    if (!row) return null;
    if (row.expiresAt.getTime() <= this.clock.nowMs()) return null;

    const [user] = await this.db.select().from(users).where(eq(users.id, row.userId)).limit(1);
    if (!user) return null;

    await this.db
      .update(apiTokens)
      .set({ lastUsedAt: this.clock.now() })
      .where(eq(apiTokens.id, row.id));

    return {
      user: toPublicUser(user),
      tokenId: row.id
    };
  }

  async getUserById(userId: string): Promise<PublicUser> {
    const [u] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!u) {
      throw new DomainError('NOT_FOUND', 'User profile not found.');
    }
    return toPublicUser(u);
  }

  async updateProfile(
    userId: string,
    patch: {
      name?: string;
      diet?: DietType;
      allergens?: string[];
      city?: string;
      address?: string;
      addressLat?: number | null;
      addressLng?: number | null;
      budgetPaise?: number | null;
    }
  ): Promise<PublicUser> {
    const [current] = await this.db.select().from(users).where(eq(users.id, userId)).limit(1);
    if (!current) {
      throw new DomainError('NOT_FOUND', 'User profile not found.');
    }

    const nextAllergens =
      patch.allergens !== undefined
        ? normalizeAllergenList(patch.allergens).allPreserved
        : current.allergens;

    const [updated] = await this.db
      .update(users)
      .set({
        name: patch.name !== undefined ? patch.name.trim() || current.name : current.name,
        diet: patch.diet !== undefined ? normalizeDiet(patch.diet) : current.diet,
        allergens: nextAllergens,
        city: patch.city !== undefined ? patch.city.trim() || current.city : current.city,
        address: patch.address !== undefined ? patch.address.trim() : current.address,
        addressLat: patch.addressLat !== undefined ? patch.addressLat : current.addressLat,
        addressLng: patch.addressLng !== undefined ? patch.addressLng : current.addressLng,
        budgetPaise: patch.budgetPaise !== undefined ? patch.budgetPaise : current.budgetPaise,
        updatedAt: this.clock.now()
      })
      .where(eq(users.id, userId))
      .returning();

    if (!updated) {
      throw new DomainError('INTERNAL_ERROR', 'Failed to update profile.');
    }
    return toPublicUser(updated);
  }
}
