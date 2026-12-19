/**
 * @file kpi-card.js
 * @description <g360-kpi-card> — tarjeta KPI: label, valor (monoespaciada),
 * delta con color de estado, tendencia y hint opcional.
 */

import { LitElement, html, css } from 'lit';

export class G360KpiCard extends LitElement {
  static properties = {
    label: { type: String },
    value: { type: String },
    delta: { type: String },
    trend: { type: String },
    hint: { type: String },
  };

  static styles = css`
    :host { display: block; }
    .card {
      background: var(--g360-surface);
      border: 1px solid var(--g360-border);
      border-radius: var(--g360-radius-lg);
      padding: var(--g360-space-md);
      display: flex;
      flex-direction: column;
      gap: var(--g360-space-xs);
    }
    .label { font-size: var(--g360-font-size-xs); color: var(--g360-text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
    .value { font-size: var(--g360-font-size-2xl); font-family: var(--g360-font-mono); font-weight: var(--g360-font-weight-semibold); color: var(--g360-text); }
    .delta { display: flex; align-items: baseline; gap: var(--g360-space-xs); font-size: var(--g360-font-size-sm); font-weight: var(--g360-font-weight-medium); }
    .delta.up { color: var(--g360-success); }
    .delta.down { color: var(--g360-error); }
    .delta.neutral { color: var(--g360-text-muted); }
    .hint { font-size: var(--g360-font-size-xs); color: var(--g360-text-muted); }
  `;

  constructor() {
    super();
    this.label = '';
    this.value = '';
    this.delta = '';
    this.trend = 'neutral';
    this.hint = '';
  }

  render() {
    return html`
      <div class="card">
        <div class="label">${this.label}</div>
        <div class="value">${this.value}</div>
        ${this.delta ? html`<div class="delta ${this.trend}">${this.delta}</div>` : null}
        ${this.hint ? html`<div class="hint">${this.hint}</div>` : null}
      </div>
    `;
  }
}

customElements.define('g360-kpi-card', G360KpiCard);
