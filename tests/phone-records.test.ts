/**
 * The phone's records setup screens (Documentation/Phone_First_Setup.md, phase B): which screen the
 * server's progress opens, which files the upload takes, and the line under each stage.
 */
import { describe, it, expect } from 'vitest';
import MarkdownIt from 'markdown-it';
import { clock, needsSetupScreens, screenFor, setupRows, span, summaryPartHtml, uploadProblem, MAX_UPLOAD_BYTES, type RecordsProgress } from '../src/utils/phoneRecords';

const stage = (status: RecordsProgress['stages']['lists']['status'], extra = {}) => ({ status, at: null, error: null, ...extra });
const base: RecordsProgress = {
  files: [], stages: { lists: stage('pending'), summary: stage('pending') },
  appleHealth: false, agent: 'deploying', draft: null, verified: false, running: false
};

describe('screenFor', () => {
  it('one screen asks for the file while nothing is uploaded (S4, §6.12)', () => {
    expect(screenFor(base)).toBe('upload');
  });
  it('S6 once a file is uploaded, S7 once the draft is ready, then the encounter', () => {
    const up = { ...base, files: [{ fileName: 'a.pdf', bucketKey: 'k', fileSize: 1 }] };
    expect(screenFor(up)).toBe('setting-up');
    expect(screenFor({ ...up, draft: '**Current Medications**\n- metformin' })).toBe('summary');
    expect(screenFor({ ...up, verified: true })).toBe('verified');
  });
});

describe('needsSetupScreens (a computer, §6.12)', () => {
  const file = [{ fileName: 'a.pdf', bucketKey: 'k', fileSize: 1 }];
  it('until the summary is verified, for a MAIA with no records or with records from this setup', () => {
    expect(needsSetupScreens({ verified: false, files: [] })).toBe(true);
    expect(needsSetupScreens({ verified: false, files: file, fromSetup: true })).toBe(true);
    expect(needsSetupScreens({ verified: true, files: file, fromSetup: true })).toBe(false);
  });
  it('not for records that came from a folder: that MAIA finishes in the full MAIA', () => {
    expect(needsSetupScreens({ verified: false, files: file, fromSetup: false })).toBe(false);
    expect(needsSetupScreens({ verified: false, files: file })).toBe(false);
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

describe('the steps on S6', () => {
  const now = Date.parse('2026-12-15T10:05:30Z');
  const at = '2026-12-15T10:02:00Z';
  const files = [{ fileName: 'Health Records.pdf', bucketKey: 'k', fileSize: 1 }];
  const ai = (status: 'running' | 'done' | 'error', extra = {}) => stage(status, { at: '2026-12-15T10:00:00Z', model: 'Qwen3.8-Max', ...extra });
  const lines = (p: RecordsProgress) => setupRows(p, now).map((r) => [r.name, r.status, r.line, r.time]);
  it('keeps a running clock', () => {
    expect(clock(7_000)).toBe('0:07');
    expect(clock(255_000)).toBe('4:15');
    expect(clock(3_729_000)).toBe('1:02:09');
    expect(span(at, now)).toBe('3:30');
    expect(span(null, now)).toBe('');
  });
  it('shows the private AI and the summary as steps of their own, each on its step', () => {
    const p: RecordsProgress = {
      ...base, files, appleHealth: true, running: true,
      stages: {
        lists: stage('done', { at, doneAt: '2026-12-15T10:02:02Z', categories: 9, pages: 137 }),
        ai: ai('running', { phase: 'deploying' }),
        summary: stage('pending')
      }
    };
    expect(lines(p)).toEqual([
      ['Uploaded', 'done', 'Health Records.pdf', ''],
      ['Lists', 'done', '9 lists from 137 pages', '0:02'],
      ['Your private AI', 'running', 'Deploying Qwen3.8-Max on DigitalOcean', '5:30'],
      ['Patient Summary', 'waiting', 'Starts when your private AI is ready', '']
    ]);
    const writing = { ...p, stages: { ...p.stages, ai: ai('done', { doneAt: '2026-12-15T10:04:00Z' }), summary: stage('running', { startedAt: '2026-12-15T10:04:30Z', phase: 'writing', pages: 137, model: 'Qwen3.8-Max' }) } };
    expect(lines(writing).slice(2)).toEqual([
      ['Your private AI', 'done', 'Qwen3.8-Max, ready', '4:00'],
      ['Patient Summary', 'running', 'Qwen3.8-Max is writing it from 137 pages', '1:00']
    ]);
    const reading = { ...writing, stages: { ...writing.stages, summary: stage('running', { startedAt: '2026-12-15T10:05:00Z', phase: 'reading' }) } };
    expect(lines(reading)[3]).toEqual(['Patient Summary', 'running', 'Reading your records', '0:30']);
  });
  it('says what went wrong', () => {
    const p: RecordsProgress = { ...base, files, stages: { lists: stage('error', { error: 'parse' }), ai: ai('error'), summary: stage('error', { error: 'AGENT_NOT_READY' }) } };
    expect(lines(p).map((r) => r[2])).toEqual(['Health Records.pdf', "MAIA couldn't read this file.", "Your private AI couldn't start.", "Your private AI isn't ready yet."]);
    const notApple = { ...base, files, appleHealth: false, stages: { lists: stage('done'), summary: stage('pending') } };
    expect(lines(notApple)[1][2]).toMatch(/Not an Apple Health export/);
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
