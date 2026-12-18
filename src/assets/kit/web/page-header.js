/**
 * @file page-header.js
 * @description <g360-page-header> — título, subtítulo, acciones a la derecha y
 * breadcrumb. API mínima: title, subtitle, actions[], breadcrumb[].
 */

import { LitElement, html, css } from 'lit';

export class G360PageHeader extends LitElement {
  static properties = {
    title: { type: String },
    subtitle: { type: String },
    actions: { type: Array },
    breadcrumb: { type: Array },
  };

  static styles = css`
    :host { display: block; }
    header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: var(--g360-space-md);
      padding: var(--g360-space-sm) 0;
      border-bottom: 1px solid var(--g360-border);
    }
    .meta h1 {
      margin: 0;
      font-size: var(--g360-font-size-xl);
      font-weight: var(--g360-font-weight-semibold);
      color: var(--g360-text);
    }
    .meta p {
      margin: 0;
      font-size: var(--g360-font-size-sm);
      color: var(--g360-text-muted);
    }
    .actions { display: flex; gap: var(--g360-space-xs); }
    .breadcrumb {
      display: flex;
      gap: var(--g360-space-xs);
      font-size: var(--g360-font-size-xs);
      color: var(--g360-text-muted);
      margin-bottom: var(--g360-space-sm);
    }
    .crumb a { color: var(--g360-accent); text-decoration: none; }
    .crumb a:hover { text-decoration: underline; }
    .crumb::before { content: '>'; margin: 0 var(--g360-space-xs); color: var(--g360-border); }
    .crumb:first-child::before { content: ''; margin: 0; }
  `;

  constructor() {
    super();
    this.title = '';
    this.subtitle = '';
    this.actions = [];
    this.breadcrumb = [];
  }

  render() {
    return html`
      <div class="breadcrumb">
        ${this.breadcrumb.map((b) => html`<span class="crumb">${b.label}</span>`)}
      </div>
      <header>
        <div class="meta">
          <h1>${this.title}</h1>
          ${this.subtitle ? html`<p>${this.subtitle}</p>` : null}
        </div>
        <div class="actions">
          ${this.actions.map((a) => html`
            <button class="g360-btn" @click=${() => this._onAction(a.id)}>${a.label}</button>
          `)}
          <slot name="actions"></slot>
        </div>
      </header>
    `;
  }

  _onAction(id) { this.dispatchEvent(new CustomEvent('header-action', { detail: { id }, bubbles: true, composed: true })); }
}

customElements.define('g360-page-header', G360PageHeader);
