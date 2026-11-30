import { Text } from "@wess/atlas/ui/components";
import { Shapes } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/components",
  label: "Components",
  group: "Platform",
  icon: Shapes,
  component: () => <Text>Components</Text>,
};
