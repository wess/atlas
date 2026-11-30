import { Text } from "@wess/atlas/ui/components";
import { Terminal } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/tools",
  label: "Tools",
  group: "Platform",
  icon: Terminal,
  component: () => <Text>Tools</Text>,
};
