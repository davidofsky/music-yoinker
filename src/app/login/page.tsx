import { Button } from "antd";
import { redirect } from "next/navigation";
import { authEnabled, signIn } from "@/auth";

// Render per request: authEnabled depends on the environment of the running container, not of the build.
// Otherwise the build bakes in the redirect to "/", which sends visitors straight back here.
export const dynamic = "force-dynamic";

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ callbackUrl?: string; error?: string }>
}) {
  if (!authEnabled) redirect("/");
  const { callbackUrl, error } = await searchParams;

  async function login() {
    "use server";
    await signIn("oidc", { redirectTo: callbackUrl || "/" });
  }

  return (
    <main style={{ minHeight: "100vh", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      {error && <p>Login failed, please try again.</p>}
      <form action={login}>
        <Button type="primary" size="large" htmlType="submit">Log in</Button>
      </form>
    </main>
  );
}