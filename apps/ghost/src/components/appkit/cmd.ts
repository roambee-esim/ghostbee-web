/**
 * Puts a message into an element and shows shell commands in it (`adb kill-server`) as `<code>`
 * that never breaks across lines, so the command can be read and copied as one piece.
 * Text only (no HTML from strings): the command is matched literally.
 */
const COMMANDS = ['adb kill-server'];

export function setTextWithCommands(el: HTMLElement, text: string) {
  el.replaceChildren();
  let rest = text;
  while (rest) {
    let at = -1;
    let cmd = '';
    for (const c of COMMANDS) {
      const i = rest.indexOf(c);
      if (i !== -1 && (at === -1 || i < at)) {
        at = i;
        cmd = c;
      }
    }
    const doc = el.ownerDocument;
    if (at === -1) {
      el.appendChild(doc.createTextNode(rest));
      break;
    }
    if (at > 0) el.appendChild(doc.createTextNode(rest.slice(0, at)));
    const code = doc.createElement('code');
    code.className = 'gw-cmd';
    code.dir = 'ltr';
    code.translate = false;
    code.textContent = cmd;
    el.appendChild(code);
    rest = rest.slice(at + cmd.length);
  }
}
