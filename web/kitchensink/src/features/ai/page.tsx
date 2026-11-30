import { Text } from "@wess/atlas/ui/components";
import { Bot } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/ai",
  label: "Assistant",
  group: "AI",
  icon: Bot,
  component: () => <Text>Assistant</Text>,
};
