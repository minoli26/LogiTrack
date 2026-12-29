// Creates .env from .env.example, replacing every placeholder with a random secret.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const target = fileURLToPath(new URL(".env", root));

if (existsSync(target)) {
  console.log(".env already exists - leaving it unchanged.");
} else {
  const template = readFileSync(new URL(".env.example", root), "utf8");
  const env = template.replace(/^([A-Z_]+)=change_me.*$/gm, (_line, key) => {
    const bytes = key === "JWT_SECRET" ? 48 : key === "DRIVER_INVITE_CODE" ? 5 : 18;
    return `${key}=${randomBytes(bytes).toString("hex")}`;
  });
  writeFileSync(target, env, { mode: 0o600 });
  console.log("Created .env with random secrets.");
}
