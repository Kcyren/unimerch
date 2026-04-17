// src/middleware/verifyToken.js
// Middleware that validates the JWT Bearer token on every protected route.
// Attaches { userId, role } to req.user for downstream use.

const jwt = require('jsonwebtoken');

const verifyToken = (req, res, next) => {
  const authHeader = req.headers['authorization'];

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ message: 'Access denied. No token provided.' });
  }

  const token = authHeader.split(' ')[1];

  try {
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = { userId: decoded.sub, role: decoded.role };
    next();
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      return res.status(401).json({ message: 'Session expired. Please log in again.' });
    }
    return res.status(401).json({ message: 'Invalid token.' });
  }
};

// ── Higher-order middleware: restrict route to specific roles ─────────────────
// Usage: router.get('/admin', verifyToken, requireRole(['bao', 'cashier']), handler)
const requireRole = (allowedRoles) => (req, res, next) => {
  if (!req.user) {
    return res.status(401).json({ message: 'Not authenticated.' });
  }
  if (!allowedRoles.includes(req.user.role)) {
    return res.status(403).json({
      message: `Access denied. Required role(s): ${allowedRoles.join(', ')}.`,
    });
  }
  next();
};

module.exports = { verifyToken, requireRole };
