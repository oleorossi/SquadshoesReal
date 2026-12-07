import { describe, expect, it } from 'vitest';
import { resumirAvisosLote, textoAvisos } from '@/lib/lancamentoAvisos';

describe('resumirAvisosLote', () => {
  it('lançamento limpo não gera aviso', () => {
    expect(resumirAvisosLote({ pares_lancados: 120, results: [{ stage_name: 'Corte de Tiras', status: 'lancado', pedido: 120, lancado: 120 }] })).toBeNull();
    // banco antigo (sem status) também não
    expect(resumirAvisosLote({ pares_lancados: 10, results: [{ stage_name: 'Corte de Tiras', pedido: 10, lancado: 10 }] })).toBeNull();
    expect(resumirAvisosLote(null)).toBeNull();
  });

  it('F1: talão já completo é pulado e o resto do lote entra', () => {
    const r = resumirAvisosLote({
      pares_pedidos: 130, pares_lancados: 10, pares_fechados: 0,
      results: [
        { stage_name: 'Corte de Tiras', status: 'sem_saldo', motivo: 'o talão já está completo neste setor.', pedido: 120, lancado: 0 },
        { stage_name: 'Corte de Tiras', status: 'lancado', pedido: 10, lancado: 10 },
      ],
    })!;
    expect(r.tom).toBe('atencao');
    expect(r.titulo).toBe('Lançou 10 pares · 1 aviso');
    expect(r.linhas).toEqual([{ setor: 'Corte de Tiras', status: 'sem_saldo', texto: '1 talão sem nada a lançar: o talão já está completo neste setor' }]);
  });

  it('F2: setor bloqueado pela sequência é pulado sem travar os outros', () => {
    const r = resumirAvisosLote({
      pares_lancados: 10,
      results: [
        { stage_name: 'Corte de Tiras', status: 'lancado', pedido: 10, lancado: 10 },
        { stage_name: 'Colagem', status: 'pulado', pedido: 10, lancado: 0,
          motivo: 'Setor "Colagem": não pode iniciar porque o setor anterior "Silk" não está finalizado (status atual: pendente).' },
      ],
    })!;
    expect(r.linhas[0].setor).toBe('Colagem');
    expect(r.linhas[0].texto).toBe('não lançou (1 talão): não pode iniciar porque o setor anterior "Silk" não está finalizado (status atual: pendente). Os outros setores foram gravados.');
    expect(textoAvisos(r)).toContain('Colagem: não lançou');
  });

  it('F3: faca/total concluídos fora fecham os talões e agrupam por setor', () => {
    const itens = Array.from({ length: 8 }, () => ({ stage_name: 'Costura Cabedal', status: 'fechado' as const, pedido: 120, lancado: 0, fechado: 120 }));
    const r = resumirAvisosLote({ pares_lancados: 0, pares_fechados: 960, results: itens })!;
    expect(r.tom).toBe('atencao');
    expect(r.titulo).toBe('Talões fechados (960 pares) · nada somou no setor');
    expect(r.linhas).toHaveLength(1);
    expect(r.linhas[0].texto).toBe('960 pares já estavam lançados no setor antes dos talões: só fechou 8 talões, sem somar pares.');
  });

  it('limitado ao saldo do setor mostra quanto entrou', () => {
    const r = resumirAvisosLote({
      pares_lancados: 140, pares_fechados: 220,
      results: [{ stage_name: 'Acabamento Palmilha', status: 'limitado', pedido: 360, lancado: 140, fechado: 220 }],
    })!;
    expect(r.linhas[0].texto).toBe('lançou 140 pares de 360 pares; o resto passava do saldo do setor (fechou 220 pares já lançados antes).');
  });

  it('nada entrou nem fechou: tom "nada" (não pode sumir em silêncio)', () => {
    const r = resumirAvisosLote({
      pares_lancados: 0, pares_fechados: 0,
      results: [{ stage_name: 'Aviamento', status: 'sem_saldo', motivo: 'o setor não tem saldo para estes pares.', pedido: 120, lancado: 0 }],
    })!;
    expect(r.tom).toBe('nada');
    expect(r.titulo).toBe('Nada foi lançado');
  });
});
