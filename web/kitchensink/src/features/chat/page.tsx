import { Text } from "@wess/atlas/ui/components";
import { MessagesSquare } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/chat",
  label: "Chat",
  group: "Realtime",
  icon: MessagesSquare,
  component: () => <Text>Chat</Text>,
};
