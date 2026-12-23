import { useMemo, useState } from 'react';
import { Warning } from '@phosphor-icons/react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Drawer, DrawerContent, DrawerDescription, DrawerFooter, DrawerHeader, DrawerTitle } from '@/components/ui/drawer';
import { usePeopleDirectory, useSectorNames } from '@/hooks/usePeopleDirectory';
import {
  DEFAULT_MATRIX, PERM_PROFILES, PERM_SCREENS, cloneDefaults, describeLetters, diffMatrix, toggleAction, type MatrixState,
} from '@/lib/permissionModel';
import PeopleSection, { suggestedProfile } from './access/PeopleSection';
import ProfilesSection from './access/ProfilesSection';
import { HistorySection, MatrixOverview } from './access/MatrixSection';
import { Segmented, titleCase } from './access/shared';

const SECTIONS = [
  { key: 'pessoas', label: 'Pessoas' },
  { key: 'perfis', label: 'Perfis' },
  { key: 'matriz', label: 'Matriz' },
  { key: 'historico', label: 'Histórico' },
] as const;
type SectionKey = typeof SECTIONS[number]['key'];

/**
 * Configurações › Pessoas e acesso (PRÉVIA, chave perm_v2).
 * Tela única: funcionários + usuários do sistema, perfis prontos, matriz e
 * histórico. Edita só em memória — gravar depende da migration 20270106010000.
 */
export default function AccessPeoplePanel({ initialSection = 'pessoas' as SectionKey, initialProfile = 'encarregado', now }: {
  initialSection?: SectionKey; initialProfile?: string; now?: Date;
}) {
  const [section, setSection] = useState<SectionKey>(initialSection);
  const [profile, setProfile] = useState(initialProfile);
  const [saved] = useState<MatrixState>(() => cloneDefaults());
  const [draft, setDraft] = useState<MatrixState>(() => cloneDefaults());
  const [reviewOpen, setReviewOpen] = useState(false);
  const [reason, setReason] = useState('');
  const { data: people = [], isLoading, error } = usePeopleDirectory();
  const { data: sectors = [] } = useSectorNames();

  const changes = useMemo(() => diffMatrix(saved, draft), [saved, draft]);
  const peopleCount = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const p of people) {
      const k = suggestedProfile(p);
      if (k) (m[k] ??= []).push(titleCase(p.nome.split(' ')[0]));
    }
    return m;
  }, [people]);

  return (
    <div className="space-y-4 pb-24">
      <div role="status" className="flex items-start gap-2 rounded-lg border border-[hsl(var(--warning)/0.4)] bg-[hsl(var(--warning-soft))] px-3 py-2.5 text-sm text-[hsl(var(--warning-soft-foreground))]">
        <Warning className="mt-0.5 h-4 w-4 shrink-0" weight="bold" aria-hidden />
        <p><strong>Prévia.</strong> Nada aqui muda o acesso de ninguém. Perfis e matriz são a <strong>proposta</strong>; gravar e proteger no banco só depois da aprovação.</p>
      </div>

      <Segmented label="Seções de pessoas e acesso" items={SECTIONS} value={section} onChange={(v) => setSection(v as SectionKey)} />

      {section === 'pessoas' && (
        isLoading ? <p className="py-10 text-center text-sm text-muted-foreground">Carregando pessoas…</p>
          : error ? (
            <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
              A lista unificada depende da migration da prévia (pessoas_diretorio), ainda não aplicada.
            </p>
          ) : <PeopleSection people={people} sectors={sectors} state={draft} now={now} />
      )}
      {section === 'perfis' && (
        <ProfilesSection
          profile={profile}
          onProfile={setProfile}
          draft={draft}
          saved={saved}
          peopleCount={peopleCount}
          onCell={(p, s, a) => setDraft((d) => toggleAction(d, p, s, a))}
          onCopy={(from) => { setDraft((d) => ({ matrix: { ...d.matrix, [profile]: { ...(d.matrix[from] ?? {}) } } })); toast.success('Copiado — revise e salve.'); }}
          onRestore={() => { setDraft((d) => ({ matrix: { ...d.matrix, [profile]: { ...(DEFAULT_MATRIX[profile] ?? {}) } } })); toast.success('Padrão restaurado.'); }}
        />
      )}
      {section === 'matriz' && <MatrixOverview state={draft} onOpenProfile={(p) => { setProfile(p); setSection('perfis'); }} />}
      {section === 'historico' && <HistorySection />}

      {changes.length > 0 && (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-20 rounded-lg border-2 border-foreground bg-background p-2.5 shadow-lg lg:bottom-4">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 text-sm"><strong>{changes.length}</strong> alteraç{changes.length === 1 ? 'ão' : 'ões'} não salva{changes.length === 1 ? '' : 's'}</p>
            <Button variant="outline" className="h-10" onClick={() => setDraft(cloneDefaults())}>Descartar</Button>
            <Button className="h-10" onClick={() => setReviewOpen(true)}>Revisar</Button>
          </div>
        </div>
      )}

      <Drawer open={reviewOpen} onOpenChange={setReviewOpen}>
        <DrawerContent>
          <DrawerHeader className="text-left">
            <DrawerTitle>Revisar alterações</DrawerTitle>
            <DrawerDescription>Confira o que muda e diga o motivo. Fica no histórico.</DrawerDescription>
          </DrawerHeader>
          <ul className="max-h-[40vh] space-y-1.5 overflow-y-auto px-4">
            {changes.map((c) => (
              <li key={`${c.profile}-${c.screen}`} className="rounded-md border px-3 py-2 text-sm">
                <strong>{PERM_PROFILES.find((p) => p.key === c.profile)?.label}</strong> › {PERM_SCREENS.find((s) => s.key === c.screen)?.label}
                <p className="text-xs text-muted-foreground">{describeLetters(c.from)} → <strong className="text-foreground">{describeLetters(c.to)}</strong></p>
              </li>
            ))}
          </ul>
          <div className="px-4 pt-3">
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Motivo (obrigatório)" aria-label="Motivo da alteração" />
          </div>
          <DrawerFooter>
            <Button
              className="h-12"
              disabled={reason.trim().length < 5}
              onClick={() => { toast.success('Prévia: nada foi gravado.'); setReviewOpen(false); }}
            >
              Salvar {changes.length} alteraç{changes.length === 1 ? 'ão' : 'ões'}
            </Button>
          </DrawerFooter>
        </DrawerContent>
      </Drawer>
    </div>
  );
}
