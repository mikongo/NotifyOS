import { defineConfig, devices } from "@playwright/test";

// Not 3100: the tests then run beside a dev server there.
const PORT = 3101;
const STUB_PORT = 3199;
// Obeyed only beside the disposable database, so no test can reach a real mailbox.
const MAIL = { MAIL_STAND_IN_IMAP_PORT: "3197", MAIL_STAND_IN_SMTP_PORT: "3196" };

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 15000 },
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  // A fake microphone, so the voice tests can record. Every test browser has it; it is only a test flag.
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure", launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", "--autoplay-policy=no-user-gesture-required"] } },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [{
    // A stand-in for OpenAI, so the agent and voice paths run end to end without a key or any spending. It only exists here.
    command: "npx tsx tests/e2e/openai-stub.ts",
    env: { OPENAI_STUB_PORT: String(STUB_PORT), ...MAIL },
    url: `http://localhost:${STUB_PORT}/health`,
    timeout: 120000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  }, {
    // The standalone server is what production runs, so this also proves native modules and Prisma are bundled.
    command: "npx next build && node scripts/prepare-standalone.mjs && node scripts/start-isolated.mjs",
    env: { PORT: String(PORT), HOSTNAME: "localhost", AUTH_URL: `http://localhost:${PORT}`, OPENAI_API_KEY: "stub-key-not-real", OPENAI_BASE_URL: `http://localhost:${STUB_PORT}/v1`, OPENAI_EMBEDDINGS: "off",
      // Empty, so no browser test can ever reach Claude.
      ANTHROPIC_API_KEY: "",
      PAYSTACK_SECRET_KEY: "stub-paystack-key-not-real", PAYSTACK_BASE_URL: `http://localhost:${STUB_PORT}/paystack`,
      MPESA_CONSUMER_KEY: "stub", MPESA_CONSUMER_SECRET: "stub", MPESA_SHORTCODE: "174379", MPESA_PASSKEY: "stub", MPESA_CALLBACK_TOKEN: "stub-callback-token", MPESA_BASE_URL: `http://localhost:${STUB_PORT}/mpesa`,
      VERCEL_TOKEN: "stub-vercel-token-not-real", VERCEL_PROJECT_ID: "prj_stub", VERCEL_BASE_URL: `http://localhost:${STUB_PORT}/vercel`,
      // Obeyed only beside the disposable database, so no test can reach a real phone.
      PUSH_STAND_IN_URL: `http://localhost:${STUB_PORT}/push`, ...MAIL },
    url: `http://localhost:${PORT}/api/v1/health`,
    // A production build can take several minutes on a machine short of memory.
    timeout: 600000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  }],
});
