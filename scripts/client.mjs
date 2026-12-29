// Small HTTPS client for the scripts. It accepts the development certificate, for localhost only.
import https from "node:https";

const agent = new https.Agent({ rejectUnauthorized: false, keepAlive: true });

export const PORTAL = "https://localhost:3443";
export const DRIVER_APP = "https://localhost:3444";
export const PASSWORD = "Demo@12345";
export const DEMO = {
  client: { name: "Demo Client", email: "client@logitrack.example", role: "client", companyName: "Demo Store (Pvt) Ltd" },
  drivers: [
    { name: "Kasun Silva", email: "driver1@logitrack.example", role: "driver", vehicleId: "WP-CAB-1001" },
    { name: "Amaya Fernando", email: "driver2@logitrack.example", role: "driver", vehicleId: "WP-CAB-1002" },
  ],
};

export function call(base, method, path, { token, body, headers } = {}) {
  return new Promise((resolve, reject) => {
    const data = body && JSON.stringify(body);
    const req = https.request(`${base}/api${path}`, {
      method, agent, timeout: 20000,
      headers: {
        ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}),
        ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers,
      },
    }, (res) => {
      let text = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => { text += chunk; });
      res.on("end", () => {
        let json = text;
        try { json = JSON.parse(text); } catch { /* not JSON */ }
        resolve({ status: res.statusCode, data: json });
      });
    });
    req.on("timeout", () => req.destroy(new Error(`${method} ${path} timed out`)));
    req.on("error", reject);
    req.end(data);
  });
}

export async function register(user, inviteCode) {
  const { status, data } = await call(PORTAL, "POST", "/auth/register", {
    body: { ...user, password: PASSWORD, ...(user.role === "driver" ? { inviteCode } : {}) },
  });
  if (status !== 201 && status !== 409) throw new Error(`Could not register ${user.email}: ${JSON.stringify(data)}`);
  return status === 201;
}

export async function login(email) {
  const { status, data } = await call(PORTAL, "POST", "/auth/login", { body: { email, password: PASSWORD } });
  if (status !== 200) throw new Error(`Could not sign in ${email}: ${JSON.stringify(data)}`);
  return data.token;
}

export function loadEnv() {
  process.loadEnvFile(new URL("../.env", import.meta.url));
}
