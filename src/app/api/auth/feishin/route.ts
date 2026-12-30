import { AuthError } from "next-auth";
import { feishinEnabled, feishinUrl, signIn } from "@/auth";
import logger from "@/lib/logger";

// Relative, because behind a reverse proxy the request doesn't know the public address.
// 303 makes the browser open the page with a GET instead of sending the form again.
const redirectTo = (path: string) => new Response(null, { status: 303, headers: { Location: path } });

// The Yoinker button in Feishin posts Feishin's Navidrome session to this route, so you don't have to
// log in twice. When that fails, you end up on the normal login page.
export async function POST(req: Request) {
  if (!feishinEnabled) return new Response(null, { status: 404 });
  // Otherwise any website could log you in to Yoinker with someone else's account.
  if (req.headers.get("origin") !== feishinUrl) return new Response(null, { status: 403 });

  try {
    const token = (await req.formData()).get("token");
    await signIn("feishin", { token, redirect: false });
    return redirectTo("/");
  } catch (err) {
    if (!(err instanceof AuthError) || err.type !== "CredentialsSignin") {
      logger.error(`Login through Feishin failed: ${(err as Error).message}`);
    }
    return redirectTo("/login");
  }
}
