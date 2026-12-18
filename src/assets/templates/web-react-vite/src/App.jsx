/**
 * @file App.jsx
 * @description App mínima G360: shell + page header + KPI + tabla con datos demo,
 * consumiendo los web components Lit del kit G360 y los tokens de diseño.
 */

import { useState } from 'react';

const COLUMNS = [
  { id: 'cliente', label: 'Cliente', type: 'text', align: 'left' },
  { id: 'monto', label: 'Monto', type: 'currency', align: 'right' },
  { id: 'estado', label: 'Estado', type: 'text', align: 'left' },
];

const ROWS = [
  { cliente: 'Acme S.A.', monto: '12.500,00', estado: 'Pagado' },
  { cliente: 'Globex', monto: '8.340,50', estado: 'Pendiente' },
  { cliente: 'Initech', monto: '21.000,00', estado: 'Pagado' },
  { cliente: 'Umbrella', monto: '4.210,00', estado: 'Error' },
  { cliente: 'Stark', monto: '15.770,00', estado: 'Pendiente' },
];

export default function App() {
  const [active, setActive] = useState('panel');

  const nav = [
    { id: 'panel', label: 'Panel', icon: 'dashboard' },
    { id: 'ventas', label: 'Ventas', icon: 'shopping-cart' },
    { id: 'clientes', label: 'Clientes', icon: 'users' },
  ];

  return (
    <g360-app-shell brand="G360" activeId={active} nav={nav} footerSignature="powered by G360">
      <g360-page-header title="Panel de control" subtitle="Indicadores y datos de ejemplo">
        <button slot="actions" className="g360-btn" onClick={() => setActive('ventas')}>
          Ir a Ventas
        </button>
      </g360-page-header>

      <div className="g360-card" style={{ padding: 'var(--g360-space-lg)', maxWidth: 900, margin: '0 auto' }}>
        <g360-kpi-card label="Ventas totales" value="57.820,50" delta="+12,4 %" trend="up" hint="vs mes anterior" />
        <g360-kpi-card label="Clientes activos" value="24" delta="-2" trend="down" hint="desde la ultima semana" />
        <g360-kpi-card label="Ticket promedio" value="2.409,19" delta="+3,1 %" trend="up" hint="por transaccion" />
      </div>

      <div style={{ padding: 'var(--g360-space-lg)', maxWidth: 900, margin: '0 auto' }}>
        <g360-data-table
          columns={COLUMNS}
          rows={ROWS}
          emptyText="Sin registros disponibles"
          loading={false}
        >
          <span slot="filters">Filtros: estado, rango de fechas</span>
        </g360-data-table>
      </div>
    </g360-app-shell>
  );
}
