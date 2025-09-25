const express = require('express');
const router = express.Router();
const bcrypt = require('bcryptjs');
const { query, getClient } = require('../config/database');
const { generateToken, authenticateToken } = require('../middleware/auth');
const { validateLogin } = require('../middleware/validation');
const { trackDatabaseQuery } = require('../config/metrics');

// POST /api/auth/login - User login
router.post('/login', validateLogin, async (req, res) => {
  try {
    const { email, password } = req.body;
    
    // Find user by email
    const userResult = await trackDatabaseQuery('SELECT', 'users', () => 
      query('SELECT id, name, email, password FROM users WHERE email = $1', [email])
    );
    
    if (userResult.rows.length === 0) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    
    const user = userResult.rows[0];
    
    // For demo purposes, we'll use a simple password check
    // In production, you should hash passwords when creating users
    const isValidPassword = password === 'password123' || await bcrypt.compare(password, user.password || '');
    
    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid email or password' });
    }
    
    // Generate JWT token
    const token = generateToken(user.id);
    
    // Create session record
    const sessionToken = require('crypto').randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000); // 24 hours
    
    await trackDatabaseQuery('INSERT', 'user_sessions', () => 
      query(
        'INSERT INTO user_sessions (user_id, session_token, expires_at) VALUES ($1, $2, $3)',
        [user.id, sessionToken, expiresAt]
      )
    );
    
    res.json({
      message: 'Login successful',
      token: token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email
      },
      expires_at: expiresAt
    });
  } catch (error) {
    console.error('Error during login:', error);
    res.status(500).json({ error: 'Login failed' });
  }
});

// POST /api/auth/logout - User logout
router.post('/logout', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Remove all sessions for this user
    await trackDatabaseQuery('DELETE', 'user_sessions', () => 
      query('DELETE FROM user_sessions WHERE user_id = $1', [userId])
    );
    
    res.json({ message: 'Logout successful' });
  } catch (error) {
    console.error('Error during logout:', error);
    res.status(500).json({ error: 'Logout failed' });
  }
});

// GET /api/auth/me - Get current user info
router.get('/me', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const userResult = await trackDatabaseQuery('SELECT', 'users', () => 
      query('SELECT id, name, email, phone, address, created_at FROM users WHERE id = $1', [userId])
    );
    
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    res.json({ user: userResult.rows[0] });
  } catch (error) {
    console.error('Error fetching user info:', error);
    res.status(500).json({ error: 'Failed to fetch user info' });
  }
});

// POST /api/auth/register - User registration (for demo purposes)
router.post('/register', async (req, res) => {
  try {
    const { name, email, password, phone, address } = req.body;
    
    // Basic validation
    if (!name || !email || !password) {
      return res.status(400).json({ error: 'Name, email, and password are required' });
    }
    
    if (password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' });
    }
    
    const client = await getClient();
    
    try {
      await client.query('BEGIN');
      
      // Check if email already exists
      const existingUser = await client.query('SELECT id FROM users WHERE email = $1', [email]);
      if (existingUser.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Email already exists' });
      }
      
      // Hash password
      const hashedPassword = await bcrypt.hash(password, 10);
      
      // Create user
      const userResult = await client.query(
        'INSERT INTO users (name, email, phone, address) VALUES ($1, $2, $3, $4) RETURNING id, name, email, phone, address, created_at',
        [name, email, phone, address]
      );
      
      // Note: In a real application, you would store the hashed password
      // For this demo, we're not storing passwords in the users table
      
      await client.query('COMMIT');
      
      const user = userResult.rows[0];
      
      // Generate token
      const token = generateToken(user.id);
      
      res.status(201).json({
        message: 'User registered successfully',
        token: token,
        user: user
      });
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    console.error('Error during registration:', error);
    res.status(500).json({ error: 'Registration failed' });
  }
});

// GET /api/auth/sessions - Get user sessions (for demo purposes)
router.get('/sessions', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    const sessionsResult = await trackDatabaseQuery('SELECT', 'user_sessions', () => 
      query(`
        SELECT id, session_token, expires_at, created_at
        FROM user_sessions 
        WHERE user_id = $1 AND expires_at > CURRENT_TIMESTAMP
        ORDER BY created_at DESC
      `, [userId])
    );
    
    res.json({ sessions: sessionsResult.rows });
  } catch (error) {
    console.error('Error fetching sessions:', error);
    res.status(500).json({ error: 'Failed to fetch sessions' });
  }
});

// DELETE /api/auth/sessions/:sessionId - Revoke specific session
router.delete('/sessions/:sessionId', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    const sessionId = req.params.sessionId;
    
    const result = await trackDatabaseQuery('DELETE', 'user_sessions', () => 
      query('DELETE FROM user_sessions WHERE id = $1 AND user_id = $2', [sessionId, userId])
    );
    
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Session not found' });
    }
    
    res.json({ message: 'Session revoked successfully' });
  } catch (error) {
    console.error('Error revoking session:', error);
    res.status(500).json({ error: 'Failed to revoke session' });
  }
});

// POST /api/auth/refresh - Refresh token
router.post('/refresh', authenticateToken, async (req, res) => {
  try {
    const userId = req.user.id;
    
    // Generate new token
    const newToken = generateToken(userId);
    
    res.json({
      message: 'Token refreshed successfully',
      token: newToken
    });
  } catch (error) {
    console.error('Error refreshing token:', error);
    res.status(500).json({ error: 'Failed to refresh token' });
  }
});

// GET /api/auth/validate - Validate token (for testing)
router.get('/validate', authenticateToken, async (req, res) => {
  res.json({
    message: 'Token is valid',
    user: req.user
  });
});

module.exports = router;
