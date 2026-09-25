// src/sidebar/tab-rules.ts — which tool tabs a provider shows. With a coding
// agent the thinking happens in the agent's chat; the sidebar only reviews and
// builds, so it keeps Build (+ About).
export const ALL_TAB_IDS = ["build", "formula", "explain", "fix", "ask", "types", "contact"];

export function visibleTabIds(provider: string): string[] {
  return provider === "agent" ? ["build", "contact"] : ALL_TAB_IDS;
}
