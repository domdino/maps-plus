/**
 * One shared toast for every feature, shown just left of the Maps Plus control box (or
 * bottom-right when the box isn't on screen).
 */
import { BASE_CSS, h, removeHost, shadowHost } from './dom';

const HOST_ID = 'maps-plus-toast';
export const CONTROL_BOX_ID = 'maps-plus-control-box';

const CSS =
  BASE_CSS +
  `
:host { position: fixed; z-index: 2147482500; pointer-events: none; }
.toast {
  max-width: 300px; padding: 9px 13px; border-radius: 10px; background: var(--mp-fg); color: var(--mp-bg);
  box-shadow: 0 2px 10px rgba(0,0,0,.3); font-size: 12.5px;
}
`;

let timer: ReturnType<typeof setTimeout> | undefined;

export function toast(message: string, ms = 4000): void {
  const root = shadowHost(HOST_ID, CSS);
  const host = root.host as HTMLElement;
  let el = root.querySelector<HTMLElement>('.toast');
  if (!el) {
    el = h('div', { class: 'mp toast', role: 'status' });
    root.append(el);
  }
  el.textContent = message;
  const box = document.getElementById(CONTROL_BOX_ID)?.getBoundingClientRect();
  if (box && box.width) {
    host.style.right = `${Math.round(window.innerWidth - box.left + 10)}px`;
    host.style.bottom = `${Math.round(window.innerHeight - box.bottom)}px`;
  } else {
    host.style.right = '24px';
    host.style.bottom = '120px';
  }
  clearTimeout(timer);
  timer = setTimeout(hideToast, ms);
}

export function hideToast(): void {
  clearTimeout(timer);
  removeHost(HOST_ID);
}
