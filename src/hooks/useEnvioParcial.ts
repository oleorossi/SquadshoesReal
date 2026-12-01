import { useSyncExternalStore } from 'react';
import type { EnvioGrades } from '@/lib/talaoPrestador';

/**
 * Envio parcial do talão: a grade escolhida por talão no Enviar (Ateliê ›
 * Bipar talão). Fica num store pequeno para que a lista, o kit (E5) e o
 * romaneio leiam a mesma escolha. Talão sem escolha = vai o saldo inteiro.
 */
let state: EnvioGrades = {};
const listeners = new Set<() => void>();
const emit = () => { for (const l of listeners) l(); };

export const envioParcialStore = {
  get: () => state,
  set(lotId: string, grade: Record<string, number> | null) {
    const next = { ...state };
    if (grade) next[lotId] = grade; else delete next[lotId];
    state = next;
    emit();
  },
  clear() {
    if (Object.keys(state).length === 0) return;
    state = {};
    emit();
  },
  subscribe(l: () => void) {
    listeners.add(l);
    return () => { listeners.delete(l); };
  },
};

export function useEnvioParcial(): EnvioGrades {
  return useSyncExternalStore(envioParcialStore.subscribe, envioParcialStore.get, envioParcialStore.get);
}
