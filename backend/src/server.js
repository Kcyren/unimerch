// src/server.js
// UniMerch backend entry point.
// Configures Express, global middleware, routes, and starts the server.

require('dotenv').config();

const express      = require('express');
const cors         = require('cors');
const cookieParser = require('cookie-parser');
const helmet       = require('helmet');

const authRoutes   = require('./routes/authRoutes');

const app  = express();
const PORT = process.env.PORT ?? 5000;

// ── Security headers ──────────────────────────────────────────────────────────
app.use(helmet());

// ── CORS — allow only the frontend origin ─────────────────────────────────────
app.use(cors({
  origin: process.env.CLIENT_URL ?? 'http://localhost:5173',
  credentials: true,   // required for HttpOnly cookie exchange
}));

// ── Body parsers ──────────────────────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

// ── Health check ──────────────────────────────────────────────────────────────
app.get('/api/health', (req, res) => res.json({ status: 'ok', service: 'UniMerch API' }));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/api/v1/auth', authRoutes);

// Future route groups (add as modules are built):
// app.use('/api/v1/products',  productRoutes);
// app.use('/api/v1/orders',    orderRoutes);
// app.use('/api/v1/bao',       baoRoutes);
// app.use('/api/v1/cashier',   cashierRoutes);
// app.use('/api/v1/registrar', registrarRoutes);

// ── 404 handler ───────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ message: `Route ${req.method} ${req.path} not found.` });
});

// ── Global error handler ──────────────────────────────────────────────────────
// Catches any unhandled errors thrown inside route handlers
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error('[Server Error]', err);
  const status  = err.statusCode ?? 500;
  const message = status === 500
    ? 'An unexpected server error occurred.'
    : err.message;
  res.status(status).json({ message });
});

// ── Start ─────────────────────────────────────────────────────────────────────
app.listen(PORT, () => {
  console.log(`✅ UniMerch API running on http://localhost:${PORT}`);
  console.log(`   Environment : ${process.env.NODE_ENV ?? 'development'}`);
  console.log(`   Client URL  : ${process.env.CLIENT_URL}`);
});

module.exports = app; // exported for Supertest integration tests
