import { useCallback } from 'react';
import { useAccessControl } from '@/hooks/useAccessControl';
import {
  canSeeField, cloneDefaults, isPermissoesV2, profilesFromLegacyRoles,
  type EffectiveInput, type MatrixState,
} from '@/lib/permissionModel';

/**
 * Pode ver um CAMPO SENSÍVEL (valor do pedido, preço da sandália, custo,
 * tarifa de prestador…)? Padrão fechado: só quem tem grant explícito.
 *
 * PRÉVIA: enquanto a migration 20270101075000 não é aplicada, a decisão usa a
 * matriz padrão do código (permissionModel) + o papel legado do usuário.
 * ⚠ Isto só ESCONDE no front. A proteção real é a view mascarada/RPC no banco
 * (ver MATRIZ.md › Fases) — não trate este hook como controle de segurança.
 */
export function useFieldAccess(state: MatrixState = DEFAULT_STATE) {
  const { isAdmin, roles, operadorCorte, loading } = useAccessControl();

  const input = useCallback((): EffectiveInput => {
    const profiles = new Set(profilesFromLegacyRoles(roles));
    if (isAdmin) profiles.add('admin');
    if (operadorCorte) profiles.add('corte');
    return { profiles: [...profiles], state };
  }, [isAdmin, roles, operadorCorte, state]);

  const canSee = useCallback(
    (fieldKey: string) => {
      // Prévia desligada: nada muda em relação ao sistema de hoje.
      if (!isPermissoesV2()) return isAdmin || fieldKey !== 'pedido.valor' || legacySeesOrderValues(roles);
      return loading ? false : canSeeField(input(), fieldKey);
    },
    [input, loading, isAdmin, roles],
  );
  return { canSee, loading };
}

/** Regra de hoje: só produção e almoxarifado (sozinhos) não veem valor de pedido. */
function legacySeesOrderValues(roles: string[]): boolean {
  return roles.some((r) => r !== 'producao' && r !== 'almoxarifado');
}

const DEFAULT_STATE: MatrixState = {
  matrix: cloneDefaults().matrix,
  fields: cloneDefaults().fields,
};
