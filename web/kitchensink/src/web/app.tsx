import { ActionIcon, AppShell, Button, ColorModeControl, Group, Text, Title } from "@wess/atlas/ui/components";
import { navigate, useDisclosure, useLocation } from "@wess/atlas/ui/headless";
import { LogOut, Menu } from "lucide-react";
import { useEffect } from "react";
import { ResetScreen } from "../features/account/reset.tsx";
import { api } from "./api.ts";
import { Link, NavItem } from "./link.tsx";
import { type Group as PageGroup, owns } from "./page.ts";
import { pages } from "./pages.ts";
import { setSession, useSession } from "./session.ts";
import { SignIn, SignUp } from "./signin.tsx";

const groups: PageGroup[] = ["Overview", "Data", "Realtime", "AI", "Account", "Platform"];

const signOut = async () => {
  await api("/api/auth/logout", { method: "POST" }).catch(() => {});
  setSession(null);
  navigate("/login", { replace: true });
};

const Missing = () => (
  <>
    <Title order={2}>Nothing here</Title>
    <Text mt="sm">
      There's no screen at this address. <Link to="/">Go to the overview</Link>
    </Text>
  </>
);

const Signed = ({ pathname }: { pathname: string }) => {
  const session = useSession();
  const [menu, { toggle, close }] = useDisclosure(false);
  const isAdmin = session?.user.role === "admin";
  const visible = pages.filter((page) => !page.admin || isAdmin);
  const page = visible.find((candidate) => !candidate.external && owns(candidate, pathname));
  const Screen = page?.component ?? Missing;

  // the menu is a phone-width overlay; moving to a new screen should put it away
  useEffect(close, [pathname]);

  useEffect(() => {
    document.title = page ? `${page.label} · Kitchen Sink` : "Kitchen Sink";
  }, [page]);

  return (
    <AppShell className="ks-shell" data-menu={menu ? "open" : undefined}>
      <AppShell.Header>
        <Group justify="space-between" p="sm" className="ks-header">
          <Group gap="sm">
            <ActionIcon className="ks-menu" aria-label="Menu" aria-expanded={menu} variant="subtle" onClick={toggle}>
              <Menu size={18} />
            </ActionIcon>
            <Link to="/" className="ks-brand">
              Kitchen Sink
            </Link>
          </Group>
          <Group gap="sm">
            <ColorModeControl />
            <Text size="sm" className="ks-who">
              {session?.user.name}
            </Text>
            <Button variant="subtle" size="sm" leftSection={<LogOut size={14} />} onClick={signOut}>
              Sign out
            </Button>
          </Group>
        </Group>
      </AppShell.Header>
      <AppShell.Navbar className="ks-nav" aria-label="Sections">
        {groups.map((group) => {
          const items = visible.filter((item) => item.group === group);
          if (items.length === 0) return null;
          return (
            <section key={group} className="ks-navgroup">
              <h2>{group}</h2>
              {items.map((item) =>
                item.external ? (
                  <a key={item.path} className="atlas-navlink" href={item.path}>
                    <item.icon size={16} aria-hidden="true" />
                    <span>{item.label}</span>
                  </a>
                ) : (
                  <NavItem
                    key={item.path}
                    to={item.path}
                    label={item.label}
                    icon={<item.icon size={16} aria-hidden="true" />}
                    active={owns(item, pathname)}
                  />
                ),
              )}
            </section>
          );
        })}
      </AppShell.Navbar>
      <AppShell.Main className="ks-main">
        <Screen />
      </AppShell.Main>
    </AppShell>
  );
};

const Redirect = ({ to }: { to: string }) => {
  useEffect(() => navigate(to, { replace: true }), [to]);
  return null;
};

export const App = () => {
  const { pathname, search } = useLocation();
  const session = useSession();

  if (pathname === "/reset") return <ResetScreen />;
  if (pathname === "/login") return session ? <Redirect to="/" /> : <SignIn />;
  if (pathname === "/signup") return session ? <Redirect to="/" /> : <SignUp />;
  if (!session) return <Redirect to={`/login?next=${encodeURIComponent(pathname + search)}`} />;
  return <Signed pathname={pathname} />;
};
