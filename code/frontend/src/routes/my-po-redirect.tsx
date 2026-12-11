import { Navigate, useLocation } from "react-router"

/** My PO is switched off: its address opens the PO list, keeping ?upload=1 to open the reader there. */
export function MyPoRedirect() {
  const { search } = useLocation()
  return <Navigate to={`/merchandise${search}`} replace />
}
