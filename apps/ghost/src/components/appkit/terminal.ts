/**
 * The App Kit terminal: an ordered log of REAL steps, shown like a test runner
 * (`[ RUN ]`, `[ OK ]`, `[ PASS ]`, `[FAIL]`, `[INFO]`, `[WARN]`). The log is pure (tests read
 * `lines`); `mountTerminal` (./terminal-dom.ts) renders it into an `<ol role="log">`.
 */

export type Status = 'RUN' | 'OK' | 'PASS' | 'FAIL' | 'INFO' | 'WARN';
export interface LogLine {
  seq: number;
  status: Status;
  text: string;
  /** Group (app id) so the UI can collapse per app. */
  group?: string;
  at: number;
}

/** The tag as printed, padded to the same width so the column lines up. */
export const TAG: Record<Status, string> = {
  RUN: '[ RUN  ]',
  OK: '[  OK  ]',
  PASS: '[ PASS ]',
  FAIL: '[ FAIL ]',
  INFO: '[ INFO ]',
  WARN: '[ WARN ]',
};

export class TerminalLog {
  readonly lines: LogLine[] = [];
  #seq = 0;
  #subs = new Set<(l: LogLine) => void>();
  constructor(private readonly now: () => number = () => Date.now()) {}
  push(status: Status, text: string, group?: string): LogLine {
    const line: LogLine = { seq: ++this.#seq, status, text, at: this.now() };
    if (group !== undefined) line.group = group;
    this.lines.push(line);
    for (const f of this.#subs) f(line);
    return line;
  }
  run = (t: string, g?: string) => this.push('RUN', t, g);
  ok = (t: string, g?: string) => this.push('OK', t, g);
  pass = (t: string, g?: string) => this.push('PASS', t, g);
  fail = (t: string, g?: string) => this.push('FAIL', t, g);
  info = (t: string, g?: string) => this.push('INFO', t, g);
  warn = (t: string, g?: string) => this.push('WARN', t, g);
  subscribe(f: (l: LogLine) => void): () => void {
    this.#subs.add(f);
    return () => this.#subs.delete(f);
  }
  clear() {
    this.lines.length = 0;
  }
  /** Plain text (for "Copy log"). */
  text(): string {
    return this.lines.map((l) => `${TAG[l.status]} ${l.text}`).join('\n');
  }
}
