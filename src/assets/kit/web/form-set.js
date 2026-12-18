/**
 * @file form-set.js
 * @description <g360-form-set> — formulario declarativo: fields[],
 * onSubmit, submitLabel. Error por campo + resumen. controlHeightMd.
 */

import { LitElement, html, css } from 'lit';

export class G360FormSet extends LitElement {
  static properties = {
    fields: { type: Array },
    submitLabel: { type: String },
    _values: { type: Object },
    _errors: { type: Object },
    _submitting: { type: Boolean },
  };

  static styles = css`
    :host { display: block; }
    .form { display: flex; flex-direction: column; gap: var(--g360-space-md); max-width: 560px; }
    .field { display: flex; flex-direction: column; gap: var(--g360-space-xs); }
    label { font-size: var(--g360-font-size-sm); font-weight: var(--g360-font-weight-medium); color: var(--g360-text); }
    input, textarea, select {
      padding: var(--g360-space-xs) var(--g360-space-sm);
      font-size: var(--g360-font-size-md);
      border: 1px solid var(--g360-border);
      border-radius: var(--g360-radius-sm);
      background: var(--g360-bg);
      color: var(--g360-text);
      height: var(--g360-control-height-md);
    }
    input:focus, textarea:focus, select:focus { outline: 2px solid var(--g360-focus); outline-offset: 1px; border-color: transparent; }
    input.error, textarea.error, select.error { border-color: var(--g360-error); }
    .error-msg { font-size: var(--g360-font-size-xs); color: var(--g360-error); }
    .summary { padding: var(--g360-space-sm); background: var(--g360-error-soft); color: var(--g360-text); border-radius: var(--g360-radius); font-size: var(--g360-font-size-sm); }
    .actions { display: flex; justify-content: flex-end; gap: var(--g360-space-sm); margin-top: var(--g360-space-sm); }
  `;

  constructor() {
    super();
    this.fields = [];
    this.submitLabel = 'Enviar';
    this._values = {};
    this._errors = {};
    this._submitting = false;
  }

  _onChange(id, e) { this._values = { ...this._values, [id]: e.target.value }; this._errors[id] = undefined; this.requestUpdate(); }

  _onSubmit(e) {
    e.preventDefault();
    this._errors = {};
    let ok = true;
    for (const f of this.fields) {
      if (f.required && !this._values[f.id]) { this._errors[f.id] = 'Campo obligatorio'; ok = false; }
    }
    if (!ok) { this.requestUpdate(); return; }
    this._submitting = true;
    this.requestUpdate();
    this.dispatchEvent(new CustomEvent('form-submit', { detail: { values: this._values }, bubbles: true, composed: true }));
  }

  render() {
    const hasErrors = Object.values(this._errors).some(Boolean);
    return html`
      <form @submit=${this._onSubmit} class="form">
        ${this.fields.map((f) => html`
          <div class="field">
            <label>${f.label}${f.required ? ' *' : ''}</label>
            ${f.type === 'textarea' ? html`<textarea class="${this._errors[f.id] ? 'error' : ''}" id="${f.id}" @input=${(e) => this._onChange(f.id, e)}></textarea>` :
              f.type === 'select' ? html`<select class="${this._errors[f.id] ? 'error' : ''}" id="${f.id}" @input=${(e) => this._onChange(f.id, e)}>${(f.options ?? []).map((o) => html`<option value="${o.value}">${o.label}</option>`)}</select>` :
              html`<input type="${f.type ?? 'text'}" class="${this._errors[f.id] ? 'error' : ''}" id="${f.id}" @input=${(e) => this._onChange(f.id, e)}>`}
            ${this._errors[f.id] ? html`<div class="error-msg">${this._errors[f.id]}</div>` : null}
          </div>
        `)}
        ${hasErrors ? html`<div class="summary">Corrige los errores marcados antes de continuar.</div>` : null}
        <div class="actions">
          <button class="g360-btn" type="submit" ?disabled=${this._submitting}>${this._submitting ? 'Enviando…' : this.submitLabel}</button>
          <slot name="actions"></slot>
        </div>
      </form>
    `;
  }
}

customElements.define('g360-form-set', G360FormSet);
