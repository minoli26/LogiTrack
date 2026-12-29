// Creates the demo accounts. Safe to run more than once.
import { DEMO, PASSWORD, loadEnv, register } from "./client.mjs";

loadEnv();
for (const user of [DEMO.client, ...DEMO.drivers]) {
  const created = await register(user, process.env.DRIVER_INVITE_CODE);
  console.log(`${created ? "created" : "exists "}  ${user.role.padEnd(6)}  ${user.email}`);
}
console.log(`\nPassword for all demo accounts: ${PASSWORD}`);
process.exit(0);
