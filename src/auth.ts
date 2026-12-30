import NextAuth, { CredentialsSignin } from "next-auth";
import type { Provider } from "next-auth/providers";
import Credentials from "next-auth/providers/credentials";
import loginLimiter from "@/lib/loginLimiter";

const navidromeUrl = process.env.NAVIDROME_URL?.replace(/\/+$/, "");

// How long you stay logged in without using Yoinker.
const configuredDays = Number(process.env.AUTH_SESSION_DAYS);
const sessionDays = configuredDays > 0 ? configuredDays : 7;

export const oidcEnabled = !!process.env.AUTH_OIDC_ISSUER;
export const navidromeEnabled = !!navidromeUrl;

// Login is only enabled when there is a way to log in.
export const authEnabled = oidcEnabled || navidromeEnabled;

const oidc: Provider = {
  id: "oidc",
  name: "SSO",
  type: "oidc",
  issuer: process.env.AUTH_OIDC_ISSUER,
  clientId: process.env.AUTH_OIDC_CLIENT_ID,
  clientSecret: process.env.AUTH_OIDC_CLIENT_SECRET,
  checks: ["pkce", "state"], // Auth.js only sends PKCE for "oidc" by default; providers like Pocket ID also require `state`.
  authorization: { params: { scope: "openid" } },
  profile: (profile) => ({ id: profile.sub ?? undefined }),
};

export class LockedError extends CredentialsSignin {
  code = "locked";
}

// Asks Navidrome whether the password is right. Returns null when it's wrong. The password isn't stored.
async function checkPassword(username: string, password: string) {
  const response = await fetch(`${navidromeUrl}/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, password }),
    redirect: "error", // never send the password on to another address
    signal: AbortSignal.timeout(10_000),
  });
  if (response.status === 401) return null;
  if (!response.ok) throw new Error(`Navidrome answered with ${response.status}`);

  const user = await response.json();
  if (!user.id || !user.username) throw new Error("NAVIDROME_URL is not a Navidrome server");
  return { id: user.id, name: user.username };
}

const navidrome = Credentials({
  id: "navidrome",
  name: "Navidrome",
  credentials: { username: {}, password: { type: "password" } },
  async authorize(credentials) {
    const username = String(credentials.username ?? "");
    if (!loginLimiter.start(username)) throw new LockedError();

    try {
      const user = await checkPassword(username, String(credentials.password ?? ""));
      if (user) loginLimiter.reset(username);
      return user;
    } catch (err) {
      loginLimiter.undo(username);
      throw err;
    }
  },
});

export const { handlers, auth, signIn, signOut } = NextAuth({
  trustHost: true,
  session: { maxAge: Math.round(sessionDays * 24 * 60 * 60) },
  pages: { signIn: "/login", error: "/login" },
  providers: [
    ...(oidcEnabled ? [oidc] : []),
    ...(navidromeEnabled ? [navidrome] : []),
  ],
});
