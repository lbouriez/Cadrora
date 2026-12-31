// Neutral intermission for the supervised, five-second recall task.
// The operator prepares the loaded page out of sight. The modal covers it until
// Start, catches input while transparent, then covers it again until Continue.
export async function prepareFirstLook(page, language) {
  await page.evaluate((labels) => {
    // The browser tab must not give away the product before unaided recall.
    const title = document.title;
    const neutral = () => { if (document.title !== '…') document.title = '…'; };
    neutral();
    const metadata = new MutationObserver(neutral);
    metadata.observe(document.head, { childList: true, subtree: true, characterData: true });
    const host = document.createElement('div');
    const root = host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = `
      dialog { box-sizing: border-box; margin: 0; width: 100vw; height: 100dvh; max-width: none;
        max-height: none; padding: 1rem; border: 0; background: Canvas; color: CanvasText;
        font: 1rem/1.6 system-ui; text-align: center; overscroll-behavior: none; touch-action: none; }
      dialog[open] { display: grid; place-items: center; }
      dialog::backdrop, dialog[data-phase="view"] { background: transparent; }
      button { min-height: 48px; padding: .5rem 1.5rem; font: inherit; cursor: pointer; }
    `;
    const mask = document.createElement('dialog');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = labels.start;
    mask.dataset.phase = 'ready';
    mask.append(button);
    root.append(style, mask);
    document.body.append(host);
    mask.addEventListener('cancel', event => event.preventDefault());
    mask.addEventListener('wheel', event => event.preventDefault(), { passive: false });
    mask.addEventListener('keydown', event => {
      if (mask.dataset.phase === 'view') event.preventDefault();
    });
    mask.showModal();
    button.addEventListener('click', () => {
      let timer;
      function interrupt() { cover(true); }
      function cover(invalid) {
        if (mask.dataset.phase !== 'view') return;
        clearTimeout(timer);
        document.removeEventListener('visibilitychange', interrupt);
        window.removeEventListener('resize', interrupt);
        mask.dataset.phase = invalid ? 'interrupted' : 'recall';
        button.textContent = invalid ? labels.interrupted : labels.resume;
        button.hidden = false;
        button.focus();
        button.addEventListener('click', () => {
          metadata.disconnect();
          document.title = title;
          mask.close();
          host.remove();
        }, { once: true });
      }
      requestAnimationFrame(() => {
        button.hidden = true;
        mask.dataset.phase = 'view';
        document.addEventListener('visibilitychange', interrupt);
        window.addEventListener('resize', interrupt);
        timer = setTimeout(() => cover(false), 5_000);
      });
    }, { once: true });
  }, language === 'fr'
    ? { start: 'Commencer', resume: 'Continuer', interrupted: 'Observation interrompue. Continuer sans la compter.' }
    : { start: 'Start', resume: 'Continue', interrupted: 'Observation interrupted. Continue without counting it.' });
}
