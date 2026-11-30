import { Text } from "@wess/atlas/ui/components";
import { navigate, useLocation } from "@wess/atlas/ui/headless";
import { LoginPage, SignupPage } from "@wess/atlas/ui/auth";
import { api } from "./api.ts";
import { Link } from "./link.tsx";
import { type Session, setSession } from "./session.ts";

// only paths inside this app, so ?next= can't send someone to another site
const nextPath = (search: string) => {
  const next = new URLSearchParams(search).get("next") ?? "/";
  return next.startsWith("/") && !next.startsWith("//") && !next.startsWith("/\\") ? next : "/";
};

const attempt = async (path: string, body: Record<string, string>, search: string) => {
  try {
    setSession(await api<Session>(path, { body }));
    navigate(nextPath(search), { replace: true });
    return undefined;
  } catch (error) {
    return { error: (error as Error).message };
  }
};

export const SignIn = () => {
  const { search } = useLocation();
  return (
    <main className="ks-signin">
      <LoginPage title="Sign in to Kitchen Sink" onSubmit={(data) => attempt("/api/auth/login", data, search)} />
      <Text className="ks-center" mt="md">
        New here? <Link to={`/signup${search}`}>Create an account</Link>
      </Text>
      <Text className="ks-center" mt="xs" size="sm" c="dimmed">
        <Link to="/reset">Forgot your password?</Link>
      </Text>
    </main>
  );
};

export const SignUp = () => {
  const { search } = useLocation();
  return (
    <main className="ks-signin">
      <SignupPage title="Create your account" onSubmit={(data) => attempt("/api/auth/signup", data, search)} />
      <Text className="ks-center" mt="md">
        Already have one? <Link to={`/login${search}`}>Sign in</Link>
      </Text>
    </main>
  );
};
