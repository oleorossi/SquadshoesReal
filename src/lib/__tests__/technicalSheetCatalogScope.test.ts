import { describe, expect, it } from 'vitest';
import {
  draftMaterialsPublishBlockMessage,
  isDraftCatalogFicha,
  isPublishedCatalogFicha,
  isPublishBlockedByDraftMaterials,
  isPublishStatusTransition,
  matchesCatalogScope,
  stripPublishStatusFromPatch,
} from '@/lib/technicalSheetCatalogScope';

describe('technicalSheetCatalogScope', () => {
  it('hub só aceita publicada', () => {
    expect(isPublishedCatalogFicha('publicada')).toBe(true);
    expect(isPublishedCatalogFicha('validada')).toBe(false);
    expect(isPublishedCatalogFicha('rascunho')).toBe(false);
    expect(matchesCatalogScope('publicada', 'published')).toBe(true);
    expect(matchesCatalogScope('em_revisao', 'published')).toBe(false);
  });

  it('área de rascunhos inclui rascunho, em_revisao e validada', () => {
    expect(isDraftCatalogFicha('rascunho')).toBe(true);
    expect(isDraftCatalogFicha('em_revisao')).toBe(true);
    expect(isDraftCatalogFicha('validada')).toBe(true);
    expect(isDraftCatalogFicha('publicada')).toBe(false);
    expect(isDraftCatalogFicha('arquivada')).toBe(false);
    expect(matchesCatalogScope('validada', 'drafts')).toBe(true);
  });

  it('detecta bloqueio de publicar com material sem estoque', () => {
    expect(isPublishBlockedByDraftMaterials(
      'Não é possível publicar a ficha: 2 material(is) ainda sem vínculo com o estoque (COLA, FRETE). Vincule ou desative/remova as linhas-rascunho na Precificação.',
    )).toBe(true);
    expect(isPublishBlockedByDraftMaterials('rede indisponível')).toBe(false);
  });

  it('só trata como publicação a transição para validada/publicada', () => {
    expect(isPublishStatusTransition('rascunho', 'publicada')).toBe(true);
    expect(isPublishStatusTransition('em_revisao', 'validada')).toBe(true);
    expect(isPublishStatusTransition('rascunho', 'em_revisao')).toBe(false);
    expect(isPublishStatusTransition('publicada', 'publicada')).toBe(false);
    expect(isPublishStatusTransition('validada', 'publicada')).toBe(false);
    expect(isPublishStatusTransition('publicada', 'em_revisao')).toBe(false);
  });

  it('Salvar tira o status de publicação do patch e deixa o resto gravar', () => {
    const { patch, blockedMessage } = stripPublishStatusFromPatch(
      { name: 'R01', status_ficha: 'publicada', sale_price: 15 },
      'rascunho',
      ['Placa fibra', 'Solado', 'Novo material', 'Novo material'],
    );
    expect(patch).toEqual({ name: 'R01', sale_price: 15 });
    expect(blockedMessage).toBe(draftMaterialsPublishBlockMessage(
      ['Placa fibra', 'Solado', 'Novo material', 'Novo material'],
    ));
    expect(blockedMessage).toContain('aba Precificação');
    expect(isPublishBlockedByDraftMaterials(blockedMessage)).toBe(true);

    const ok = stripPublishStatusFromPatch(
      { name: 'R01', status_ficha: 'publicada' },
      'rascunho',
      [],
    );
    expect(ok.blockedMessage).toBeNull();
    expect(ok.patch).toEqual({ name: 'R01', status_ficha: 'publicada' });

    const plainSave = stripPublishStatusFromPatch(
      { sale_price: 15 },
      'rascunho',
      ['Placa fibra'],
    );
    expect(plainSave.blockedMessage).toBeNull();
    expect(plainSave.patch).toEqual({ sale_price: 15 });
  });
});
