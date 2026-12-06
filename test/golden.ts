import { join } from "node:path";

const GOLDEN = join(import.meta.dir, "golden");

/** Whether this run accepts what it renders as the new reference: `just golden`. */
export const UPDATING = Boolean(process.env.UPDATE_GOLDEN);

export function goldenPath(name: string): string {
  return join(GOLDEN, name);
}
