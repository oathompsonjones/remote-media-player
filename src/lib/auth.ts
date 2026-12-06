import { createHmac, timingSafeEqual } from "node:crypto";
import { cookies } from "next/headers";

const sessionLifetimeMilliseconds = 30 * 24 * 60 * 60 * 1000;

/**
 * Reads the configured session secret.
 * @returns The configured secret.
 * @throws If the secret is missing or too short.
 */
function requiredSecret(): string {
    const secret = process.env.MATCHDAY_SESSION_SECRET;

    if (secret === undefined || secret.length < 32)
        throw new Error("MATCHDAY_SESSION_SECRET must be at least 32 characters");

    return secret;
}

/**
 * Creates a signed administrator session token.
 * @returns The signed session token.
 */
export function createSessionToken(): string {
    const payload = `matchday:${Date.now()}`;
    const signature = createHmac("sha256", requiredSecret()).update(payload).digest("base64url");

    return `${payload}.${signature}`;
}

/**
 * Checks a signed session token and its expiry.
 * @param token - The token to validate.
 * @returns Whether the token is valid.
 */
function isValidSessionToken(token: string | undefined): boolean {
    if (token === undefined)
        return false;

    let decodedToken: string;

    try {
        decodedToken = decodeURIComponent(token);
    } catch {
        return false;
    }

    const separator = decodedToken.lastIndexOf(".");

    if (separator < 1)
        return false;

    const payload = decodedToken.slice(0, separator);
    const issuedAt = Number(payload.split(":")[1]);

    if (!Number.isFinite(issuedAt) || Date.now() - issuedAt > sessionLifetimeMilliseconds || issuedAt > Date.now())
        return false;

    const supplied = Buffer.from(decodedToken.slice(separator + 1));
    const expected = createHmac("sha256", requiredSecret()).update(payload).digest("base64url");

    return supplied.length === expected.length && timingSafeEqual(supplied, Buffer.from(expected));
}

/**
 * Checks administrator credentials.
 * @param username - The submitted username.
 * @param password - The submitted password.
 * @returns Whether the credentials are valid.
 */
export function credentialsAreValid(username: string, password: string): boolean {
    return username === (process.env.MATCHDAY_ADMIN_USERNAME ?? "admin") &&
        password === (process.env.MATCHDAY_ADMIN_PASSWORD ?? "");
}

/**
 * Checks whether the request has a valid manager session cookie.
 * @returns Whether the current request is authenticated.
 */
export async function hasMatchdaySession(): Promise<boolean> {
    return isValidSessionToken((await cookies()).get("matchday_session")?.value);
}
