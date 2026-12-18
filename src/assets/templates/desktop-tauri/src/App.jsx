/**
 * @file App.jsx
 * @description App minima G360 para escritorio: shell + encabezado + KPI + tabla
 * con datos demo, usando solo los tokens de diseño (var(--g360-*)).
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
    <div className="g360-card" style={{ padding: 'var(--g360-space-lg)', maxWidth: 900, margin: '0 auto' }}>
      <header style={{ marginBottom: 'var(--g360-space-lg)' }}>
        <h1 style={{ fontSize: 'var(--g360-font-size-xl)', color: 'var(--g360-text)' }}>
          Panel de control
        </h1>
        <p style={{ color: 'var(--g360-text-muted)', marginTop: 'var(--g360-space-xs)' }}>
          Indicadores y datos de ejemplo
        </p>
      </header>

      <div style={{ display: 'flex', gap: 'var(--g360-space-md)', flexWrap: 'wrap', marginBottom: 'var(--g360-space-lg)' }}>
        <div style={{ flex: 1, minWidth: 200, background: 'var(--g360-surface-alt)', padding: 'var(--g360-space-md)', borderRadius: 'var(--g360-rounded)', border: '1px solid var(--g360-border)' }}>
          <div style={{ color: 'var(--g360-text-muted)', fontSize: 'var(--g360-font-size-sm)' }}>Ventas totales</div>
          <div style={{ fontSize: 'var(--g360-font-size-xl)', fontWeight: 'var(--g360-font-weight-semibold)', color: 'var(--g360-text)' }}>57.820,50</div>
        </div>
        <div style={{ flex: 1, minWidth: 200, background: 'var(--g360-surface-alt)', padding: 'var(--g360-space-md)', borderRadius: 'var(--g360-rounded)', border: '1px solid var(--g360-border)' }}>
          <div style={{ color: 'var(--g360-text-muted)', fontSize: 'var(--g360-font-size-sm)' }}>Clientes activos</div>
          <div style={{ fontSize: 'var(--g360-font-size-xl)', fontWeight: 'var(--g360-font-weight-semibold)', color: 'var(--g360-text)' }}>24</div>
        </div>
        <div style={{ flex: 1, minWidth: 200, background: 'var(--g360-surface-alt)', padding: 'var(--g360-space-md)', borderRadius: 'var(--g360-rounded)', border: '1px solid var(--g360-border)' }}>
          <div style={{ color: 'var(--g360-text-muted)', fontSize: 'var(--g360-font-size-sm)' }}>Ticket promedio</div>
          <div style={{ fontSize: 'var(--g360-font-size-xl)', fontWeight: 'var(--g360-font-weight-semibold)', color: 'var(--g360-text)' }}>2.409,19</div>
        </div>
      </div>

      <div style={{ background: 'var(--g360-surface)', border: '1px solid var(--g360-border)', borderRadius: 'var(--g360-rounded)' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
          <thead>
            <tr>
              {COLUMNS.map((col) => (
                <th
                  key={col.id}
                  style={{
                    textAlign: col.align,
                    padding: 'var(--g360-space-sm)',
                    color: 'var(--g360-text-muted)',
                    fontSize: 'var(--g360-font-size-xs)',
                    borderBottom: '1px solid var(--g360-border)',
                    fontWeight: 'var(--g360-font-weight-medium)'
                  }}
                >
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {ROWS.map((row) => (
              <tr
                key={row.cliente}
                style={{
                  borderBottom: '1px solid var(--g360-divider)',
                  color: 'var(--g360-text)'
                }}
              >
                {COLUMNS.map((col) => (
                  <td
                    key={`${row.cliente}-${col.id}`}
                    style={{
                      textAlign: col.align,
                      padding: 'var(--g360-space-sm)',
                      fontFamily: col.id === 'monto' ? 'var(--g360-font-mono)' : 'var(--g360-font)',
                      color: col.id === 'estado' && row.estado === 'Error' ? 'var(--g360-error)' : 'inherit'
                    }}
                  >
                    {row[col.id]}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <footer
        style={{
          marginTop: 'var(--g360-space-lg)',
          color: 'var(--g360-text-muted)',
          fontSize: 'var(--g360-font-size-xs)',
          textAlign: 'center'
        }}
      >
        powered by G360
      </footer>
    </div>
  );
);
