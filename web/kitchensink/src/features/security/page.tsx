import { Text } from "@wess/atlas/ui/components";
import { ShieldCheck } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/security",
  label: "Security",
  group: "Account",
  icon: ShieldCheck,
  component: () => <Text>Security</Text>,
};
