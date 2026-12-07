import { unlink } from "node:fs/promises";
import { safeJoin } from "@carnet/framework";

export const removeJourneyFiles = async (
  paths: readonly (string | null)[],
  directory: string,
): Promise<void> => {
  const uniquePaths = [...new Set(paths.filter((path): path is string => path !== null))];
  const results = await Promise.allSettled(
    uniquePaths.map(async (path) => {
      try {
        await unlink(safeJoin(directory, path));
      } catch (error: unknown) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
    }),
  );
  const failures = results.flatMap((result) =>
    result.status === "rejected" ? [result.reason] : []
  );
  if (failures.length > 0) {
    throw new AggregateError(failures, "Impossible de supprimer les fichiers du carnet");
  }
};
