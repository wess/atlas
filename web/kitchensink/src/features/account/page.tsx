import { Text } from "@wess/atlas/ui/components";
import { UserRound } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/account",
  label: "Account",
  group: "Account",
  icon: UserRound,
  component: () => <Text>Account</Text>,
};
