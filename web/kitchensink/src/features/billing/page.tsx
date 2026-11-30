import { Text } from "@wess/atlas/ui/components";
import { CreditCard } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/billing",
  label: "Billing",
  group: "Account",
  icon: CreditCard,
  component: () => <Text>Billing</Text>,
};
