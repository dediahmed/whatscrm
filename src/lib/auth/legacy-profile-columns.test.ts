import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const srcDir = join(process.cwd(), "src");
const migrationsDir = join(process.cwd(), "supabase", "migrations");

function collectNonTestSourceFiles(dir: string): { path: string; content: string }[] {
  const entries = readdirSync(dir, { withFileTypes: true });
  const files: { path: string; content: string }[] = [];

  for (const entry of entries) {
    const fullPath = join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectNonTestSourceFiles(fullPath));
      continue;
    }
    if (!/\.(ts|tsx)$/.test(entry.name)) continue;
    if (/\.(test|spec)\.(ts|tsx)$/.test(entry.name)) continue;
    files.push({ path: fullPath, content: readFileSync(fullPath, "utf8") });
  }

  return files;
}

function loadMigrations(): { name: string; sql: string }[] {
  return readdirSync(migrationsDir)
    .filter((name) => name.endsWith(".sql"))
    .sort()
    .map((name) => ({ name, sql: readFileSync(join(migrationsDir, name), "utf8") }));
}

function stripSqlComments(sql: string): string {
  return sql.replace(/--.*$/gm, "");
}

function latestFunctionBody(
  migrations: { name: string; sql: string }[],
  functionName: string
): string {
  const header = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+(?:public\\.)?${functionName}\\s*\\(`,
    "i"
  );
  const latest = migrations.filter(({ sql }) => header.test(sql)).at(-1);
  if (!latest) throw new Error(`${functionName} is not defined in any migration`);
  const start = latest.sql.search(header);
  const bodyStart = latest.sql.indexOf("$$", start);
  const bodyEnd = latest.sql.indexOf("$$", bodyStart + 2);
  return latest.sql.slice(bodyStart + 2, bodyEnd);
}

describe("legacy profiles.role and profiles.beta_features removal safety", () => {
  it("has no remaining non-test references to beta_features or legacy profiles.role in src/", () => {
    const files = collectNonTestSourceFiles(srcDir);
    const betaHits: string[] = [];
    const legacyRoleHits: string[] = [];

    const profilesSelectRe = /\.from\(\s*["']profiles["']\s*\)\s*\.select\(\s*["']([^"']+)["']\s*\)/g;

    for (const file of files) {
      if (/\bbeta_features\b/.test(file.content)) {
        betaHits.push(file.path);
      }

      for (const match of file.content.matchAll(profilesSelectRe)) {
        const columns = match[1]!
          .split(",")
          .map((c) => c.trim())
          .filter(Boolean);
        if (columns.includes("role")) {
          legacyRoleHits.push(file.path);
        }
      }
    }

    expect(betaHits).toEqual([]);
    expect(legacyRoleHits).toEqual([]);
  });

  it("latest profile auth/membership SQL functions do not reference beta_features or legacy role columns", () => {
    const migrations = loadMigrations();
    const functionNames = [
      "enforce_profile_privilege_columns",
      "handle_new_user",
      "redeem_invitation",
    ] as const;

    for (const fn of functionNames) {
      const body = stripSqlComments(latestFunctionBody(migrations, fn));
      expect(body, `${fn} should not reference beta_features`).not.toMatch(/\bbeta_features\b/i);
      expect(body, `${fn} should not reference NEW/OLD/profiles.role`).not.toMatch(
        /\b(?:NEW|OLD|profiles)\.role\b/i
      );
    }
  });

  it("no RLS policy on public.profiles references beta_features or profiles.role", () => {
    const migrations = loadMigrations();
    const policyOnProfilesRe =
      /create\s+policy\s+(?:"[^"]+"|\w+)\s+on\s+(?:public\.)?profiles\b[\s\S]*?;/gi;

    for (const { name, sql } of migrations) {
      const clean = stripSqlComments(sql);
      for (const match of clean.matchAll(policyOnProfilesRe)) {
        const stmt = match[0]!;
        expect(stmt, `${name} profile policy should not reference beta_features`).not.toMatch(
          /\bbeta_features\b/i
        );
        expect(stmt, `${name} profile policy should not reference profiles.role`).not.toMatch(
          /\b(?:profiles|p)\.role\b/i
        );
      }
    }
  });

  it("drops both legacy columns in a migration after 011/017 and never re-adds them", () => {
    const migrations = loadMigrations();
    const dropRoleIdx = migrations.findIndex(
      ({ name, sql }) =>
        name > "017_" &&
        /alter\s+table\s+(?:public\.)?profiles[\s\S]*?drop\s+column\s+if\s+exists\s+role\b/i.test(
          stripSqlComments(sql)
        )
    );
    const dropBetaIdx = migrations.findIndex(
      ({ name, sql }) =>
        name > "011_" &&
        /alter\s+table\s+(?:public\.)?profiles[\s\S]*?drop\s+column\s+if\s+exists\s+beta_features\b/i.test(
          stripSqlComments(sql)
        )
    );

    expect(dropRoleIdx).toBeGreaterThan(-1);
    expect(dropBetaIdx).toBeGreaterThan(-1);

    const laterAfterRole = migrations.slice(dropRoleIdx + 1);
    for (const { name, sql } of laterAfterRole) {
      expect(stripSqlComments(sql), `${name} must not re-add profiles.role`).not.toMatch(
        /alter\s+table\s+(?:public\.)?profiles[\s\S]*?add\s+column[\s\S]*?\brole\b/i
      );
    }

    const laterAfterBeta = migrations.slice(dropBetaIdx + 1);
    for (const { name, sql } of laterAfterBeta) {
      expect(stripSqlComments(sql), `${name} must not re-add profiles.beta_features`).not.toMatch(
        /alter\s+table\s+(?:public\.)?profiles[\s\S]*?add\s+column[\s\S]*?\bbeta_features\b/i
      );
    }
  });
});
