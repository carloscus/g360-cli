/**
 * @file data-table.js
 * @description <g360-data-table> — tabla con sort por columna 1, pageSize=25,
 * filtros declarativos, export CSV, estados loading/empty. API mínima:
 * columns[{id,label,type,align}], rows, filters[], onExport, loading, emptyText.
 */

import { LitElement, html, css } from 'lit';

export class G360DataTable extends LitElement {
  static properties = {
    columns: { type: Array },
    rows: { type: Array },
    filters: { type: Array },
    loading: { type: Boolean },
    emptyText: { type: String },
    _sortCol: { type: String },
    _sortDir: { type: String },
    _page: { type: Number },
    _exportCb: { type: Object },
  };

  static styles = css`
    :host { display: block; }
    table { width: 100%; border-collapse: collapse; background: var(--g360-surface); border-radius: var(--g360-radius); overflow: hidden; border: 1px solid var(--g360-border); }
    th, td { padding: var(--g360-space-xs) var(--g360-space-sm); text-align: left; border-bottom: 1px solid var(--g360-divider); font-size: var(--g360-font-size-sm); }
    th { background: var(--g360-surface-alt); color: var(--g360-text-muted); font-weight: var(--g360-font-weight-semibold); cursor: pointer; user-select: none; }
    th:hover { background: var(--g360-hover-overlay); }
    td.numeric, th.numeric { text-align: right; font-family: var(--g360-font-mono); }
    tr:hover td { background: var(--g360-hover-overlay); }
    .toolbar { display: flex; gap: var(--g360-space-sm); margin-bottom: var(--g360-space-sm); align-items: center; flex-wrap: wrap; }
    .export { margin-left: auto; }
    .empty { padding: var(--g360-space-lg); color: var(--g360-text-muted); text-align: center; border: 1px dashed var(--g360-border); border-radius: var(--g360-radius); }
    .loading { padding: var(--g360-space-lg); color: var(--g360-text-muted); text-align: center; }
    .page { display: flex; align-items: center; justify-content: center; gap: var(--g360-space-xs); margin-top: var(--g360-space-sm); font-size: var(--g360-font-size-xs); color: var(--g360-text-muted); }
  `;

  constructor() {
    super();
    this.columns = [];
    this.rows = [];
    this.filters = [];
    this.loading = false;
    this.emptyText = 'Sin datos';
    this._sortCol = this.columns[0]?.id ?? '';
    this._sortDir = 'asc';
    this._page = 1;
    this._exportCb = null;
  }

  set onExport(cb) { this._exportCb = cb; this.requestUpdate(); }

  _sorted() {
    const data = [...this.rows];
    if (!this._sortCol) return data;
    return data.sort((a, b) => {
      const x = a[this._sortCol]; const y = b[this._sortCol];
      const cmp = x < y ? -1 : x > y ? 1 : 0;
      return this._sortDir === 'asc' ? cmp : -cmp;
    });
  }

  _paged(data) {
    const pageSize = 25;
    const start = (this._page - 1) * pageSize;
    return data.slice(start, start + pageSize);
  }

  _exportCSV() {
    if (typeof this._exportCb === 'function') { this._exportCb(this.columns, this.rows); return; }
    const lines = [this.columns.map((c) => c.label).join(',')];
    for (const row of this.rows) lines.push(this.columns.map((c) => String(row[c.id] ?? '')).join(','));
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a'); a.href = url; a.download = 'export.csv'; a.click();
    URL.revokeObjectURL(url);
  }

  render() {
    const data = this._paged(this._sorted());
    return html`
      <div class="toolbar">
        <slot name="filters"></slot>
        <button class="g360-btn export" @click=${this._exportCSV}>Exportar CSV</button>
      </div>
      ${this.loading ? html`<div class="loading">Cargando...</div>` : data.length ? html`
        <table>
          <thead><tr>
            ${this.columns.map((col) => html`
              <th class="${col.align === 'right' ? 'numeric' : ''}" @click=${() => this._sort(col.id)}>${col.label}${this._sortCol === col.id ? (this._sortDir === 'asc' ? ' ▲' : ' ▼') : ''}</th>
            `)}
          </tr></thead>
          <tbody>
            ${data.map((row) => html`<tr>
              ${this.columns.map((col) => {
                const align = col.align === 'right' ? 'numeric' : '';
                const cls = col.type === 'number' || col.type === 'currency' ? 'numeric' : align;
                return html`<td class="${cls}">${row[col.id] ?? ''}</td>`;
              })}
            </tr>`)}
          </tbody>
        </table>
        <div class="page">Página ${this._page} de ${Math.ceil(this.rows.length / 25)}</div>
      ` : html`<div class="empty">${this.emptyText}</div>`}
    `;
  }

  _sort(id) {
    if (this._sortCol === id) this._sortDir = this._sortDir === 'asc' ? 'desc' : 'asc';
    else { this._sortCol = id; this._sortDir = 'asc'; }
    this._page = 1;
  }
}

customElements.define('g360-data-table', G360DataTable);
