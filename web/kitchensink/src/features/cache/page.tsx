import { Text } from "@wess/atlas/ui/components";
import { Gauge } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/cache",
  label: "Cache",
  group: "Data",
  icon: Gauge,
  component: () => <Text>Cache</Text>,
};
