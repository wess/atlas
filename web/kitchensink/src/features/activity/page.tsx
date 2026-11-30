import { Text } from "@wess/atlas/ui/components";
import { Activity } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/activity",
  label: "Activity",
  group: "Realtime",
  icon: Activity,
  component: () => <Text>Activity</Text>,
};
