import { AuthError } from "next-auth";
import { redirect } from "next/navigation";
import { authEnabled, LockedError, navidromeEnabled, oidcEnabled, signIn } from "@/auth";
import LoginForm, { type LoginState } from "./LoginForm";

// Render per request: authEnabled depends on the environment of the running container, not of the build.
// Otherwise the build bakes in the redirect to "/", which sends visitors straight back here.
export const dynamic = "force-dynamic";

const errorText = (err: AuthError) => {
  if (err instanceof LockedError) return "Too many wrong passwords for this username. Try again in 15 minutes.";
  if (err.type === "CredentialsSignin") return "Wrong username or password.";
  return "Could not log in through Navidrome. Try again later.";
};

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>
}) {
  if (!authEnabled) redirect("/");
  const { callbackUrl, error } = await searchParams;
  // Only paths within Yoinker: "//example.com" would be another website.
  const redirectTo = callbackUrl && /^\/(?![/\\\s])/.test(callbackUrl) ? callbackUrl : "/";

  async function ssoLogin() {
    "use server";
    await signIn("oidc", { redirectTo });
  }

  async function navidromeLogin(state: LoginState, form: FormData): Promise<LoginState> {
    "use server";
    const username = String(form.get("username") ?? "");
    try {
      await signIn("navidrome", { username, password: form.get("password"), redirectTo });
    } catch (err) {
      // A successful login also throws: that is how Next.js redirects.
      if (!(err instanceof AuthError)) throw err;
      return { error: errorText(err), username, attempt: state.attempt + 1 };
    }
    return state;
  }

  return (
    <LoginForm
      error={error && "Login failed. Try again."}
      navidromeLogin={navidromeEnabled ? navidromeLogin : undefined}
      ssoLogin={oidcEnabled ? ssoLogin : undefined}
    />
  );
}
