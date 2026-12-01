import { Link } from 'react-router-dom';
import { ArtisanalStrapNeedsBoard } from '@/components/artisanal-straps/ArtisanalStrapNeedsBoard';
import { EditorialPageHeader } from '@/components/layout/EditorialPageHeader';
import { Button } from '@/components/ui/button';

export default function ArtisanalStrapNeedsPage() {
  return (
    <div className="mx-auto w-full max-w-[90rem] space-y-4 px-3 pb-24 sm:px-4">
      <EditorialPageHeader
        sectionLabel="ENGENHARIA · TIRAS"
        title="Necessidade de tiras artesanais"
        description="Tudo que os pedidos ativos precisam de tira artesanal: necessário, estoque, o que foi para o prestador e o que ainda falta."
        density="compact"
        actions={(
          <Button asChild variant="outline" size="sm" className="min-h-11">
            <Link to="/tiras-artesanais">Central de Tiras</Link>
          </Button>
        )}
      />
      <ArtisanalStrapNeedsBoard />
    </div>
  );
}
