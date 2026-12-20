import { describe, expect, it } from 'vitest';
import { credentialGate, credentialKinds, unsupportedCredentialClaims } from './credentials.js';

const cloud = { n: 1, heading: 'Cloud', text: 'AWS e Azure. Usou AWS na Saipos e na Delivery Much, e Azure na Dataside.' };
const education = { n: 2, heading: 'Formação', text: 'Pós-graduação em Engenharia de Software, USP/ESALQ. Engenharia de IA, Alura, 222 horas.' };
const before = { n: 3, heading: 'Antes da tecnologia', text: 'Mais de 8 anos como gerente comercial e supervisor de logística.' };

describe('credentialKinds', () => {
  it.each([
    ['Does he have any AWS certifications?', ['certification']],
    ['Ele é certificado em Kubernetes?', ['certification']],
    ['Ele tem certificação AWS?', ['certification']],
    ['Has he won any awards?', ['award']],
    ['Ele já ganhou algum prêmio?', ['award']],
    ['Does he have a PhD?', ['degree']],
    ["Does he have a master's degree?", ['degree']],
    ['Ele tem mestrado?', ['degree']],
    ['Was he ever a tech lead?', ['leadership']],
    ['Ele já foi líder técnico?', ['leadership']],
    ['Has he worked as a software architect?', ['leadership']],
  ])('%s', (q, kinds) => expect(credentialKinds(q)).toEqual(kinds));

  it.each([
    'Qual a formação acadêmica dele?',
    'Does he have a postgraduate degree?',
    'Ele já foi gerente?',
    'What does he do with AWS?',
    'Quais cursos ele fez?',
  ])('not a credential question: %s', (q) => expect(credentialKinds(q)).toEqual([]));
});

describe('credentialGate', () => {
  it('blocks a certification question when no chunk names a certification', () => {
    expect(credentialGate('Does he have any AWS certifications?', [cloud, education])).toEqual({ kinds: ['certification'], satisfied: false });
  });

  it('blocks degrees and leadership titles that are not documented', () => {
    expect(credentialGate('Ele tem mestrado?', [education])?.satisfied).toBe(false);
    expect(credentialGate('Was he a tech lead?', [before])?.satisfied).toBe(false);
  });

  it('passes when a chunk names the credential', () => {
    const cert = { n: 4, heading: 'Certificações', text: 'AWS Certified Developer, 2025.' };
    expect(credentialGate('Does he have any AWS certifications?', [cloud, cert])?.satisfied).toBe(true);
  });

  it('is null for ordinary questions', () => {
    expect(credentialGate('Qual a formação dele?', [education])).toBeNull();
  });
});

describe('unsupportedCredentialClaims', () => {
  it('flags a credential claim without a supporting citation', () => {
    expect(unsupportedCredentialClaims('He is AWS certified [1].', [cloud])).toHaveLength(1);
    expect(unsupportedCredentialClaims('Ele tem certificação AWS.', [cloud])).toHaveLength(1);
  });

  it('accepts negative sentences and claims cited to a chunk that names the credential', () => {
    expect(unsupportedCredentialClaims('Ele não tem certificação documentada.', [cloud])).toEqual([]);
    expect(unsupportedCredentialClaims('Não trabalhou como tech lead.', [cloud])).toEqual([]);
    expect(unsupportedCredentialClaims('He has not worked as a tech lead.', [cloud])).toEqual([]);
    expect(unsupportedCredentialClaims('Ele foi tech lead na Saipos.', [cloud])).toHaveLength(1);
    const cert = { n: 4, heading: 'Certificações', text: 'AWS Certified Developer, 2025.' };
    expect(unsupportedCredentialClaims('He is AWS Certified Developer [4].', [cloud, cert])).toEqual([]);
  });

  it('ignores answers that claim no credential', () => {
    expect(unsupportedCredentialClaims('He used AWS at Saipos and Delivery Much [1].', [cloud])).toEqual([]);
  });
});
