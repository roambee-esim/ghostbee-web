/** DOM renderer of the App Kit terminal log (./terminal.ts), kept apart so the log stays DOM-free. */
import { type LogLine, TAG, type TerminalLog } from './terminal';

/** Renders the log into `list` (an `<ol>`), keeps it scrolled to the end unless the user scrolled up. */
export function mountTerminal(log: TerminalLog, list: HTMLElement, scroller: HTMLElement = list) {
  const render = (l: LogLine) => {
    const li = document.createElement('li');
    li.className = `akt__l akt__l--${l.status.toLowerCase()}`;
    const tag = document.createElement('span');
    tag.className = 'akt__tag';
    tag.textContent = TAG[l.status];
    const txt = document.createElement('span');
    txt.className = 'akt__x';
    txt.textContent = l.text;
    li.append(tag, ' ', txt);
    const atEnd = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 40;
    list.append(li);
    if (atEnd) scroller.scrollTop = scroller.scrollHeight;
  };
  for (const l of log.lines) render(l);
  return log.subscribe(render);
}
