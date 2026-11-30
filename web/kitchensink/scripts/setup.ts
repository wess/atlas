// Write .env with fresh secrets and an admin account. Leaves an existing .env alone.
import { chmod } from "node:fs/promises";

const target = new URL("../.env", import.meta.url);
const file = Bun.file(target);

if (await file.exists()) {
  console.log(".env already exists; delete it to start over");
  process.exit(0);
}

const random = (bytes: number) => Buffer.from(crypto.getRandomValues(new Uint8Array(bytes))).toString("base64url");
const example = await Bun.file(new URL("../env.example", import.meta.url)).text();
const adminPassword = random(12);

const filled = example
  .replace(/^SECRET=.*$/m, `SECRET=${random(32)}`)
  .replace(/^OAUTH_SECRET=.*$/m, `OAUTH_SECRET=${random(32)}`)
  .replace(/^ADMIN_PASSWORD=.*$/m, `ADMIN_PASSWORD=${adminPassword}`);

await Bun.write(file, filled);
await chmod(target, 0o600);

console.log("wrote .env (owner-only)");
console.log(`admin sign-in: admin@kitchensink.test / ${adminPassword}`);
console.log("next: bun run dev");
