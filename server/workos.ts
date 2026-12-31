import { createRemoteJWKSet, jwtVerify } from "jose";
import { z } from "zod";

export const workos = "https://api.workos.com/user_management";

const https = z.url({ protocol: /^https$/ });
const configuration = z.object({ issuer: https, jwks_uri: https });
const authentication = z.object({
  user: z.object({ id: z.string().min(1), email: z.string().min(1), email_verified: z.literal(true) }),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1),
});

export async function authenticate(env: Env, grant: { code: string; code_verifier: string } | { refresh_token: string }) {
  const client = env.WORKOS_CLIENT_ID;
  const response = await fetch(workos + "/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({
      client_id: client, client_secret: env.WORKOS_API_KEY,
      grant_type: "code" in grant ? "authorization_code" : "refresh_token", ...grant,
    }),
  });
  if (response.status === 400) return null;
  if (!response.ok) throw new Error("AuthKit unavailable");
  const parsed = authentication.safeParse(await response.json());
  if (!parsed.success) return null;
  const { user, access_token, refresh_token } = parsed.data;

  // The issuer can contain the environment's default client ID, distinct from this application's.
  const discovery = await fetch(`${workos}/${encodeURIComponent(client)}/.well-known/openid-configuration`, {
    redirect: "error", signal: AbortSignal.timeout(5000),
  });
  if (!discovery.ok) throw new Error("AuthKit discovery unavailable");
  const { issuer, jwks_uri } = configuration.parse(await discovery.json());
  const { payload } = await jwtVerify(access_token, createRemoteJWKSet(new URL(jwks_uri)), {
    algorithms: ["RS256"], issuer, subject: user.id, currentDate: new Date(Date.now()),
    requiredClaims: ["exp", "auth_time", "sid", "client_id"],
  });
  if (payload.client_id !== client || typeof payload.sid !== "string" || !payload.sid ||
      typeof payload.auth_time !== "number" || !payload.exp) return null;
  return {
    workosId: user.id, email: user.email, sessionId: payload.sid, refreshToken: refresh_token,
    accessExpiresAt: payload.exp * 1000, signedInAt: payload.auth_time * 1000,
  };
}

export async function revokeSession(env: Env, sessionId: string) {
  const response = await fetch(workos + "/sessions/revoke", {
    method: "POST",
    headers: { Authorization: "Bearer " + env.WORKOS_API_KEY, "Content-Type": "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(10000),
    body: JSON.stringify({ session_id: sessionId }),
  });
  if (!response.ok && response.status !== 404) throw new Error("Could not revoke AuthKit session");
}
