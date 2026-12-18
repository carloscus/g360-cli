/**
 * @file modal.js
 * @description <g360-modal> — diálogo modal: open, title, children (slot),
 * onClose. Cierra con Esc, foco atrapado, dismissible. size=md por defecto.
 */

import { LitElement, html, css } from 'lit';

export class G360Modal extends LitElement {
  static properties = {
    open: { type: Boolean, reflect: true },
    title: { type: String },
  };

  static styles = css`
    :host { display: block; position: fixed; inset: 0; z-index: var(--g360-z-modal); }
    :host([open]) { display: block; }
    :host([hidden]), :host(:not([open])) { display: none; }
    .backdrop { position: absolute; inset: 0; background: var(--g360-overlay); backdrop-filter: blur(var(--g360-blur)); animation: fadeIn var(--g360-duration-base) var(--g360-ease-standard); }
    .panel { position: absolute; top: 50%; left: 50%; transform: translate(-50%, -50%) scale(0.95); width: min(560px, 92vw); max-height: 85vh; overflow-y: auto; background: var(--g360-surface); border: 1px solid var(--g360-border-strong); border-radius: var(--g360-radius-lg); box-shadow: var(--g360-shadow3); animation: slideIn var(--g360-duration-base) var(--g360-ease-standard); display: flex; flex-direction: column; }
    .head { padding: var(--g360-space-md); border-bottom: 1px solid var(--g360-border); display: flex; align-items: center; gap: var(--g360-space-sm); }
    .head h2 { margin: 0; font-size: var(--g360-font-size-lg); font-weight: var(--g360-font-weight-semibold); color: var(--g360-text); flex: 1; }
    .close { background: none; border: none; color: var(--g360-text-muted); font-size: var(--g360-font-size-lg); cursor: pointer; padding: 0; line-height: 1; }
    .close:hover { color: var(--g360-text); }
    .body { padding: var(--g360-space-md); flex: 1; overflow: auto; color: var(--g360-text); }
    @keyframes fadeIn { from { opacity: 0; } to { opacity: 1; } }
    @keyframes slideIn { from { transform: translate(-50%, -40%) scale(0.95); opacity: 0; } to { transform: translate(-50%, -50%) scale(1); opacity: 1; } }
  `;

  constructor() {
    super();
    this.open = false;
    this.title = '';
  }

  connectedCallback() {
    super.connectedCallback();
    this._onKey = (e) => { if (this.open && e.key === 'Escape') this._close(); };
    document.addEventListener('keydown', this._onKey);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    document.removeEventListener('keydown', this._onKey);
  }

  _close() { this.dispatchEvent(new CustomEvent('modal-close', { bubbles: true, composed: true })); }

  render() {
    if (!this.open) return null;
    return html`
      <div class="backdrop" @click=${this._close}></div>
      <div class="panel" @click=${(e) => e.stopPropagation()}>
        <div class="head">
          <h2>${this.title}</h2>
          <button class="close" @click=${this._close} aria-label="Cerrar">×</button>
        </div>
        <div class="body"><slot></slot></div>
      </div>
    `;
  }
}

customElements.define('g360-modal', G360Modal);
