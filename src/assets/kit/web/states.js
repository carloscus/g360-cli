/**
 * @file states.js
 * @description <g360-states> — contenedor de estados de vista:
 * EmptyState(title, action?), LoadingOverlay(label?), ErrorState(message,
 * retry?). Solo uno visible a la vez. loading usa shadow1+blur; error siempre
 * con reintento.
 */

import { LitElement, html, css } from 'lit';

export class G360States extends LitElement {
  static properties = {
    state: { type: String },
    label: { type: String },
    title: { type: String },
    message: { type: String },
    actionLabel: { type: String },
    retryLabel: { type: String },
  };

  static styles = css`
    :host { display: block; width: 100%; height: 100%; display: flex; align-items: center; justify-content: center; }
    .panel { text-align: center; padding: var(--g360-space-lg); max-width: 420px; background: var(--g360-surface); border: 1px solid var(--g360-border); border-radius: var(--g360-radius-lg); box-shadow: var(--g360-shadow1); }
    .spinner { width: 32px; height: 32px; border: 3px solid var(--g360-border); border-top-color: var(--g360-accent); border-radius: 50%; animation: spin var(--g360-duration-base) linear infinite; margin: 0 auto var(--g360-space-sm); }
    @keyframes spin { to { transform: rotate(360deg); } }
    h3 { margin: 0 0 var(--g360-space-xs) 0; font-size: var(--g360-font-size-lg); font-weight: var(--g360-font-weight-semibold); color: var(--g360-text); }
    p { margin: 0 0 var(--g360-space-md) 0; font-size: var(--g360-font-size-sm); color: var(--g360-text-muted); line-height: var(--g360-line-height-normal); }
    .actions { display: flex; gap: var(--g360-space-sm); justify-content: center; }
  `;

  constructor() {
    super();
    this.state = 'data';
    this.label = 'Cargando…';
    this.title = '';
    this.message = '';
    this.actionLabel = 'Acción';
    this.retryLabel = 'Reintentar';
  }

  render() {
    return html`
      ${this.state === 'loading' ? html`
        <div class="panel">
          <div class="spinner"></div>
          <h3>${this.label || 'Cargando…'}</h3>
        </div>
      ` : null}
      ${this.state === 'empty' ? html`
        <div class="panel">
          <h3>${this.title || 'Sin resultados'}</h3>
          <p>${this.message || 'No se encontraron registros.'}</p>
          <div class="actions">
            ${this.actionLabel ? html`<button class="g360-btn" @click=${this._onAction}>${this.actionLabel}</button>` : null}
            <slot name="empty-action"></slot>
          </div>
        </div>
      ` : null}
      ${this.state === 'error' ? html`
        <div class="panel">
          <h3>${this.title || 'Error'}</h3>
          <p>${this.message}</p>
          <div class="actions">
            <button class="g360-btn" @click=${this._onRetry}>${this.retryLabel || 'Reintentar'}</button>
            <slot name="error-action"></slot>
          </div>
        </div>
      ` : null}
      ${this.state === 'data' ? html`<slot></slot>` : null}
    `;
  }

  _onRetry() { this.dispatchEvent(new CustomEvent('states-retry', { bubbles: true, composed: true })); }
  _onAction() { this.dispatchEvent(new CustomEvent('states-action', { bubbles: true, composed: true })); }
}

customElements.define('g360-states', G360States);
