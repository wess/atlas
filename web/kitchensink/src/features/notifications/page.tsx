import { Text } from "@wess/atlas/ui/components";
import { Bell } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/notifications",
  label: "Notifications",
  group: "Account",
  icon: Bell,
  component: () => <Text>Notifications</Text>,
};
