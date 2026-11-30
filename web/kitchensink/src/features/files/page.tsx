import { Text } from "@wess/atlas/ui/components";
import { FolderOpen } from "lucide-react";
import type { Page } from "../../web/page.ts";

export const page: Page = {
  path: "/files",
  label: "Files",
  group: "Data",
  icon: FolderOpen,
  component: () => <Text>Files</Text>,
};
