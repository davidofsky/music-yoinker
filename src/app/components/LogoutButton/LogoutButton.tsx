"use client"
import { useFormStatus } from "react-dom";
import { Button } from "antd";
import { FaSignOutAlt } from "react-icons/fa";

const SubmitButton = () => (
  <Button type="text" htmlType="submit" aria-label="Log out" icon={<FaSignOutAlt />} loading={useFormStatus().pending}>
    <span className="logout-label">Log out</span>
  </Button>
);

// name: not known for people who logged in with SSO.
const LogoutButton = ({ name, logout }: { name?: string | null; logout: () => Promise<void> }) => (
  <form action={logout} title={name ? `Logged in as ${name}` : undefined}>
    <SubmitButton />
  </form>
);

export default LogoutButton;
