/**
 * @file main.jsx
 * @description Punto de entrada de la app React + Vite.
 * Registra los web components Lit del kit G360 antes de montar React.
 */

import './ui/kit/app-shell.js';
import './ui/kit/page-header.js';
import './ui/kit/kpi-card.js';
import './ui/kit/data-table.js';
import './ui/kit/g360-kit.css.js';

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
