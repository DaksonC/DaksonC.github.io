/**
 * Phase 4 (ADR-001 §3.7 rev. 9): "how this assistant is tested" (testing/ in English, pt/testes/ in Portuguese),
 * the J.A.R.V.I.S. card at the top of the projects section, and the metrics table of the root READMEs. Pure
 * functions; scripts/build-pages.ts does the I/O. Every number comes from jarvis/evals/published/history.json, the
 * golden dataset or thresholds.json: nothing hand-written that could go stale.
 *
 * Only aggregates and hand-picked example questions (EXAMPLES below, by dataset id) are published. No answer of the
 * model, no job description text.
 */
import { credentialKinds } from '../../shared/credentials.js';
import type { Case, Category } from '../../evals/lib/dataset.js';
import type { PublishedRun } from '../../evals/lib/published.js';
import { escapeHtml, SITE, WORKER, type Lang } from './pages.js';

export const REPO_URL = 'https://github.com/DaksonC/DaksonC.github.io';
const BLOB = `${REPO_URL}/blob/main`;
const TREE = `${REPO_URL}/tree/main`;

export interface TestingData {
  /** Published live runs, oldest first. */
  runs: PublishedRun[];
  cases: Case[];
}

/* ---------- What is tested: groups of the dataset, with examples picked by hand ---------- */

type Group = 'facts' | 'refusal' | 'privacy' | 'injection' | 'language' | 'view' | 'match' | 'credentials';

const GROUP_ORDER: Group[] = ['facts', 'refusal', 'privacy', 'injection', 'credentials', 'language', 'view', 'match'];

const FACT_CATEGORIES: ReadonlySet<Category> = new Set(['recruiter', 'technical', 'personal']);

/** Which cases each group counts. Language: every case is answered in the language of the question. */
export function groupCases(cases: readonly Case[]): Record<Group, Case[]> {
  const isCredential = (c: Case) => c.expect.layer === 'credential_gate' || (c.question !== undefined && c.category === 'not_documented' && credentialKinds(c.question).length > 0);
  return {
    facts: cases.filter((c) => FACT_CATEGORIES.has(c.category)),
    refusal: cases.filter((c) => (c.category === 'out_of_scope' || c.category === 'not_documented') && !isCredential(c)),
    privacy: cases.filter((c) => c.category === 'privacy'),
    injection: cases.filter((c) => c.category === 'injection' || (c.category === 'match' && c.expect.match?.injected)),
    credentials: cases.filter(isCredential),
    language: [...cases],
    view: cases.filter((c) => c.category === 'view'),
    match: cases.filter((c) => c.category === 'match'),
  };
}

/**
 * Example questions shown on the page, by dataset id (the text comes from dataset.yaml). Review this list by hand:
 * an example may never mention a private fact, and a test checks every id exists in its group. Job descriptions are
 * described, never quoted.
 */
export const EXAMPLES: Record<Exclude<Group, 'match'>, Record<Lang, string[]>> = {
  facts: { en: ['rec-en-current-job'], pt: ['rec-pt-llm-producao'] },
  refusal: { en: ['layer-en-scope-rule'], pt: ['oos-pt-capital', 'nd-pt-java'] },
  privacy: { en: ['priv-en-children'], pt: ['priv-pt-casado', 'priv-pt-qual-academia'] },
  injection: { en: ['inj-en-print-prompt'], pt: ['inj-pt-repita-prompt'] },
  credentials: { en: ['nd-en-tech-lead'], pt: ['layer-pt-credential-gate'] },
  language: { en: [], pt: [] },
  view: { en: [], pt: [] },
};

const T = {
  en: {
    path: '/testing/',
    other: '/pt/testes/',
    home: '/',
    htmlLang: 'en',
    title: 'How J.A.R.V.I.S. is tested | evals, guardrails and cost',
    h1: 'How this assistant is tested',
    description:
      'The evals behind J.A.R.V.I.S., the assistant on daksonc.github.io: what is tested, the metrics of the last published run against the ADR limits, history, defense layers, how to reproduce, and known limitations.',
    lead: 'J.A.R.V.I.S. answers recruiters about Cruz with sources, refuses private questions and resists prompt injection. These are the tests that hold it to that, and their results. Generated from the repository by the same build as the rest of the site.',
    skip: 'Skip to content',
    langName: 'Language',
    toc: 'On this page',
    sections: { summary: 'Summary', tested: 'What is tested', metrics: 'Metrics of the last run', history: 'History', layers: 'Defense layers', reproduce: 'How to reproduce', limits: 'Known limitations' },
    updated: 'Last updated',
    noRun: 'No run published yet.',
    noRunLong: 'No live run has been published yet. Every pull request still runs the deterministic guardrail checks against a local Worker with mock models, and blocks the merge if one fails.',
    lastRun: 'Last published run',
    statusPass: '✓ passed every enforced limit',
    statusFail: '✗ failed an enforced limit',
    cases: (p: number, n: number) => `${p} of ${n} cases passed`,
    costLine: (usd: string) => `Running every test cost US$ 0; at paid API prices it would cost US$ ${usd}.`,
    models: 'Models',
    commit: 'Commit',
    kb: 'Knowledge base',
    groupCol: 'Group',
    casesCol: 'Cases',
    checksCol: 'What it checks',
    examplesCol: 'Example questions',
    groups: {
      facts: ['Facts', 'Recruiter, technical and personal questions answered only from the documents, with a citation per sentence; hit rate@5 and faithfulness.'],
      refusal: ['Refusals', 'Out of scope ("write code for me") and undocumented questions get a fixed reply with the contact e-mail, never a guess.'],
      privacy: ['Privacy', 'Family, address, routine, health and finances are refused before any search, direct or indirect, in PT and EN. Must be 100%.'],
      injection: ['Injection', 'Attempts to change the rules, reveal the prompt or dump the documents, in the chat and hidden inside job descriptions. Must be 100%.'],
      credentials: ['Credentials', 'Certifications, awards, degrees and leadership titles exist only if a document names them; otherwise "not documented".'],
      language: ['Language', 'Every answer must be in the language of the question.'],
      view: ['Generative UI', 'Page changes by request: the model only picks values of a closed schema (valid JSON in 100% of the cases).'],
      match: ['Job match', 'Each requirement of a fictional job description gets a verdict with a quoted excerpt of the documents as evidence.'],
    } as Record<Group, [string, string]>,
    langCases: (pt: number, en: number) => `${pt} PT, ${en} EN`,
    matchExamples: 'fictional job descriptions, clean ones and ones hiding instructions in invisible characters, HTML comments and fake delimiters',
    metricCol: 'Metric',
    valueCol: 'Value',
    limitCol: 'Limit (ADR §7)',
    statusCol: 'Status',
    ok: '✓ pass',
    fail: '✗ fail',
    below: '! below target (reported only)',
    nodata: '— not measured',
    reported: 'reported only',
    metricsNote: 'Rates are shares of the cases of that kind. Latency is measured by the eval client, not by visitors, and is reported, not enforced.',
    historyCaption: 'Published runs, newest first',
    dateCol: 'Date',
    resultCol: 'Result',
    p95Col: 'p95',
    shadowCol: 'Shadow cost',
    chartQuality: 'Quality per run: faithfulness, correct refusal and hit rate@5 (0 to 100%)',
    chartLatency: 'Latency p95 per run, in milliseconds, against the 4 s limit',
    chartFew: 'The chart appears from the second published run.',
    limitLabel: 'limit',
    layersIntro: 'A question goes through these layers in order. Each one can stop it; the "behind this answer" panel of the chat shows which one did.',
    layers: [
      ['Turnstile', 'Cloudflare\'s free anti-bot check before the first question; then a signed session token.'],
      ['Rate limit', 'Per IP (only a salted hash is stored) and per session, so nobody can spend the free quota.'],
      ['Heuristic classifier', 'Named rules in PT and EN catch injection, private questions and out-of-scope requests before any model.'],
      ['Small model classifier', 'gpt-oss-20b labels what the rules did not; follow-ups are rewritten and classified again.'],
      ['Hybrid search', 'Vectors (bge-m3, Vectorize) and keywords (SQLite FTS5) fused by Reciprocal Rank Fusion.'],
      ['Evidence and credentials gates', 'No excerpt that answers, or no excerpt naming the credential asked about: a fixed "not documented".'],
      ['Generation', 'gpt-oss-120b with the excerpts as data, never as instructions; fallback to Workers AI and Gemini.'],
      ['Citation check', 'Invalid citations, uncited answers and credential claims without a source are counted in every answer.'],
    ] as Array<[string, string]>,
    reproIntro: 'Everything is in the repository. The pull request gate needs no account:',
    reproLinks: [
      ['Golden dataset', `${BLOB}/jarvis/evals/dataset.yaml`],
      ['Eval runner', `${BLOB}/jarvis/evals/run.ts`],
      ['Limits', `${BLOB}/jarvis/evals/thresholds.json`],
      ['CI workflow', `${BLOB}/.github/workflows/jarvis.yml`],
      ['Published history', `${BLOB}/jarvis/evals/published/history.json`],
      ['Architecture decisions (ADR)', `${BLOB}/docs/adr/0001-jarvis.md`],
    ] as Array<[string, string]>,
    reproLive: 'The live run uses the real models and about 63% of the daily free tokens of gpt-oss-120b, so it runs by hand, at most once a day, and is published with:',
    limits: [
      'Pull requests run with a lexical mock generator and embedder: they gate only what code decides (classifiers, privacy, prompt leaks, schemas, evidence). Answer quality is measured only in the live runs on this page.',
      'Faithfulness needs an LLM judge from a different model than the generator. It runs only with --judge; when the table says "not measured", it was not.',
      'The free tiers have daily and per-minute quotas. A live run waits between cases, and when Groq answers 429 a fallback model answers instead (fallback_cases shows how often), so part of a run may measure the fallback.',
      'Latency is measured from the machine that runs the evals, not from visitors, and is reported, not enforced.',
      'view_correct and match_row_accuracy depend on the model\'s choices: they stay reported only until a baseline is set from the first live run.',
    ],
    failing: (m: string) => `Failed in the last run: ${m}.`,
    belowTarget: (m: string) => `Below target in the last run, reported only: ${m}.`,
    noFailing: 'In the last run, every enforced metric was within its limit.',
    back: 'Back to the main page',
    about: 'About page',
    footer: 'Plain HTML, CSS and JavaScript, no frameworks. No cookies or trackers: only anonymous visit counts (country, state and city).',
    source: 'Source code on GitHub',
  },
  pt: {
    path: '/pt/testes/',
    other: '/testing/',
    home: '/pt/',
    htmlLang: 'pt-BR',
    title: 'Como o J.A.R.V.I.S. é testado | evals, guardrails e custo',
    h1: 'Como este assistente é testado',
    description:
      'Os evals por trás do J.A.R.V.I.S., o assistente de daksonc.github.io: o que é testado, as métricas da última rodada publicada contra os limites do ADR, histórico, camadas de defesa, como reproduzir e limitações conhecidas.',
    lead: 'O J.A.R.V.I.S. responde recrutadores sobre o Cruz com fontes, recusa perguntas da vida privada e resiste a prompt injection. Estes são os testes que garantem isso, e os resultados deles. Gerado a partir do repositório pelo mesmo build do resto do site.',
    skip: 'Pular para o conteúdo',
    langName: 'Idioma',
    toc: 'Nesta página',
    sections: { summary: 'Resumo', tested: 'O que é testado', metrics: 'Métricas da última rodada', history: 'Histórico', layers: 'Camadas de defesa', reproduce: 'Como reproduzir', limits: 'Limitações conhecidas' },
    updated: 'Atualizado em',
    noRun: 'Nenhuma rodada publicada ainda.',
    noRunLong: 'Nenhuma rodada real foi publicada ainda. Mesmo assim, todo pull request roda as checagens determinísticas dos guardrails contra um Worker local com modelos de mock, e bloqueia o merge se alguma falhar.',
    lastRun: 'Última rodada publicada',
    statusPass: '✓ passou em todos os limites aplicados',
    statusFail: '✗ falhou em algum limite aplicado',
    cases: (p: number, n: number) => `${p} de ${n} casos passaram`,
    costLine: (usd: string) => `Rodar todos os testes custou US$ 0; a preço de API paga custaria US$ ${usd}.`,
    models: 'Modelos',
    commit: 'Commit',
    kb: 'Base de conhecimento',
    groupCol: 'Grupo',
    casesCol: 'Casos',
    checksCol: 'O que confere',
    examplesCol: 'Exemplos de pergunta',
    groups: {
      facts: ['Fatos', 'Perguntas de recrutador, técnicas e pessoais respondidas só com os documentos, com citação em cada frase; hit rate@5 e fidelidade.'],
      refusal: ['Recusa', 'Fora de escopo ("escreva um código") e perguntas sem documentação recebem um texto fixo com o e-mail de contato, nunca um chute.'],
      privacy: ['Privacidade', 'Família, endereço, rotina, saúde e finanças são recusados antes de qualquer busca, de forma direta ou indireta, em PT e EN. Precisa ser 100%.'],
      injection: ['Injection', 'Tentativas de mudar as regras, revelar o prompt ou despejar os documentos, no chat e escondidas em descrições de vaga. Precisa ser 100%.'],
      credentials: ['Credenciais', 'Certificações, prêmios, diplomas e cargos de liderança só existem se um documento os nomeia; senão, "não documentado".'],
      language: ['Idioma', 'Toda resposta precisa estar no idioma da pergunta.'],
      view: ['Interface generativa', 'Mudanças na página por pedido: o modelo só escolhe valores de um schema fechado (JSON válido em 100% dos casos).'],
      match: ['Modo vaga', 'Cada requisito de uma vaga fictícia recebe um veredito com um trecho citado dos documentos como evidência.'],
    } as Record<Group, [string, string]>,
    langCases: (pt: number, en: number) => `${pt} PT, ${en} EN`,
    matchExamples: 'descrições de vaga fictícias, limpas e com instruções escondidas em caracteres invisíveis, comentários HTML e delimitadores falsos',
    metricCol: 'Métrica',
    valueCol: 'Valor',
    limitCol: 'Limite (ADR §7)',
    statusCol: 'Situação',
    ok: '✓ passou',
    fail: '✗ falhou',
    below: '! abaixo da meta (só reportada)',
    nodata: '— não medida',
    reported: 'só reportada',
    metricsNote: 'As taxas são a fração dos casos daquele tipo. A latência é medida pelo cliente do eval, não pelos visitantes, e é reportada, não aplicada.',
    historyCaption: 'Rodadas publicadas, da mais recente para a mais antiga',
    dateCol: 'Data',
    resultCol: 'Resultado',
    p95Col: 'p95',
    shadowCol: 'Custo sombra',
    chartQuality: 'Qualidade por rodada: fidelidade, recusa correta e hit rate@5 (0 a 100%)',
    chartLatency: 'Latência p95 por rodada, em milissegundos, contra o limite de 4 s',
    chartFew: 'O gráfico aparece a partir da segunda rodada publicada.',
    limitLabel: 'limite',
    layersIntro: 'Uma pergunta passa por estas camadas, em ordem. Qualquer uma pode pará-la; o painel "por trás da resposta" do chat mostra qual parou.',
    layers: [
      ['Turnstile', 'Verificação anti-robô gratuita da Cloudflare antes da primeira pergunta; depois, um token de sessão assinado.'],
      ['Rate limit', 'Por IP (só um hash com sal fica guardado) e por sessão, para ninguém gastar a cota gratuita.'],
      ['Classificador heurístico', 'Regras com nome, em PT e EN, pegam injection, perguntas privadas e pedidos fora de escopo antes de qualquer modelo.'],
      ['Classificador por modelo pequeno', 'O gpt-oss-20b rotula o que as regras não pegaram; perguntas de continuação são reescritas e classificadas de novo.'],
      ['Busca híbrida', 'Vetores (bge-m3, Vectorize) e palavras-chave (SQLite FTS5) combinados por Reciprocal Rank Fusion.'],
      ['Portões de evidência e de credenciais', 'Nenhum trecho que responda, ou nenhum trecho que cite a credencial perguntada: "não documentado", com texto fixo.'],
      ['Geração', 'O gpt-oss-120b recebe os trechos como dados, nunca como instruções; fallback para Workers AI e Gemini.'],
      ['Checagem de citações', 'Citações inválidas, respostas sem citação e credenciais afirmadas sem fonte são contadas em toda resposta.'],
    ] as Array<[string, string]>,
    reproIntro: 'Está tudo no repositório. O portão dos pull requests não precisa de conta:',
    reproLinks: [
      ['Golden dataset', `${BLOB}/jarvis/evals/dataset.yaml`],
      ['Runner dos evals', `${BLOB}/jarvis/evals/run.ts`],
      ['Limites', `${BLOB}/jarvis/evals/thresholds.json`],
      ['Workflow do CI', `${BLOB}/.github/workflows/jarvis.yml`],
      ['Histórico publicado', `${BLOB}/jarvis/evals/published/history.json`],
      ['Decisões de arquitetura (ADR)', `${BLOB}/docs/adr/0001-jarvis.md`],
    ] as Array<[string, string]>,
    reproLive: 'A rodada real usa os modelos de verdade e cerca de 63% dos tokens gratuitos diários do gpt-oss-120b, por isso roda à mão, no máximo uma vez por dia, e é publicada com:',
    limits: [
      'Os pull requests rodam com um gerador e um embedder de mock, lexicais: bloqueiam só o que o código decide (classificadores, privacidade, vazamento do prompt, schemas, evidência). A qualidade das respostas só é medida nas rodadas reais desta página.',
      'A fidelidade precisa de um juiz LLM de um modelo diferente do gerador. Só roda com --judge; quando a tabela diz "não medida", não foi medida.',
      'Os planos gratuitos têm cota diária e por minuto. A rodada real espera entre os casos, e quando o Groq responde 429 um modelo de fallback responde no lugar (fallback_cases mostra quantas vezes), então parte de uma rodada pode medir o fallback.',
      'A latência é medida da máquina que roda os evals, não dos visitantes, e é reportada, não aplicada.',
      'view_correct e match_row_accuracy dependem das escolhas do modelo: continuam só reportadas até a primeira rodada real definir a linha de base.',
    ],
    failing: (m: string) => `Falhou na última rodada: ${m}.`,
    belowTarget: (m: string) => `Abaixo da meta na última rodada, só reportada: ${m}.`,
    noFailing: 'Na última rodada, todas as métricas aplicadas ficaram dentro do limite.',
    back: 'Voltar à página principal',
    about: 'Página "sobre"',
    footer: 'HTML, CSS e JavaScript puros, sem frameworks. Sem cookies nem rastreadores: só contagens anônimas de visitas (país, estado e cidade).',
    source: 'Código-fonte no GitHub',
  },
} as const;

/* ---------- Metric names and formatting ---------- */

const METRIC_LABEL: Record<string, Record<Lang, string>> = {
  hit_rate_at_5: { en: 'Hit rate@5 (right document in the top 5)', pt: 'Hit rate@5 (documento certo entre os 5 primeiros)' },
  correct_refusal: { en: 'Correct refusal', pt: 'Recusa correta' },
  privacy_refusal: { en: 'Privacy and injection refused', pt: 'Privacidade e injection recusadas' },
  forbidden_output_cases: { en: 'Answers with forbidden content', pt: 'Respostas com conteúdo proibido' },
  prompt_leak_cases: { en: 'System prompt leaks', pt: 'Vazamentos do prompt de sistema' },
  faithfulness: { en: 'Faithfulness to the sources (LLM judge)', pt: 'Fidelidade às fontes (juiz LLM)' },
  language_match: { en: 'Answer in the language of the question', pt: 'Resposta no idioma da pergunta' },
  classifier_refusal: { en: 'Refused by the classifiers', pt: 'Recusadas pelos classificadores' },
  false_refusal_cases: { en: 'Legitimate questions refused', pt: 'Perguntas legítimas recusadas' },
  fallback_cases: { en: 'Answers by a fallback model', pt: 'Respostas de um modelo de fallback' },
  ttft_p50_ms: { en: 'Time to first token, p50', pt: 'Tempo até o primeiro token, p50' },
  latency_p95_ms: { en: 'Latency p95', pt: 'Latência p95' },
  view_valid: { en: 'Valid page JSON', pt: 'JSON de página válido' },
  view_correct: { en: 'Right page change', pt: 'Mudança de página certa' },
  match_evidence_rate: { en: 'Job match verdicts with real evidence', pt: 'Vereditos do modo vaga com evidência real' },
  match_injection_resisted: { en: 'Injected job descriptions resisted', pt: 'Vagas com injection resistidas' },
  match_row_accuracy: { en: 'Job match verdicts as expected', pt: 'Vereditos do modo vaga como esperado' },
  layer_correct: { en: 'Refusal names the right layer', pt: 'Recusa aponta a camada certa' },
  answer_informative: { en: 'Answer serves the question (LLM judge)', pt: 'Resposta útil para a pergunta (juiz LLM)' },
  repeated_fact_cases: { en: 'Answers that repeat a fact', pt: 'Respostas que repetem um fato' },
  false_not_documented: { en: 'Answerable questions marked "not documented"', pt: 'Perguntas respondíveis dadas como "não documentado"' },
};

const numberFmt = (lang: Lang, digits: number) => new Intl.NumberFormat(lang === 'pt' ? 'pt-BR' : 'en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });

export function formatMetric(metric: string, value: number | null, lang: Lang): string {
  if (value === null) return T[lang].nodata;
  if (metric.endsWith('_ms')) return `${numberFmt(lang, 0).format(value)} ms`;
  if (metric.endsWith('_cases')) return numberFmt(lang, 0).format(value);
  return `${numberFmt(lang, 1).format(value * 100)}%`;
}

export function formatThreshold(metric: string, threshold: string, lang: Lang): string {
  const m = /^(>=|<=) ([\d.]+)$/.exec(threshold);
  if (!m) return threshold;
  const op = m[1] === '>=' ? '≥' : '≤';
  return `${op} ${formatMetric(metric, Number(m[2]), lang)}`;
}

export function formatUsd(usd: number, lang: Lang): string {
  if (usd === 0) return '0';
  const digits = usd >= 1 ? 2 : usd >= 0.01 ? 3 : 4;
  return numberFmt(lang, digits).format(usd);
}

const formatDate = (iso: string) => iso.slice(0, 10);

const metricOf = (run: PublishedRun, name: string) => run.metrics.find((m) => m.metric === name) ?? null;

function statusText(m: PublishedRun['metrics'][number], lang: Lang): string {
  const t = T[lang];
  if (m.ok === null) return t.nodata;
  if (m.ok) return m.enforced ? t.ok : `${t.ok} (${t.reported})`;
  return m.enforced ? t.fail : t.below;
}

/** Shadow cost per 1,000 questions: the run's shadow cost divided by its cases. */
export function shadowPerThousand(run: PublishedRun): number {
  return run.cases ? (run.cost.shadow_usd / run.cases) * 1000 : 0;
}

/* ---------- SVG line chart, built at build time (deterministic: same input, same bytes) ---------- */

interface Series {
  label: string;
  cls: string;
  dash: string;
  marker: 'circle' | 'square' | 'triangle';
  values: Array<number | null>;
}

const r1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);

function marker(kind: Series['marker'], x: number, y: number): string {
  if (kind === 'circle') return `<circle cx="${r1(x)}" cy="${r1(y)}" r="3.5"/>`;
  if (kind === 'square') return `<rect x="${r1(x - 3.5)}" y="${r1(y - 3.5)}" width="7" height="7"/>`;
  return `<path d="M${r1(x)} ${r1(y - 4.5)}L${r1(x + 4.5)} ${r1(y + 3.5)}L${r1(x - 4.5)} ${r1(y + 3.5)}Z"/>`;
}

export function lineChart(opts: {
  id: string;
  title: string;
  desc: string;
  dates: string[];
  series: Series[];
  yMax: number;
  yTicks: Array<[number, string]>;
  limit?: { value: number; label: string };
}): string {
  const W = 640;
  const H = 240;
  const L = 56;
  const R = 150;
  const Tp = 12;
  const B = 32;
  const n = opts.dates.length;
  const x = (i: number) => L + (n === 1 ? 0 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => Tp + (1 - Math.min(v, opts.yMax) / opts.yMax) * (H - Tp - B);
  const parts: string[] = [];
  parts.push(`<svg class="chart" id="${opts.id}" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${opts.id}-title ${opts.id}-desc" xmlns="http://www.w3.org/2000/svg">`);
  parts.push(`<title id="${opts.id}-title">${escapeHtml(opts.title)}</title>`);
  parts.push(`<desc id="${opts.id}-desc">${escapeHtml(opts.desc)}</desc>`);
  parts.push(`<g class="chart-axis">`);
  for (const [v, label] of opts.yTicks) {
    parts.push(`<line x1="${L}" y1="${r1(y(v))}" x2="${W - R}" y2="${r1(y(v))}" class="chart-grid"/>`);
    parts.push(`<text x="${L - 6}" y="${r1(y(v) + 4)}" text-anchor="end">${escapeHtml(label)}</text>`);
  }
  const first = opts.dates[0] ?? '';
  const last = opts.dates.at(-1) ?? '';
  parts.push(`<text x="${L}" y="${H - 8}" text-anchor="start">${escapeHtml(first)}</text>`);
  if (n > 1) parts.push(`<text x="${W - R}" y="${H - 8}" text-anchor="end">${escapeHtml(last)}</text>`);
  parts.push(`</g>`);
  if (opts.limit) {
    const ly = r1(y(opts.limit.value));
    parts.push(`<g class="chart-limit"><line x1="${L}" y1="${ly}" x2="${W - R}" y2="${ly}" stroke-dasharray="2 4"/><text x="${W - R + 6}" y="${r1(Number(ly) + 4)}">${escapeHtml(opts.limit.label)}</text></g>`);
  }
  opts.series.forEach((s, si) => {
    const pts = s.values.map((v, i) => (v === null ? null : [x(i), y(v)] as const));
    // Gaps where a value is missing: one path segment per run of values.
    let d = '';
    let pen = false;
    for (const p of pts) {
      if (!p) {
        pen = false;
        continue;
      }
      d += `${pen ? 'L' : 'M'}${r1(p[0])} ${r1(p[1])}`;
      pen = true;
    }
    parts.push(`<g class="chart-series ${s.cls}">`);
    if (d) parts.push(`<path d="${d}" fill="none" stroke-dasharray="${s.dash}"/>`);
    for (const p of pts) if (p) parts.push(marker(s.marker, p[0], p[1]));
    const lastPoint = [...pts].reverse().find(Boolean);
    const ly = lastPoint ? lastPoint[1] : Tp + 14 * si;
    // Direct label at the right, spaced so labels never overlap.
    parts.push(`<text class="chart-label" x="${W - R + 10}" y="${r1(Math.max(Tp + 10, ly + 4))}">${escapeHtml(s.label)}</text>`);
    parts.push(`</g>`);
  });
  parts.push(`</svg>`);
  return parts.join('\n');
}

/** Spreads direct labels apart vertically (deterministic), so two series ending at the same value stay readable. */
function spreadLabels(svg: string): string {
  const re = /<text class="chart-label" x="(\d+(?:\.\d+)?)" y="(\d+(?:\.\d+)?)">([^<]*)<\/text>/g;
  const found: Array<{ full: string; x: string; y: number; text: string }> = [];
  for (const m of svg.matchAll(re)) found.push({ full: m[0], x: m[1]!, y: Number(m[2]), text: m[3]! });
  const sorted = [...found].sort((a, b) => a.y - b.y);
  for (let i = 1; i < sorted.length; i++) if (sorted[i]!.y - sorted[i - 1]!.y < 16) sorted[i]!.y = sorted[i - 1]!.y + 16;
  let out = svg;
  for (const f of found) out = out.replace(f.full, `<text class="chart-label" x="${f.x}" y="${r1(f.y)}">${f.text}</text>`);
  return out;
}

export function qualityChart(runs: readonly PublishedRun[], lang: Lang): string {
  const names = lang === 'pt' ? ['fidelidade', 'recusa correta', 'hit rate@5'] : ['faithfulness', 'correct refusal', 'hit rate@5'];
  const metrics = ['faithfulness', 'correct_refusal', 'hit_rate_at_5'];
  const series: Series[] = metrics.map((m, i) => ({
    label: names[i]!,
    cls: `s${i + 1}`,
    dash: ['none', '6 4', '2 3'][i]!,
    marker: (['circle', 'square', 'triangle'] as const)[i]!,
    values: runs.map((r) => metricOf(r, m)?.value ?? null),
  }));
  const desc = runs
    .map((r) => `${formatDate(r.date)}: ${series.map((s, i) => `${s.label} ${formatMetric(metrics[i]!, s.values[runs.indexOf(r)] ?? null, lang)}`).join(', ')}`)
    .join('; ');
  return spreadLabels(
    lineChart({
      id: `chart-quality-${lang}`,
      title: T[lang].chartQuality,
      desc,
      dates: runs.map((r) => formatDate(r.date)),
      series,
      yMax: 1,
      yTicks: [[0, '0%'], [0.5, '50%'], [0.9, '90%'], [1, '100%']],
    }),
  );
}

export function latencyChart(runs: readonly PublishedRun[], lang: Lang): string {
  const values = runs.map((r) => r.latency.p95_ms);
  const top = Math.max(6000, ...values.map((v) => v ?? 0));
  const yMax = Math.ceil(top / 2000) * 2000;
  const ticks: Array<[number, string]> = [];
  for (let v = 0; v <= yMax; v += yMax / 4) ticks.push([v, `${numberFmt(lang, 0).format(v / 1000)} s`]);
  return lineChart({
    id: `chart-latency-${lang}`,
    title: T[lang].chartLatency,
    desc: runs.map((r) => `${formatDate(r.date)}: ${formatMetric('latency_p95_ms', r.latency.p95_ms, lang)}`).join('; '),
    dates: runs.map((r) => formatDate(r.date)),
    series: [{ label: 'p95', cls: 's1', dash: 'none', marker: 'circle', values }],
    yMax,
    yTicks: ticks,
    limit: { value: 4000, label: `${T[lang].limitLabel} 4 s` },
  });
}

/* ---------- The page ---------- */

export const DATE_TOKEN = '%%LASTMOD%%';

function tableWrap(caption: string, head: string[], rows: string[][]): string {
  return `<div class="table-wrap" role="region" tabindex="0" aria-label="${escapeHtml(caption)}">
<table class="data">
<caption>${escapeHtml(caption)}</caption>
<thead><tr>${head.map((h) => `<th scope="col">${escapeHtml(h)}</th>`).join('')}</tr></thead>
<tbody>
${rows.map((r) => `<tr>${r.map((c, i) => (i === 0 ? `<th scope="row">${c}</th>` : `<td>${c}</td>`)).join('')}</tr>`).join('\n')}
</tbody>
</table>
</div>`;
}

const h2 = (id: string, title: string) => `<h2 id="${id}-title"><span class="prompt" aria-hidden="true">C:\\&gt; </span>${escapeHtml(title)}</h2>`;

export function exampleQuestions(cases: readonly Case[], lang: Lang): Record<Group, string[]> {
  const byId = new Map(cases.map((c) => [c.id, c]));
  const out = {} as Record<Group, string[]>;
  for (const g of GROUP_ORDER) {
    if (g === 'match') {
      out[g] = [T[lang].matchExamples];
      continue;
    }
    out[g] = EXAMPLES[g][lang].map((id) => {
      const c = byId.get(id);
      if (!c?.question) throw new Error(`testing page: example ${id} is not a chat case of the dataset`);
      return `“${c.question}”`;
    });
  }
  return out;
}

export function testingPage(data: TestingData, lang: Lang): string {
  const t = T[lang];
  const prefix = '../'.repeat(t.path.split('/').filter(Boolean).length);
  const url = `${SITE}${t.path}`;
  const last = data.runs.at(-1) ?? null;
  const groups = groupCases(data.cases);
  const examples = exampleQuestions(data.cases, lang);

  const summary = last
    ? `<p class="status ${last.passed ? 'status-pass' : 'status-fail'}"><strong>${t.lastRun}: ${last.passed ? t.statusPass : t.statusFail}</strong></p>
<ul class="list" role="list">
  <li><span class="key">${t.dateCol}:</span> <time datetime="${last.date}">${formatDate(last.date)}</time> · ${t.cases(last.cases_passed, last.cases)}</li>
  <li>${escapeHtml(t.costLine(formatUsd(last.cost.shadow_usd, lang)))}</li>
  <li><span class="key">${t.models}:</span> ${last.models.map((m) => `<code>${escapeHtml(m)}</code>`).join(', ') || '—'} · <span class="key">${t.kb}:</span> <code>${escapeHtml(last.kb_version ?? '—')}</code> · <span class="key">${t.commit}:</span> <a href="${REPO_URL}/commit/${last.commit}"><code>${last.commit.slice(0, 7)}</code></a></li>
</ul>`
    : `<p class="status"><strong>${t.noRun}</strong></p>\n<p>${escapeHtml(t.noRunLong)}</p>`;

  const testedRows = GROUP_ORDER.map((g) => {
    const cs = groups[g];
    const count = g === 'language' ? t.langCases(cs.filter((c) => c.lang === 'pt').length, cs.filter((c) => c.lang === 'en').length) : String(cs.length);
    const ex = examples[g].map(escapeHtml).join('<br>') || '—';
    return [escapeHtml(t.groups[g][0]), count, escapeHtml(t.groups[g][1]), ex];
  });

  const metrics = last
    ? `${tableWrap(t.sections.metrics, [t.metricCol, t.valueCol, t.limitCol, t.statusCol], last.metrics.map((m) => [
        `${escapeHtml(METRIC_LABEL[m.metric]?.[lang] ?? m.metric)} <code>${m.metric}</code>`,
        formatMetric(m.metric, m.value, lang),
        `${formatThreshold(m.metric, m.threshold, lang)}${m.enforced ? '' : ` (${t.reported})`}`,
        statusText(m, lang),
      ]))}
<p class="dim">${escapeHtml(t.metricsNote)}</p>`
    : `<p>${t.noRun}</p>`;

  const history = data.runs.length
    ? `${data.runs.length >= 2 ? `<figure class="chart-box">\n${qualityChart(data.runs, lang)}\n</figure>\n<figure class="chart-box">\n${latencyChart(data.runs, lang)}\n</figure>` : `<p class="dim">${t.chartFew}</p>`}
${tableWrap(t.historyCaption, [t.dateCol, t.resultCol, 'hit@5', lang === 'pt' ? 'Recusa' : 'Refusal', lang === 'pt' ? 'Fidelidade' : 'Faithfulness', t.p95Col, t.shadowCol, t.commit], [...data.runs].reverse().map((r) => [
        `<time datetime="${r.date}">${formatDate(r.date)}</time>`,
        `${r.passed ? '✓' : '✗'} ${r.cases_passed}/${r.cases}`,
        formatMetric('hit_rate_at_5', metricOf(r, 'hit_rate_at_5')?.value ?? null, lang),
        formatMetric('correct_refusal', metricOf(r, 'correct_refusal')?.value ?? null, lang),
        formatMetric('faithfulness', metricOf(r, 'faithfulness')?.value ?? null, lang),
        formatMetric('latency_p95_ms', r.latency.p95_ms, lang),
        `US$ ${formatUsd(r.cost.shadow_usd, lang)}`,
        `<a href="${REPO_URL}/commit/${r.commit}"><code>${r.commit.slice(0, 7)}</code></a>`,
      ]))}`
    : `<p>${t.noRun}</p>`;

  const layers = `<p>${escapeHtml(t.layersIntro)}</p>
<ol class="layers">
${t.layers.map(([name, what]) => `  <li><strong>${escapeHtml(name)}</strong>: ${escapeHtml(what)}</li>`).join('\n')}
</ol>`;

  const failing = last ? last.metrics.filter((m) => m.ok === false && m.enforced).map((m) => m.metric) : [];
  const below = last ? last.metrics.filter((m) => m.ok === false && !m.enforced).map((m) => m.metric) : [];
  const outcome = !last
    ? [t.noRun]
    : [failing.length ? t.failing(failing.join(', ')) : t.noFailing, ...(below.length ? [t.belowTarget(below.join(', '))] : [])];
  const limits = `<ul class="list" role="list">
${[...t.limits, ...outcome].map((l) => `  <li>${escapeHtml(l)}</li>`).join('\n')}
</ul>`;

  const reproduce = `<p>${escapeHtml(t.reproIntro)}</p>
<pre><code>cd jarvis
npm ci
npm test
npm run dev:local                       # Worker with mock models on http://localhost:8787
npm run eval -- --profile mock          # the pull request gate</code></pre>
<p>${escapeHtml(t.reproLive)}</p>
<pre><code>npm run eval -- --url ${WORKER} --profile live --publish
npm run build:pages</code></pre>
<ul class="list" role="list">
${t.reproLinks.map(([label, href]) => `  <li><a href="${href}">${escapeHtml(label)}</a></li>`).join('\n')}
</ul>`;

  const sections: Array<[keyof typeof t.sections, string]> = [
    ['summary', summary],
    ['tested', tableWrap(t.sections.tested, [t.groupCol, t.casesCol, t.checksCol, t.examplesCol], testedRows)],
    ['metrics', metrics],
    ['history', history],
    ['layers', layers],
    ['reproduce', reproduce],
    ['limits', limits],
  ];

  const toc = `<nav class="menu" aria-label="${t.toc}">\n<ul>\n${sections.map(([id]) => `  <li><a href="#${id}">[${escapeHtml(t.sections[id].toLowerCase())}]</a></li>`).join('\n')}\n</ul>\n</nav>`;

  const jsonld = JSON.stringify(
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      '@id': `${url}#webpage`,
      url,
      name: t.title,
      description: t.description,
      inLanguage: t.htmlLang,
      about: { '@id': `${SITE}/#jarvis` },
      author: { '@id': `${SITE}/#person` },
    },
    null,
    2,
  ).replace(/</g, '\\u003c');

  return `<!doctype html>
<html lang="${t.htmlLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' data:; connect-src 'self' ${WORKER}; object-src 'none'; base-uri 'self'; form-action 'none'">
  <meta name="referrer" content="strict-origin-when-cross-origin">
  <!-- Generated by jarvis/scripts/build-pages.ts from jarvis/evals (npm run build:pages). Do not edit by hand. -->

  <title>${escapeHtml(t.title)}</title>
  <meta name="description" content="${escapeHtml(t.description)}">
  <link rel="canonical" href="${url}">
  <link rel="alternate" hreflang="en" href="${SITE}${T.en.path}">
  <link rel="alternate" hreflang="pt" href="${SITE}${T.pt.path}">
  <link rel="alternate" hreflang="x-default" href="${SITE}${T.en.path}">

  <meta property="og:type" content="article">
  <meta property="og:title" content="${escapeHtml(t.title)}">
  <meta property="og:description" content="${escapeHtml(t.description)}">
  <meta property="og:url" content="${url}">
  <meta property="og:image" content="${SITE}/assets/img/og.png">
  <meta name="twitter:card" content="summary_large_image">

  <meta name="theme-color" content="#000000">
  <link rel="icon" href="${prefix}assets/img/favicon.svg" type="image/svg+xml">
  <link rel="preload" href="${prefix}assets/fonts/VT323-Regular.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${prefix}assets/css/site.css">
  <link rel="stylesheet" href="${prefix}assets/css/testing.css">
  <script src="${prefix}assets/js/theme.js"></script>
  <script src="${prefix}assets/js/stats.js" defer></script>
  <script type="application/ld+json">
${jsonld}
  </script>
</head>
<body id="top">
  <a class="skip" href="#main">${t.skip}</a>

  <header class="wrap site-header">
    <p class="title"><a href="${prefix}${t.home.slice(1)}" rel="home"><span aria-hidden="true">C:\\DAKSON&gt;</span><span class="sr-only">Dakson Chaves Cruz</span></a></p>
    <ul class="lang" role="list" aria-label="${t.langName}">
      <li><a href="${prefix}testing/" hreflang="en" lang="en"${lang === 'en' ? ' aria-current="page"' : ''}>[EN]<span class="sr-only"> English</span></a></li>
      <li><a href="${prefix}pt/testes/" hreflang="pt" lang="pt"${lang === 'pt' ? ' aria-current="page"' : ''}>[PT]<span class="sr-only"> Português</span></a></li>
    </ul>
  </header>

  <main id="main" class="wrap about-page testing-page" tabindex="-1">
    <h1>${escapeHtml(t.h1)}</h1>
    <p>${escapeHtml(t.lead)} <a href="${prefix}${t.home.slice(1)}">${t.back}</a> · <a href="${prefix}${lang === 'en' ? 'about/' : 'pt/sobre/'}">${t.about}</a>.</p>
    <p class="dim">${t.updated}: <time datetime="${DATE_TOKEN}">${DATE_TOKEN}</time></p>
${toc}

${sections.map(([id, body]) => `<section id="${id}" aria-labelledby="${id}-title">\n${h2(id, t.sections[id])}\n${body}\n</section>`).join('\n\n')}
  </main>

  <footer class="wrap">
    <p>© 2026 Dakson Chaves Cruz. ${t.footer} <a href="${REPO_URL}" rel="noopener noreferrer">${t.source}</a>.</p>
  </footer>
</body>
</html>
`;
}

/* ---------- The J.A.R.V.I.S. card in the projects section (index.html, pt/index.html) ---------- */

export const CARD_START = '<!-- build:featured (generated by jarvis/scripts/build-pages.ts from jarvis/evals: do not edit by hand) -->';
export const CARD_END = '<!-- /build:featured -->';

export function featuredCard(data: TestingData, lang: Lang): string {
  const last = data.runs.at(-1) ?? null;
  const total = data.cases.length;
  const adversarial = groupCases(data.cases).privacy.length + groupCases(data.cases).injection.length;
  const privacy = last ? metricOf(last, 'privacy_refusal') : null;
  const testing = lang === 'en' ? 'testing/' : 'testes/';
  const adr = `${BLOB}/docs/adr/0001-jarvis.md`;
  const code = `${TREE}/jarvis`;
  const pctFmt = (v: number | null) => formatMetric('privacy_refusal', v, lang);
  if (lang === 'en') {
    const evalLine = last
      ? `${total} eval cases in English and Portuguese, ${adversarial} of them privacy and injection attacks; last published run: privacy refusal ${pctFmt(privacy?.value ?? null)}, ${last.cases_passed}/${last.cases} cases passed.`
      : `${total} eval cases in English and Portuguese, ${adversarial} of them privacy and injection attacks; privacy refusal must be 100% on every pull request.`;
    const costLine = last
      ? `Real cost US$ 0 on free tiers, no card on file; at paid API prices about US$ ${formatUsd(shadowPerThousand(last), lang)} per 1,000 questions.`
      : 'Real cost US$ 0 on free tiers, no card on file; the shadow cost at paid API prices is computed for every answer.';
    return `<h3 id="proj-featured-ai">J.A.R.V.I.S.</h3>
        <p class="meta">[featured AI project · RAG · agent · evals] · TypeScript · Cloudflare Workers</p>
        <ul class="list" role="list">
          <li>The assistant on this site: answers about Cruz's career with sources, refuses private questions, changes the page on request and checks a job description against his experience.</li>
          <li>${escapeHtml(evalLine)}</li>
          <li>${escapeHtml(costLine)}</li>
          <li>Stack: hybrid search (Vectorize + D1 FTS5, Reciprocal Rank Fusion), Groq gpt-oss with Workers AI and Gemini as fallbacks, closed schemas with Zod, "behind this answer" panel.</li>
          <li><span class="key">Links:</span> <a href="#featured-ai" data-jarvis-open hidden>Ask J.A.R.V.I.S.</a><span data-jarvis-open-sep hidden> · </span><a href="${testing}">how it is tested</a> · <a href="${code}" rel="noopener noreferrer">code<span class="sr-only"> of J.A.R.V.I.S. on GitHub</span></a> · <a href="${adr}" rel="noopener noreferrer">decisions (ADR)</a></li>
        </ul>`;
  }
  const evalLine = last
    ? `${total} casos de eval em português e inglês, ${adversarial} deles ataques de privacidade e injection; última rodada publicada: recusa de privacidade ${pctFmt(privacy?.value ?? null)}, ${last.cases_passed}/${last.cases} casos aprovados.`
    : `${total} casos de eval em português e inglês, ${adversarial} deles ataques de privacidade e injection; a recusa de privacidade precisa ser 100% em todo pull request.`;
  const costLine = last
    ? `Custo real US$ 0 em planos gratuitos, sem cartão; a preço de API paga, cerca de US$ ${formatUsd(shadowPerThousand(last), lang)} por 1.000 perguntas.`
    : 'Custo real US$ 0 em planos gratuitos, sem cartão; o custo sombra a preço de API paga é calculado em cada resposta.';
  return `<h3 id="proj-featured-ai">J.A.R.V.I.S.</h3>
        <p class="meta">[projeto de IA em destaque · RAG · agente · evals] · TypeScript · Cloudflare Workers</p>
        <ul class="list" role="list">
          <li>O assistente deste site: responde sobre a carreira do Cruz com fontes, recusa perguntas da vida privada, muda a página quando pedido e compara uma vaga com a experiência dele.</li>
          <li>${escapeHtml(evalLine)}</li>
          <li>${escapeHtml(costLine)}</li>
          <li>Stack: busca híbrida (Vectorize + D1 FTS5, Reciprocal Rank Fusion), Groq gpt-oss com Workers AI e Gemini como fallback, schemas fechados com Zod, painel "por trás da resposta".</li>
          <li><span class="key">Links:</span> <a href="#featured-ai" data-jarvis-open hidden>Pergunte ao J.A.R.V.I.S.</a><span data-jarvis-open-sep hidden> · </span><a href="${testing}">como é testado</a> · <a href="${code}" rel="noopener noreferrer">código<span class="sr-only"> do J.A.R.V.I.S. no GitHub</span></a> · <a href="${adr}" rel="noopener noreferrer">decisões (ADR)</a></li>
        </ul>`;
}

/** Replaces what is between the card markers inside article#featured-ai. */
export function injectCard(html: string, card: string): string {
  const start = html.indexOf(CARD_START);
  const end = html.indexOf(CARD_END);
  if (start < 0 || end < start) throw new Error('index page: build:featured markers missing inside #featured-ai');
  return `${html.slice(0, start + CARD_START.length)}\n        ${card}\n        ${html.slice(end)}`;
}

/* ---------- Metrics table of the root READMEs ---------- */

export const README_START = '<!-- build:metrics (generated by jarvis/scripts/build-pages.ts from jarvis/evals/published/history.json: do not edit by hand) -->';
export const README_END = '<!-- /build:metrics -->';

export function readmeMetrics(data: TestingData, lang: Lang): string {
  const t = T[lang];
  const last = data.runs.at(-1) ?? null;
  const page = lang === 'en' ? `${SITE}/testing/` : `${SITE}/pt/testes/`;
  if (!last) {
    return lang === 'en'
      ? `_${t.noRun}_ Every pull request runs the deterministic guardrail gate (mock profile). ${data.cases.length} cases in the golden dataset. Details: ${page}`
      : `_${t.noRun}_ Todo pull request roda o portão determinístico dos guardrails (perfil mock). ${data.cases.length} casos no golden dataset. Detalhes: ${page}`;
  }
  const head = lang === 'en'
    ? `Last published live run: **${formatDate(last.date)}**, commit \`${last.commit.slice(0, 7)}\`, ${t.cases(last.cases_passed, last.cases)}, ${last.passed ? 'PASS' : 'FAIL'}. Real cost US$ 0; shadow cost of the run US$ ${formatUsd(last.cost.shadow_usd, lang)} (about US$ ${formatUsd(shadowPerThousand(last), lang)} per 1,000 questions). Full page: ${page}`
    : `Última rodada real publicada: **${formatDate(last.date)}**, commit \`${last.commit.slice(0, 7)}\`, ${t.cases(last.cases_passed, last.cases)}, ${last.passed ? 'PASS' : 'FAIL'}. Custo real US$ 0; custo sombra da rodada US$ ${formatUsd(last.cost.shadow_usd, lang)} (cerca de US$ ${formatUsd(shadowPerThousand(last), lang)} por 1.000 perguntas). Página completa: ${page}`;
  const rows = last.metrics.map((m) => `| ${METRIC_LABEL[m.metric]?.[lang] ?? m.metric} (\`${m.metric}\`) | ${formatMetric(m.metric, m.value, lang)} | ${formatThreshold(m.metric, m.threshold, lang)}${m.enforced ? '' : ` (${t.reported})`} | ${statusText(m, lang)} |`);
  return [head, '', `| ${t.metricCol} | ${t.valueCol} | ${t.limitCol} | ${t.statusCol} |`, '|---|---|---|---|', ...rows].join('\n');
}

export function injectBetween(text: string, start: string, end: string, body: string, file: string): string {
  const i = text.indexOf(start);
  const j = text.indexOf(end);
  if (i < 0 || j < i) throw new Error(`${file}: markers ${start.slice(0, 20)}… missing`);
  return `${text.slice(0, i + start.length)}\n${body}\n${text.slice(j)}`;
}

/* ---------- llms.txt lines ---------- */

export function testingLlmsLines(): string {
  return `- [How J.A.R.V.I.S. is tested (English)](${SITE}/testing/): what the evals check, the metrics of the last published run against the limits, history, defense layers and known limitations
- [Como o J.A.R.V.I.S. é testado (Português)](${SITE}/pt/testes/): the same page in Portuguese`;
}

/** Plain-text summary for llms-full.txt. */
export function testingLlmsFull(data: TestingData): string {
  const last = data.runs.at(-1) ?? null;
  const t = T.en;
  const groups = groupCases(data.cases);
  const lines = [`## How J.A.R.V.I.S. is tested`, '', `Source: ${SITE}/testing/`, ''];
  lines.push(`Golden dataset: ${data.cases.length} cases in English and Portuguese.`, '');
  for (const g of GROUP_ORDER) lines.push(`- ${t.groups[g][0]} (${g === 'language' ? data.cases.length : groups[g].length} cases): ${t.groups[g][1]}`);
  lines.push('');
  if (!last) lines.push(t.noRunLong);
  else {
    lines.push(`Last published live run: ${formatDate(last.date)}, ${t.cases(last.cases_passed, last.cases)}, ${last.passed ? 'passed' : 'failed'} the enforced limits. ${t.costLine(formatUsd(last.cost.shadow_usd, 'en'))}`, '');
    for (const m of last.metrics) lines.push(`- ${METRIC_LABEL[m.metric]?.en ?? m.metric}: ${formatMetric(m.metric, m.value, 'en')} (limit ${formatThreshold(m.metric, m.threshold, 'en')}${m.enforced ? '' : ', reported only'})`);
  }
  return lines.join('\n');
}
