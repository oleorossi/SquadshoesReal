/**
 * Atalho global "/" das buscas de tela (SearchInput). Registry módulo-level: cada SearchInput
 * montado (sem disableSlashFocus) entra aqui; o listener único foca o ÚLTIMO registrado que
 * esteja visível — dialogs montam por último, então ganham do fundo da tela.
 * A paleta global (⌘K) consulta `hasVisibleSlashTarget` para não disputar a tecla "/".
 */
const slashTargets: HTMLInputElement[] = [];
let slashListenerAttached = false;

export function isEditableTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable;
}

function handleSlashKey(e: KeyboardEvent) {
  if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
  if (isEditableTarget(e.target)) return;
  for (let i = slashTargets.length - 1; i >= 0; i--) {
    const el = slashTargets[i];
    // offsetParent === null ⇒ escondido (display:none / aba inativa)
    if (el.isConnected && el.offsetParent !== null) {
      e.preventDefault();
      el.focus();
      el.select();
      return;
    }
  }
}

/** Há uma busca de tela visível que vai tomar o "/"? (a paleta global então não abre) */
export function hasVisibleSlashTarget(): boolean {
  return slashTargets.some((el) => el.isConnected && el.offsetParent !== null);
}

export function registerSlashTarget(el: HTMLInputElement) {
  slashTargets.push(el);
  if (!slashListenerAttached) {
    document.addEventListener('keydown', handleSlashKey);
    slashListenerAttached = true;
  }
  return () => {
    const idx = slashTargets.indexOf(el);
    if (idx >= 0) slashTargets.splice(idx, 1);
    if (slashTargets.length === 0 && slashListenerAttached) {
      document.removeEventListener('keydown', handleSlashKey);
      slashListenerAttached = false;
    }
  };
}
