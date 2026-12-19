/**
 * @file app-shell.js
 * @description <g360-app-shell> — maquetón de app: nav colapsable < bpLg,
 * brand, contenido por activeId y firma de pie siempre visible.
 */

import { LitElement, html, css } from 'lit';

export class G360AppShell extends LitElement {
  static properties = {
    brand: { type: String },
    activeId: { type: String },
    footerSignature: { type: String },
    collapsed: { type: Boolean, reflect: true },
  };

  static styles = css`
    :host {
      display: flex;
      flex-direction: column;
      height: 100vh;
      background: var(--g360-bg);
      color: var(--g360-text);
    }
    .shell {
      display: flex;
      flex: 1;
      overflow: hidden;
    }
    nav {
      width: 260px;
      flex-shrink: 0;
      background: var(--g360-surface);
      border-right: 1px solid var(--g360-border);
      overflow-y: auto;
    }
    .brand {
      padding: var(--g360-space-md);
      font-weight: var(--g360-font-weight-semibold);
      font-size: var(--g360-font-size-lg);
      border-bottom: 1px solid var(--g360-border);
    }
    .nav-item {
      padding: var(--g360-space-xs) var(--g360-space-md);
      cursor: pointer;
      border-left: 4px solid transparent;
    }
    .nav-item:hover { background: var(--g360-hover-overlay); }
    .nav-item.active {
      border-left-color: var(--g360-accent);
      background: var(--g360-accent-soft);
      color: var(--g360-on-accent);
    }
    main { flex: 1; padding: var(--g360-space-lg); overflow-y: auto; }
    footer {
      padding: var(--g360-space-sm) var(--g360-space-md);
      border-top: 1px solid var(--g360-border);
      font-size: var(--g360-font-size-xs);
      color: var(--g360-text-muted);
      background: var(--g360-surface);
    }
    @media (max-width: 1024px) {
      nav { position: fixed; top: 0; left: 0; bottom: 0; z-index: var(--g360-z-dropdown); transform: translatex(-100%); transition: transform var(--g360-duration-base) var(--g360-ease-standard); }
      nav.open { transform: translatex(0); }
      main { width: 100%; }
    }
  `;

  constructor() {
    super();
    this.brand = 'G360';
    this.activeId = '';
    this.footerSignature = '';
    this.collapsed = false;
  }

  _toggle() { this.collapsed = !this.collapsed; }

  render() {
    const nav = this.nav || [];
    return html`
      <div class="shell">
        <nav class="${this.collapsed ? '' : 'open'}">
          <div class="brand">${this.brand}</div>
          ${nav.map((item) => html`
            <div class="nav-item ${item.id === this.activeId ? 'active' : ''}" @click=${() => this._onNav(item.id)}>
              ${item.label}
            </div>
          `)}
        </nav>
        <main><slot></slot></main>
      </div>
      <footer>${this.footerSignature}</footer>
    `;
  }

  _onNav(id) { this.dispatchEvent(new CustomEvent('nav-select', { detail: { id }, bubbles: true, composed: true })); }
}

customElements.define('g360-app-shell', G360AppShell);
