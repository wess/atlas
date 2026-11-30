import { NavLink } from "@wess/atlas/ui/components";
import { isPlainClick, navigate } from "@wess/atlas/ui/headless";
import type { AnchorHTMLAttributes, MouseEvent, ReactNode } from "react";

// leave modified clicks to the browser so a link still opens in a new tab
export const follow = (to: string) => (event: MouseEvent) => {
  if (!isPlainClick(event)) return;
  event.preventDefault();
  navigate(to);
};

export const Link = ({ to, children, ...rest }: { to: string; children: ReactNode } & AnchorHTMLAttributes<HTMLAnchorElement>) => (
  <a href={to} onClick={follow(to)} {...rest}>
    {children}
  </a>
);

export const NavItem = ({ to, label, icon, active }: { to: string; label: string; icon: ReactNode; active: boolean }) => (
  <NavLink href={to} label={label} leftSection={icon} active={active} onClick={follow(to)} />
);
