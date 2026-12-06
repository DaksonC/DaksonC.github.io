/** Helpers about the static site (../index.html, ../pt/index.html, ../assets/js/jarvis.js), shared by tests and serve-site. */

/** Local testing only: adds the dev API origin to connect-src and the meta tag jarvis.js reads on localhost. */
export function devHtml(html: string, apiOrigin: string): string {
  return html
    .replace(/(<meta http-equiv="Content-Security-Policy" content="[^"]*connect-src [^;"]*)/, `$1 ${apiOrigin}`)
    .replace('<meta name="referrer"', `<meta name="jarvis-dev-api" content="${apiOrigin}">\n  <meta name="referrer"`);
}

/** Parses the CSP of a page's <meta http-equiv> into directive -> sources. */
export function pageCsp(html: string): Map<string, string[]> {
  const content = /<meta http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1];
  if (!content) throw new Error('page has no CSP meta tag');
  return new Map(
    content
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .filter((parts) => parts[0])
      .map(([name, ...sources]) => [name!, sources]),
  );
}
