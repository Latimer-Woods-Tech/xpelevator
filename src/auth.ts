/**
 * Auth.js (NextAuth v5) configuration.
 *
 * Providers:
 *   - Google OAuth      (set AUTH_GOOGLE_ID + AUTH_GOOGLE_SECRET in .env)
 *   - GitHub OAuth      (set AUTH_GITHUB_ID + AUTH_GITHUB_SECRET in .env)
 *   - Email Magic Link  (always enabled — HMAC-SHA256 signed 15-min token)
 *   - Credentials       (dev/demo only unless AUTH_CREDENTIALS_ENABLED=true)
 *
 * Session strategy: JWT (no DB needed for session storage)
 */
import NextAuth, { type DefaultSession } from 'next-auth';
import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import Credentials from 'next-auth/providers/credentials';
import { sql } from '@/lib/db';
import { verifyMagicLinkToken } from '@/lib/magic-link';

// Extend the Session type to include the user.id and optional dbUserId fields
declare module 'next-auth' {
  interface Session {
    user: { id: string; dbUserId?: string } & DefaultSession['user'];
  }
}

// Only include OAuth providers when credentials are configured.
// Without this guard, NextAuth v5 throws "server configuration" errors at
// runtime whenever client ID / secret are not set, which breaks
// /api/auth/session and cascades to all useSession() calls in the UI.
const googleProvider =
  process.env.AUTH_GOOGLE_ID && process.env.AUTH_GOOGLE_SECRET ? [Google] : [];

const githubProvider =
  process.env.AUTH_GITHUB_ID && process.env.AUTH_GITHUB_SECRET ? [GitHub] : [];

// Email Magic Link provider — always enabled in production and development.
// Verifies a short-lived HMAC-SHA256 token signed with AUTH_SECRET before
// loading or creating the user in `users`.
const magicLinkProvider = Credentials({
  id: 'magic-link',
  name: 'Email Magic Link',
  credentials: {
    email: { label: 'Email', type: 'email' },
    token: { label: 'Token', type: 'text' },
    intent: { label: 'Intent', type: 'text' },
  },
  async authorize(credentials) {
    const email = (credentials?.email as string | undefined)?.trim().toLowerCase();
    const token = (credentials?.token as string | undefined)?.trim();
    const intent = (credentials?.intent as string | undefined)?.trim().toLowerCase();
    const secret = process.env.AUTH_SECRET;
    if (!email || !token || !secret) return null;

    const verified = await verifyMagicLinkToken(token, secret);
    if (!verified || verified.email !== email) return null;

    try {
      const existingUsers = await sql`
        SELECT id, email, name, role
        FROM users
        WHERE email = ${email}
        LIMIT 1
      `;
      if (existingUsers.length > 0) {
        return {
          id: existingUsers[0].id as string,
          email: existingUsers[0].email as string,
          name: existingUsers[0].name as string | null,
          role: existingUsers[0].role as string,
        };
      }

      const displayName = email.split('@')[0];
      if (intent === 'operator') {
        const baseSlug =
          displayName
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, '-')
            .replace(/^-+|-+$/g, '')
            .slice(0, 32) || 'workspace';
        const suffix = crypto.randomUUID().slice(0, 8);
        const slug = `${baseSlug}-${suffix}`;
        const orgName = `${displayName}'s Workspace`;

        const createdOrg = await sql`
          INSERT INTO organizations (id, name, slug, created_at)
          VALUES (gen_random_uuid(), ${orgName}, ${slug}, NOW())
          RETURNING id
        `;
        const orgId = (createdOrg[0]?.id as string | undefined) ?? null;

        const createdUser = await sql`
          INSERT INTO users (id, email, name, org_id, role, created_at)
          VALUES (gen_random_uuid(), ${email}, ${displayName}, ${orgId}, 'ADMIN', NOW())
          RETURNING id, email, name, role
        `;
        if (!createdUser[0]) return null;
        return {
          id: createdUser[0].id as string,
          email: createdUser[0].email as string,
          name: createdUser[0].name as string | null,
          role: createdUser[0].role as string,
        };
      }

      const createdUser = await sql`
        INSERT INTO users (id, email, name, role, created_at)
        VALUES (gen_random_uuid(), ${email}, ${displayName}, 'MEMBER', NOW())
        RETURNING id, email, name, role
      `;
      if (!createdUser[0]) return null;
      return {
        id: createdUser[0].id as string,
        email: createdUser[0].email as string,
        name: createdUser[0].name as string | null,
        role: createdUser[0].role as string,
      };
    } catch (err) {
      console.error('[auth] Magic link authorize failed:', err);
      return null;
    }
  },
});

// The Credentials provider performs NO password verification — it signs in any
// email that exists (and outside production auto-creates one). That is a
// dev/demo convenience, not an authentication mechanism, so in production it is
// excluded entirely unless explicitly opted into with AUTH_CREDENTIALS_ENABLED=true
// (e.g. a sales-demo deployment that accepts the risk). Production sign-in is
// OAuth (GitHub) unless that flag is set.
const credentialsEnabled =
  process.env.NODE_ENV !== 'production' ||
  process.env.AUTH_CREDENTIALS_ENABLED === 'true';

const credentialsProvider = credentialsEnabled
  ? [
    // Credentials provider — looks up user by email in the database.
    // Dev/demo only: if no user exists, creates one with MEMBER role.
    // Auto-creation never happens in production, and can be disabled anywhere
    // with CREDENTIALS_REQUIRE_EXISTING=true.
    Credentials({
      credentials: {
        email: { label: 'Email', type: 'email', placeholder: 'you@example.com' },
        // Password field included for future bcrypt support
        password: { label: 'Password', type: 'password', placeholder: 'Optional in dev' },
      },
      async authorize(credentials) {
        const email = (credentials?.email as string | undefined)?.trim().toLowerCase();
        if (!email || !email.includes('@')) return null;

        try {
          // Look up existing user
          const existingUsers = await sql`
            SELECT id, email, name, role
            FROM users
            WHERE email = ${email}
            LIMIT 1
          `;
          let user = existingUsers.length > 0 ? {
            id: existingUsers[0].id as string,
            email: existingUsers[0].email as string,
            name: existingUsers[0].name as string | null,
            role: existingUsers[0].role as string,
          } : null;

          // Auto-create user if not exists — dev/demo only, never in production
          // (open registration would hand out authenticated accounts to anyone).
          const allowAutoCreate =
            process.env.NODE_ENV !== 'production' &&
            process.env.CREDENTIALS_REQUIRE_EXISTING !== 'true';
          if (!user && allowAutoCreate) {
            const created = await sql`
              INSERT INTO users (id, email, name, role, created_at)
              VALUES (gen_random_uuid(), ${email}, ${email.split('@')[0]}, 'MEMBER', NOW())
              RETURNING id, email, name, role
            `;
            user = created[0] ? {
              id: created[0].id as string,
              email: created[0].email as string,
              name: created[0].name as string | null,
              role: created[0].role as string,
            } : null;
          }

          if (!user) return null;

          // Return user object. `id` becomes `token.sub` in the JWT.
          // Include role for downstream checks.
          return {
            id: user.id,
            email: user.email,
            name: user.name,
            role: user.role,
          };
        } catch (err) {
          console.error('[auth] Credentials authorize failed:', err);
          return null;
        }
      },
    }),
  ]
  : [];

export const { handlers, signIn, signOut, auth } = NextAuth({
  providers: [
    ...googleProvider,
    ...githubProvider,
    magicLinkProvider,
    ...credentialsProvider,
  ],

  pages: {
    signIn: '/auth/signin',
  },

  callbacks: {
    // Upsert a DB User row for OAuth sign-ins (Credentials & magic-link handle DB upsert in authorize).
    // This populates the users table so dbUserId FK can be set on sessions.
    async signIn({ user, account }) {
      if (
        account?.provider !== 'credentials' &&
        account?.provider !== 'magic-link' &&
        user.email
      ) {
        try {
          await sql`
            INSERT INTO users (id, email, name, created_at)
            VALUES (gen_random_uuid(), ${user.email}, ${user.name ?? null}, NOW())
            ON CONFLICT (email)
            DO UPDATE SET name = ${user.name ?? null}
          `;
        } catch (err) {
          // Non-fatal: log and continue sign-in
          console.warn('[auth] User upsert failed:', err);
        }
      }
      return true;
    },

    // Cache the DB User id in the JWT on first sign-in so we avoid a DB
    // lookup on every subsequent request.
    async jwt({ token, account }) {
      if (account && token.email) {
        try {
          const users = await sql`
            SELECT id FROM users WHERE email = ${token.email} LIMIT 1
          `;
          if (users.length > 0 && users[0].id) {
            (token as Record<string, unknown>).dbUserId = users[0].id;
          }
        } catch {
          // Non-fatal
        }
      }
      return token;
    },

    // Expose user.id (NextAuth sub) and user.dbUserId on the session object.
    session({ session, token }) {
      if (token.sub) session.user.id = token.sub;
      const dbUserId = (token as Record<string, unknown>).dbUserId;
      if (typeof dbUserId === 'string') session.user.dbUserId = dbUserId;
      return session;
    },
  },
});
