import { Navigate, useLocation } from 'react-router-dom';
import { destinoImprimirFichas } from '@/lib/printWorkSheetsDeepLink';

/** Rota antiga /imprimir-fichas: encaminha para talões, cartões ou a ficha de expedição. */
export default function ImprimirFichasRedirect() {
  const { search } = useLocation();
  return <Navigate to={destinoImprimirFichas(search)} replace />;
}
