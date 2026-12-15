/**
 * The phone's records setup screens (Documentation/Phone_First_Setup.md, phase B): which screen the
 * server's progress opens, which files the upload takes, and the line under each stage.
 */
import { describe, it, expect } from 'vitest';
import MarkdownIt from 'markdown-it';
import { elapsed, screenFor, stageLine, summaryPartHtml, uploadProblem, MAX_UPLOAD_BYTES, type RecordsProgress } from '../src/utils/phoneRecords';

const stage = (status: RecordsProgress['stages']['lists']['status'], extra = {}) => ({ status, at: null, error: null, ...extra });
const base: RecordsProgress = {
  files: [], stages: { lists: stage('pending'), summary: stage('pending') },
  appleHealth: false, agent: 'deploying', draft: null, verified: false, running: false
};

describe('screenFor', () => {
  it('S4, then S5 after Continue, while nothing is uploaded', () => {
    expect(screenFor(base, false)).toBe('records');
    expect(screenFor(base, true)).toBe('upload');
  });
  it('S6 once a file is uploaded, S7 once the draft is ready, then the encounter', () => {
    const up = { ...base, files: [{ fileName: 'a.pdf', fileSize: 1 }] };
    expect(screenFor(up, false)).toBe('setting-up');
    expect(screenFor({ ...up, draft: '**Current Medications**\n- metformin' }, false)).toBe('summary');
    expect(screenFor({ ...up, verified: true }, false)).toBe('verified');
  });
});

describe('uploadProblem', () => {
  it('takes a PDF up to 50 MB', () => {
    expect(uploadProblem({ name: 'Health Records.pdf', type: 'application/pdf', size: 1000 })).toBeNull();
    expect(uploadProblem({ name: 'export.PDF', type: '', size: 1000 })).toBeNull();
    expect(uploadProblem({ name: 'big.pdf', type: 'application/pdf', size: MAX_UPLOAD_BYTES + 1 })).toMatch(/50 MB/);
    expect(uploadProblem({ name: 'photo.jpg', type: 'image/jpeg', size: 1000 })).toMatch(/PDF/);
  });
});

describe('the line under a stage', () => {
  const now = Date.parse('2026-12-15T10:05:30Z');
  const at = '2026-12-15T10:02:00Z';
  it('counts minutes', () => {
    expect(elapsed(at, now)).toBe('3 min');
    expect(elapsed('2026-12-15T10:05:00Z', now)).toBe('under a minute');
    expect(elapsed(null, now)).toBe('');
  });
  it('says what each state means', () => {
    expect(stageLine('lists', stage('running', { at }), base, now)).toBe('Working, 3 min');
    expect(stageLine('summary', stage('waiting', { at }), base, now)).toBe('Waiting for your private AI, 3 min');
    expect(stageLine('lists', stage('error', { error: 'parse' }), base, now)).toBe("MAIA couldn't read this file.");
    expect(stageLine('summary', stage('error', { error: 'AGENT_NOT_READY' }), base, now)).toBe("Your private AI isn't ready yet.");
    expect(stageLine('lists', stage('done'), { appleHealth: false }, now)).toMatch(/Not an Apple Health export/);
    expect(stageLine('lists', stage('done'), { appleHealth: true }, now)).toBe('');
  });
});

describe('the summary on S7', () => {
  const md = new MarkdownIt({ html: false, linkify: false, breaks: true });
  const render = (text: string) => summaryPartHtml((m) => md.render(m), text);

  it('shows the uploaded file\'s citations as pages that open', () => {
    const html = render('- **Metformin** 500 mg [File 1 p.96]\n- Lisinopril [File 1 p.12, p.14]');
    expect(html).toContain('(<a href="#" class="pr-pg" data-page="96">p.&nbsp;96</a>)');
    expect(html).toContain('data-page="12"');
    expect(html).toContain('data-page="14"');
    expect(html).not.toContain('File 1');
  });

  it('leaves another file\'s citation as written, and the summary\'s own markup as text', () => {
    expect(render('Seen in clinic [File 2 p.3]')).toContain('[File 2 p.3]');
    expect(render('Allergy <b onclick="x()">penicillin</b>')).toContain('&lt;b onclick=&quot;x()&quot;&gt;');
  });
});
