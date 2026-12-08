/**
 * Privacy scan for knowledge/ (ADR §3.3). Fails (exit 1) if any file contains a CEP, phone, CPF, an email that is
 * not allow-listed, an address, health or finance terms, or a term from PRIVATE_TERMS.
 *
 *   npm run privacy-scan                          # knowledge/, history.json and the generated public pages
 *   tsx scripts/privacy-scan.ts <dir-or-file...>  # scans other paths
 *   --require-private-terms                       # fail if PRIVATE_TERMS is empty (use in CI)
 */
import { readFile, stat } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parsePrivateTerms, scanText, type PrivacyFinding } from '../shared/privacy.js';
import { listFiles, readJson, rel } from './lib/fs.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export interface ScanReport {
  files: number;
  findings: Array<PrivacyFinding & { file: string }>;
}

export async function scanPaths(
  paths: readonly string[],
  opts: { allowedEmails: readonly string[]; privateTerms: readonly string[] },
): Promise<ScanReport> {
  const files: string[] = [];
  for (const p of paths) {
    const s = await stat(p);
    files.push(...(s.isDirectory() ? await listFiles(p, ['.md', '.markdown', '.txt']) : [p]));
  }
  const findings: ScanReport['findings'] = [];
  const knowledge = join(ROOT, 'knowledge');
  for (const file of files) {
    const text = await readFile(file, 'utf8');
    // Generated pages publish costs ("US$ 0"): amounts are only forbidden in the knowledge base (salary, debts).
    const ignore = file.startsWith(knowledge) ? [] : (['currency'] as const);
    for (const f of scanText(text, { ...opts, ignore })) findings.push({ ...f, file });
  }
  return { files: files.length, findings };
}

async function main(argv: string[]): Promise<number> {
  const requireTerms = argv.includes('--require-private-terms');
  const targets = argv.filter((a) => !a.startsWith('--'));
  const paths = (targets.length ? targets : ['knowledge']).map((p) => resolve(process.cwd(), p));

  const config = await readJson<{ allowedEmails: string[] }>(join(ROOT, 'privacy.config.json'));
  const privateTerms = parsePrivateTerms(process.env.PRIVATE_TERMS);
  if (privateTerms.length === 0) {
    const msg = 'PRIVATE_TERMS is empty: private names are NOT being checked.';
    if (requireTerms) {
      console.error(`privacy-scan: ${msg}`);
      return 2;
    }
    console.warn(`privacy-scan: warning: ${msg} Set it in .env or as a CI secret.`);
  }

  const report = await scanPaths(paths, { allowedEmails: config.allowedEmails, privateTerms });
  for (const f of report.findings) {
    console.error(`${rel(process.cwd(), f.file)}:${f.line}:${f.column}  [${f.rule}]  ${f.match}`);
  }
  if (report.findings.length > 0) {
    console.error(`privacy-scan: FAILED, ${report.findings.length} finding(s) in ${report.files} file(s).`);
    return 1;
  }
  console.log(`privacy-scan: OK, ${report.files} file(s), ${privateTerms.length} private term(s) checked.`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => process.exit(code));
}
