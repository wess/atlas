import type { LucideIcon } from "lucide-react";
import type { ComponentType } from "react";

export type Group = "Overview" | "Data" | "Realtime" | "AI" | "Account" | "Platform";

// One screen in the sidebar. It owns `path` and every path under it, e.g. /notes and /notes/12.
// Read the rest of the URL with useLocation() from @wess/atlas/ui/headless.
export type Page = {
  readonly path: string;
  readonly label: string;
  readonly group: Group;
  readonly icon: LucideIcon;
  readonly component: ComponentType;
  // shown only to admins
  readonly admin?: boolean;
  // a server-rendered screen (the admin panel); the link does a full page load
  readonly external?: boolean;
};

export const owns = (page: Page, pathname: string) =>
  page.path === "/" ? pathname === "/" : pathname === page.path || pathname.startsWith(`${page.path}/`);
