import { Text } from "@wess/atlas/ui/components";
import { Table2 } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/admin",
  label: "Admin",
  group: "Platform",
  icon: Table2,
  component: () => <Text>Admin</Text>,
};
