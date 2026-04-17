// src/main.jsx
// React 18 entry point. Mounts the App component.

import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Import Inter font from Google Fonts (add to index.html <head> instead if preferred)
import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/inter/700.css';

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
