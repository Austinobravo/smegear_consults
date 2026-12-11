/**
 * Runs once when a Next.js server instance starts, before it serves requests.
 * Node-only startup work lives in `instrumentation-node.ts`, imported only on
 * the Node.js runtime (this file is also compiled for the Edge runtime).
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { validateEnvironmentOnStartup } = await import("./instrumentation-node");
    validateEnvironmentOnStartup();
  }
}
