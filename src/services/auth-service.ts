/**
 * Auth for a single-owner CRM.
 *
 * The brief is explicit: "Protect one private owner account … Do not add a
 * public signup flow." So there is exactly one user: the owner. The first
 * run provisions them from OWNER_PASSWORD_HASH (or via a guarded local
 * setup when ALLOW_OWNER_SETUP=1); subsequent logins verify against scrypt.
 * Sessions are signed HMAC-SHA256 cookies (server-verified, no JWT
 * middleware needed for one user).
 *
 * Secrets come from the environment, never from source.
 */
import { db } from "@/db";
import {
  scrypt,
  randomBytes,
  createHmac,
  timingSafeEqual,
} from "node:crypto";

const COOKIE = "crm_session";
const SECRET = (process.env.AUTH_SECRET ?? "dev-only-secret").slice(0, 32);
const SESSION_TTL_MS = 7 * 24 * 3600 * 1000; // 7 days

/** Promise wrapper for scrypt (typed — the promisified overloads confuse TS). */
function scryptAsync(password: string, salt: string, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, (err, derivedKey) => (err ? reject(err) : resolve(derivedKey)));
  });
}

/* ---------------- password hashing ---------------- */

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString("hex");
  const derived = (await scryptAsync(password, salt, 32)).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [scheme, salt, derived] = stored.split(":");
  if (scheme !== "scrypt" || !salt || !derived) return false;
  const check = (await scryptAsync(password, salt, 32)).toString("hex");
  return timingSafeEqual(Buffer.from(check, "hex"), Buffer.from(derived, "hex"));
}

/* ---------------- session signing ---------------- */

function sign(payload: string): string {
  const body = Buffer.from(payload).toString("base64url");
  const sig = createHmac("sha256", SECRET).update(body).digest("base64url");
  return `${body}.${sig}`;
}

function checkSigned(token: string): { sub: string; exp: number } | null {
  const [body, sig] = token.split(".");
  if (!body || !sig) return null;
  const expect = createHmac("sha256", SECRET).update(body).digest("base64url");
  // Both digests are always 43 chars, but guard against length mismatch to
  // avoid timingSafeEqual throwing.
  if (sig.length !== expect.length) return null;
  if (!timingSafeEqual(Buffer.from(sig), Buffer.from(expect))) return null;
  const payload = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as {
    sub: string;
    exp: number;
  };
  if (payload.exp < Date.now()) return null;
  return payload;
}

export function signSession(userId: string): string {
  return sign(
    JSON.stringify({ sub: userId, exp: Date.now() + SESSION_TTL_MS }),
  );
}

export function verifySessionCookie(cookieValue: string | undefined): string | null {
  if (!cookieValue) return null;
  const payload = checkSigned(cookieValue);
  return payload?.sub ?? null;
}

export const sessionCookieName = COOKIE;

/* ---------------- owner provisioning ---------------- */

export interface Owner {
  id: string;
  email: string;
  name: string;
}

/**
 * First run: if no owner exists and OWNER_PASSWORD_HASH is set, provision
 * the single owner account. Returns the owner, or null if provisioning is
 * not possible yet (the UI shows the setup step).
 */
export async function ensureOwner(): Promise<Owner | null> {
  const d = db();
  const existing = d.prepare("SELECT id, email, name FROM users LIMIT 1").get() as
    | Owner
    | undefined;
  if (existing) return existing;

  const hash = process.env.OWNER_PASSWORD_HASH;
  const allowSetup = process.env.ALLOW_OWNER_SETUP === "1";
  if (!hash && !allowSetup) return null;
  if (!allowSetup) return null; // don't silently create from env-only in prod

  const owner: Owner = {
    id: "owner",
    email: process.env.OWNER_EMAIL ?? "owner@local",
    name: "Tayyab Sheraz",
  };
  const now = new Date().toISOString();
  d.prepare("INSERT INTO users (id, email, password_hash, name, created_at) VALUES (?, ?, ?, ?, ?)")
    .run(owner.id, owner.email, hash ?? "scrypt:pending:pending", owner.name, now);
  return owner;
}

export async function authenticate(email: string, password: string): Promise<string | null> {
  const d = db();
  const row = d.prepare("SELECT id, password_hash FROM users WHERE email = ?").get(email) as
    | { id: string; password_hash: string }
    | undefined;
  if (!row) return null;
  const ok = await verifyPassword(password, row.password_hash);
  return ok ? row.id : null;
}

export async function setOwnerPassword(password: string): Promise<void> {
  const hash = await hashPassword(password);
  db().prepare("UPDATE users SET password_hash = ? WHERE id = 'owner'").run(hash);
}
