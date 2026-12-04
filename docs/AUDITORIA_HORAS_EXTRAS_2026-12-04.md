# Auditoria — motor de horas (relógio de ponto) · 04/12/2026

Dados reais (somente leitura) de set–nov/2026; histórico de 28 importações (AGL_001.TXT ×10, RegistroPresença.xls ×17, RelatórioPresença ×1).

## Onde está o motor
- Leitura: `hooks/useTimesheet.ts` (XLS RegistroPresença, AGL TSV/largura fixa/AFD), `lib/ponto/parseRelatorioPresenca.ts`, `lib/timeClockParser.ts`; importação em `pages/Timesheet.tsx`.
- Dia: `lib/hourlyPayroll.ts` (`splitDayMinutes`), `lib/ponto/overnightPunches.ts`, `interpretDayPunches.ts`.
- Folha: `lib/salaryPayroll.ts` (`computePeriodFolha`, regra `falta-como-horas-v3`), `payrollComparativo.ts`.
- Semana: `lib/ponto/timeBalanceReports.ts` + `timeBalancePeriod.ts` → tela "Horas e conferência".

## Corrigido neste PR
1. **Almoço descontado duas vezes** (9 dias, ~69 min): o intervalo passa a ser a MAIOR pausa entre pares que toca 11h–15h, contada inteira. Ex.: Camila 26/09 `10:10 13:53 14:34 17:32` descontava 53 min em vez de 19.
2. **Saldo semanal contra a carga do contrato** (`work_schedules.weekly_hours`, 44h ÷ dias escalados = 8h48), não contra 9h/dia da escala 08–18. Feriado reduz a meta; sábado/domingo fora da escala têm meta 0.
3. **Batida incompleta não vira dívida na semana** (igual à folha): fica "a confirmar". 183 → 145 semanas devendo; 38 semanas deixaram de aparecer como dívida. Ex.: Thais S38 −54h → 0; Camila S42 −2h41 → +6h55.
4. **Alertas CLT (só aviso, sem mudar valores):** noturno 22h–5h com hora reduzida, dia > 10h, almoço < 1h em jornada > 6h, descanso < 11h entre dias.
5. **Leitura:** batida repetida no mesmo minuto e toque duplo (≤ 2 min) que deixava o dia ímpar são ignorados na importação (batida manual `*` nunca). Ex. reais: Thais 18/08 `07:12 20:58 21:00`; Camila 19/08 `07:54 12:42 12:44 13:58 20:01`.
6. Tela semanal no iPhone/iPad retrato sem rolagem lateral.

## Decisões pendentes (dono)
- Carga diária 9h (45h/sem) × contrato 44h — recomendado 8h48/dia na folha.
- Tolerância art. 58 §1º (5/10 min) nos débitos — hoje 0.
- Intervalo < 1h: CLT art. 71 §4º manda pagar o suprimido +50%; hoje é descontado.
- Adicional noturno 20% + hora reduzida; DSR sobre HE.
- Taxas de HE abaixo de salário/220×1,5 para salários > R$ 1.650.
- Inativos sem data de desligamento; feriados facultativos (Carnaval/Corpus Christi) e 12/10 duplicado.
- Quarentena: matrícula 9 (valquiria) com batidas desde 23/09 sem vínculo; matrículas 8 e 34 com batidas idênticas em 34 de 57 dias.
