import type { Feature } from "../feature.ts";
import { account } from "./account/index.ts";
import { activity } from "./activity/index.ts";
import { admin } from "./admin/index.ts";
import { ai } from "./ai/index.ts";
import { auth } from "./auth/index.ts";
import { billing } from "./billing/index.ts";
import { cache } from "./cache/index.ts";
import { chat } from "./chat/index.ts";
import { files } from "./files/index.ts";
import { gallery } from "./gallery/index.ts";
import { identity } from "./identity/index.ts";
import { notes } from "./notes/index.ts";
import { notifications } from "./notifications/index.ts";
import { security } from "./security/index.ts";
import { tools } from "./tools/index.ts";

// Every server feature, in mount order. admin goes last: its routes include wildcards under /admin.
export const features: readonly Feature[] = [
  auth,
  account,
  identity,
  security,
  notes,
  files,
  cache,
  chat,
  activity,
  ai,
  billing,
  notifications,
  gallery,
  tools,
  admin,
];
