/**
 * @file main.jsx
 * @description Punto de entrada de la app React + Vite para escritorio (Tauri v2).
 * Monta React sobre el contenedor provisto por Tauri.
 */

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
