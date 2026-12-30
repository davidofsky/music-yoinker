import { Suspense } from "react";
import { auth, authEnabled, signOut } from "@/auth";
import Browser from "./components/Browser/Browser";
import LogoutButton from "./components/LogoutButton/LogoutButton";

// Render per request: whether you are logged in isn't known during the build.
export const dynamic = "force-dynamic";

export default async function Home() {
  const session = authEnabled ? await auth() : null;

  async function logout() {
    "use server";
    await signOut({ redirectTo: "/login" });
  }

  return (
    <Suspense fallback={<div>Loading...</div>}>
      <Browser logoutButton={session && <LogoutButton name={session.user?.name} logout={logout} />} />
    </Suspense>
  );
}
