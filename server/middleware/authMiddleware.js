const jwt = require('jsonwebtoken');
const { jwtSecret } = require('../config/auth.config');

/**
 * JWT validation middleware.
 * Applied to the protected /api routes (see app.js).
 */
function authMiddleware(req, res, next) {
  const token = req.cookies?.token;

  if (!token) {
    return res.status(401).json({ error: 'Authentication required' });
  }

  try {
    const decoded = jwt.verify(token, jwtSecret());
    req.user = decoded;
    next();
  } catch (err) {
    return res.status(401).json({ error: 'Invalid or expired token' });
  }
}

module.exports = authMiddleware;
