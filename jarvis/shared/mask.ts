/**
 * Masks personal data in text the visitor typed (ADR §3.2) before it goes to logs, traces or the feedback table.
 * Pure code, shared by the Worker and the tests. Masking is lossy on purpose: the original is never kept.
 *
 * Order matters: e-mails first (they contain digits), then CPF (11 digits, with or without punctuation), then
 * phones. Dates ("2024-01-15"), years and short numbers ("30M+", "10,000") are left alone.
 */
const RULES: ReadonlyArray<{ re: RegExp; label: string }> = [
  { re: /[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu, label: '[email]' },
  { re: /(?<![\d.])\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?![\d.])/g, label: '[cpf]' },
  // Brazilian: (48) 99999-9999, 48 9999-9999, +55 48 999999999, 48999999999 is already a CPF-shaped number above.
  { re: /(?:\+?55[\s.-]?)?\(?\b\d{2}\)?[\s.-]?9?\d{4}[\s.-]?\d{4}\b/g, label: '[phone]' },
  // International: + followed by 10+ digits with separators.
  { re: /\+\d[\d\s().-]{8,}\d/g, label: '[phone]' },
];

export function maskPii(text: string): string {
  let out = text;
  for (const { re, label } of RULES) out = out.replace(re, label);
  return out;
}
