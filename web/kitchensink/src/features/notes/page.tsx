import { Text } from "@wess/atlas/ui/components";
import { NotebookPen } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/notes",
  label: "Notes",
  group: "Data",
  icon: NotebookPen,
  component: () => <Text>Notes</Text>,
};
