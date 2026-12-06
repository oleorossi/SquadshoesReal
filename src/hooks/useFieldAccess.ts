import { useCallback } from 'react';
import { useAccessControl } from '@/hooks/useAccessControl';
import { canSeeField, cloneDefaults, isPermissoesV2, profileFromLegacyRoles, type MatrixState } from '@/lib/permissionModel';

/**
 * Pode ver um VALOR (R$) sensível — valor do pedido, preço da sandália, custo,
 * tarifa de prestador, salário…? Padrão fechado: só com "$" na tela.
 *
 * PRÉVIA: enquanto a migration 20270106010000 não é aplicada, usa a matriz
 * padrão do código + o perfil sugerido a partir dos papéis de hoje.
 * ⚠ Isto só ESCONDE no front. A proteção real é a view mascarada/RPC no banco.
 */
export function useFieldAccess(state: MatrixState = DEFAULT_STATE) {
  const { isAdmin, roles, operadorCorte, loading } = useAccessControl();

  const canSee = useCallback(
    (fieldKey: string) => {
      // Prévia desligada: nada muda em relação ao sistema de hoje.
      if (!isPermissoesV2()) return isAdmin || fieldKey !== 'pedido.valor' || legacySeesOrderValues(roles);
      if (loading) return false;
      const profile = isAdmin ? 'admin' : profileFromLegacyRoles(roles, { corte: (operadorCorte?.length ?? 0) > 0 });
      return canSeeField({ profile, state }, fieldKey);
    },
    [loading, isAdmin, roles, operadorCorte, state],
  );
  return { canSee, loading };
}

/** Regra de hoje: só produção e almoxarifado (sozinhos) não veem valor de pedido. */
function legacySeesOrderValues(roles: string[]): boolean {
  return roles.some((r) => r !== 'producao' && r !== 'almoxarifado');
}

const DEFAULT_STATE: MatrixState = cloneDefaults();
