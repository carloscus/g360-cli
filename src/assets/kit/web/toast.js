/**
 * @file toast.js
 * @description <g360-toast> — notificación efímera: message, kind
 * (info/success/warning/error), duration (default --g360-duration-toast =
 * 4000ms). Apilado con zToast. Auto-cierra tras duration.
 */

import { LitElement, html, css } from 'lit';

export class G360Toast extends LitElement {
  static properties = {
    message: { type: String },
    kind: { type: String },
    duration: { type: Number },
    visible: { type: Boolean, reflect: true },
  };

  static styles = css`
    :host { display: block; position: fixed; top: var(--g360-space-md); right: var(--g360-space-md); z-index: var(--g360-z-toast); }
    :host([hidden]), :host(:not([visible])) { display: none; }
    .toast {
      display: flex; align-items: center; gap: var(--g360-space-sm);
      padding: var(--g360-space-sm) var(--g360-space-md);
      border-radius: var(--g360-radius);
      box-shadow: var(--g360-shadow2);
      border: 1px solid var(--g360-border);
      animation: slideIn var(--g360-duration-base) var(--g360-ease-standard);
      min-width: 260px;
    }
    .kind { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
    .kind.info { background: var(--g360-info); }
    .kind.success { background: var(--g360-success); }
    .kind.warning { background: var(--g360-warning); }
    .kind.error { background: var(--g360-error); }
    .msg { flex: 1; font-size: var(--g360-font-size-sm); color: var(--g360-text); }
    .dismiss { background: none; border: none; color: var(--g360-text-muted); cursor: pointer; font-size: var(--g360-font-size-lg); line-height: 1; padding: 0; }
    .dismiss:hover { color: var(--g360-text); }
    @keyframes slideIn { from { transform: translatex(120%); opacity: 0; } to { transform: translatex(0); opacity: 1; } }
  `;

  constructor() {
    super();
    this.message = '';
    this.kind = 'info';
    this.duration = 4000;
    this.visible = true;
  }

  connectedCallback() {
    super.connectedCallback();
    this._timer = setTimeout(() => { this.visible = false; this.requestUpdate(); }, this.duration);
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    if (this._timer) clearTimeout(this._timer);
  }

  render() {
    return html`
      <div class="toast">
        <span class="kind ${this.kind}"></span>
        <span class="msg">${this.message}</span>
        <button class="dismiss" @click=${() => { this.visible = false; this.requestUpdate(); }} aria-label="Descartar">×</button>
      </div>
    `;
  }
}

customElements.define('g360-toast', G360Toast);
