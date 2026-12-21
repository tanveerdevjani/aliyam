import fs from "node:fs";
import path from "node:path";

/**
 * Creates a timestamped rotating backup of the local SQLite database file.
 * Keeps the newest `maxBackups` files and prunes older ones.
 */
export function createRotatingSqliteBackup(params: {
  dbPath: string;
  backupDir: string;
  maxBackups?: number;
}): { backupFilePath: string; prunedFiles: string[] } {
  if (!fs.existsSync(params.dbPath)) {
    throw new Error(`SQLite database not found at "${params.dbPath}"`);
  }
  fs.mkdirSync(params.backupDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const baseName = path.basename(params.dbPath, path.extname(params.dbPath));
  const backupFilePath = path.join(params.backupDir, `${baseName}-${stamp}.sqlite`);
  fs.copyFileSync(params.dbPath, backupFilePath);

  const maxKeep = params.maxBackups ?? 14;
  const existing = fs
    .readdirSync(params.backupDir)
    .filter((f) => f.startsWith(`${baseName}-`) && f.endsWith(".sqlite"))
    .sort()
    .reverse();

  const prunedFiles: string[] = [];
  for (const oldFile of existing.slice(maxKeep)) {
    const full = path.join(params.backupDir, oldFile);
    fs.unlinkSync(full);
    prunedFiles.push(full);
  }

  return { backupFilePath, prunedFiles };
}
