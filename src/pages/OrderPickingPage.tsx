import { Navigate, useLocation } from 'react-router-dom';

/** Rota antiga /conferencia-saida: encaminha para Expedição › Saída, preservando a query (?previa=1). */
export default function OrderPickingPage() {
  const { search } = useLocation();
  return <Navigate to={`/expedicao/saida${search}`} replace />;
}
