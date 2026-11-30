import { Text } from "@wess/atlas/ui/components";
import { KeyRound } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/identity",
  label: "Identity",
  group: "Account",
  icon: KeyRound,
  component: () => <Text>Identity</Text>,
};
