export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { registerNode } = await import("./lib/observability/register-node");
    await registerNode();
  }
}
