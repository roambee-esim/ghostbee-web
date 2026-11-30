/**
 * Progressive enhancement: Copy buttons next to codes. Without JS (or without the Clipboard API)
 * the buttons stay hidden and the code is plain selectable text.
 */
const buttons = document.querySelectorAll<HTMLButtonElement>('button[data-copy]');
if (navigator.clipboard) {
  for (const b of buttons) {
    const label = b.textContent ?? '';
    b.hidden = false;
    b.addEventListener('click', async () => {
      const target = b.dataset.copy ? document.getElementById(b.dataset.copy) : null;
      const text = target?.textContent?.trim() ?? '';
      try {
        await navigator.clipboard.writeText(text);
        b.textContent = b.dataset.done ?? label;
      } catch {
        b.textContent = b.dataset.fail ?? label;
      }
      window.setTimeout(() => {
        b.textContent = label;
      }, 2000);
    });
  }
}
