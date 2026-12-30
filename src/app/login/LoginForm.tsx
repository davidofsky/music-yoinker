"use client"
import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Alert, Button, Divider, Flex, Input, Typography, theme } from "antd";
import type { ButtonProps, InputRef } from "antd";
import { FaLock, FaUser } from "react-icons/fa";

export type LoginState = { error?: string; username?: string; attempt: number };

type Props = {
  error?: string;
  // Not set when that way to log in is off.
  navidromeLogin?: (state: LoginState, form: FormData) => Promise<LoginState>;
  ssoLogin?: () => Promise<void>;
};

// Shows that the form it is in is being sent.
const SubmitButton = (props: ButtonProps) => (
  <Button {...props} block size="large" htmlType="submit" loading={useFormStatus().pending} />
);

const NavidromeFields = ({ state }: { state: LoginState }) => {
  const { token } = theme.useToken();
  const iconColor = token.colorTextTertiary;
  const usernameRef = useRef<InputRef>(null);
  const passwordRef = useRef<InputRef>(null);

  // After a failed attempt, usually only the password has to be typed again.
  useEffect(() => {
    (state.username ? passwordRef : usernameRef).current?.focus();
  }, [state]);

  return (
    <Flex vertical gap="middle">
      <Flex vertical gap={6}>
        <label htmlFor="username">Navidrome username</label>
        <Input ref={usernameRef} id="username" name="username" size="large" prefix={<FaUser color={iconColor} />}
          defaultValue={state.username} autoComplete="username" autoCapitalize="none" required />
      </Flex>
      <Flex vertical gap={6}>
        <label htmlFor="password">Password</label>
        {/* The key empties the field after a failed attempt. */}
        <Input.Password ref={passwordRef} key={state.attempt} id="password" name="password" size="large" prefix={<FaLock color={iconColor} />}
          autoComplete="current-password" required />
      </Flex>
      <SubmitButton type="primary" style={{ marginTop: 8 }}>Log in</SubmitButton>
    </Flex>
  );
};

const NavidromeForm = ({ login, error }: { login: NonNullable<Props["navidromeLogin"]>; error?: string }) => {
  const [state, action] = useActionState(login, { error, attempt: 0 });
  return (
    <form action={action}>
      {state.error && <Alert type="error" showIcon title={state.error} style={{ marginBottom: 16 }} />}
      <NavidromeFields state={state} />
    </form>
  );
};

const LoginForm = ({ error, navidromeLogin, ssoLogin }: Props) => {
  const { token } = theme.useToken();
  return (
    <Flex vertical align="center" justify="center" gap="large" style={{ minHeight: "100dvh", padding: 16 }}>
      {/* Not the Logo component: its link would only lead back here. */}
      <Typography.Title style={{ margin: 0, fontFamily: "var(--font-bbh-bogle)" }}>YOINKER</Typography.Title>
      <div style={{
        width: "100%",
        maxWidth: 360,
        padding: 28,
        borderRadius: 16,
        background: token.colorBgContainer,
        border: `1px solid ${token.colorBorderSecondary}`,
      }}>
        {navidromeLogin && <NavidromeForm login={navidromeLogin} error={error} />}
        {navidromeLogin && ssoLogin && <Divider plain style={{ margin: "20px 0" }}>or</Divider>}
        {ssoLogin && (
          <form action={ssoLogin}>
            {error && !navidromeLogin && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
            <SubmitButton type={navidromeLogin ? "default" : "primary"}>Log in with SSO</SubmitButton>
          </form>
        )}
      </div>
    </Flex>
  );
};

export default LoginForm;
