import { page as account } from "../features/account/page.tsx";
import { page as activity } from "../features/activity/page.tsx";
import { page as admin } from "../features/admin/page.tsx";
import { page as ai } from "../features/ai/page.tsx";
import { page as billing } from "../features/billing/page.tsx";
import { page as cache } from "../features/cache/page.tsx";
import { page as chat } from "../features/chat/page.tsx";
import { page as files } from "../features/files/page.tsx";
import { page as gallery } from "../features/gallery/page.tsx";
import { page as identity } from "../features/identity/page.tsx";
import { page as notes } from "../features/notes/page.tsx";
import { page as notifications } from "../features/notifications/page.tsx";
import { page as security } from "../features/security/page.tsx";
import { page as tools } from "../features/tools/page.tsx";
import { overview } from "./overview.tsx";
import type { Page } from "./page.ts";

// sidebar order
export const pages: readonly Page[] = [
  overview,
  notes,
  files,
  cache,
  chat,
  activity,
  ai,
  account,
  identity,
  security,
  billing,
  notifications,
  gallery,
  tools,
  admin,
];
