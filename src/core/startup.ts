/** Plain DOM so this screen survives an unavailable renderer or failed UI import. */
let stall: ReturnType<typeof setTimeout> | undefined;
let panel: HTMLElement | undefined;
let stage = 'Starting GeoFighters';
let lost = false;
export function renderingSuspended() {
  return lost;
}

function hideProblem() {
  panel?.remove();
  panel = undefined;
  document.getElementById('app')?.removeAttribute('inert');
}

function showProblem(title: string, detail: string) {
  if (!panel) {
    panel = document.createElement('section');
    panel.id = 'game-recovery';
    panel.setAttribute('role', 'alertdialog');
    panel.setAttribute('aria-labelledby', 'recovery-title');
    panel.setAttribute('aria-describedby', 'recovery-info');
    panel.setAttribute('aria-modal', 'true');
    const card = document.createElement('div');
    const label = document.createElement('small');
    label.textContent = 'GEO  /  FIGHTERS';
    const headline = document.createElement('h1');
    headline.id = 'recovery-title';
    const message = document.createElement('p');
    message.id = 'recovery-info';
    const retry = document.createElement('button');
    retry.className = 'ui-btn primary';
    retry.textContent = 'Reload game';
    retry.onclick = () => location.reload();
    card.append(label, headline, message, retry);
    panel.append(card);
    document.body.append(panel);
    document.getElementById('app')?.setAttribute('inert', '');
    retry.focus({ preventScroll: true });
  }
  panel.querySelector('h1')!.textContent = title;
  panel.querySelector('p')!.textContent = detail;
}

export function bootProgress(what: string, percent: number) {
  clearTimeout(stall);
  if (!lost) hideProblem();
  stage = what;
  const bar = document.getElementById('loading-bar-fill');
  const label = document.getElementById('loading-text');
  if (bar) bar.style.width = percent + '%';
  if (label) label.textContent = what;
  stall = setTimeout(() => {
    if (!lost)
      showProblem(
        'Still loading',
        stage + ' is taking longer than usual. You can wait or reload to try again.',
      );
  }, 35_000);
}

export function bootComplete() {
  clearTimeout(stall);
  if (!lost) hideProblem();
}

export function bootFailed(error: unknown) {
  clearTimeout(stall);
  const graphics = /webgl|graphics context/i.test(String(error));
  console.error('GeoFighters startup failed during ' + stage, error);
  showProblem(
    graphics ? 'WebGL 2 is unavailable' : 'Couldn’t start the game',
    graphics
      ? 'Enable hardware acceleration or try a browser that supports WebGL 2, then reload.'
      : 'Check your connection and reload to finish loading the game. Your saved profile is unchanged.',
  );
}

export function monitorContext(canvas: HTMLCanvasElement, restore: () => void) {
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost = true;
    showProblem(
      'Restoring graphics',
      'The graphics connection was interrupted. Play resumes when it returns. Reloading can lose progress since your last save.',
    );
  });
  canvas.addEventListener('webglcontextrestored', () => {
    try {
      restore();
      lost = false;
      hideProblem();
    } catch (e) {
      console.error('Graphics restore failed', e);
      showProblem(
        'Graphics interrupted',
        'Reload to reconnect the display. You may lose progress since your last save.',
      );
    }
  });
}
