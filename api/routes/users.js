const express = require('express');
const router = express.Router();
const { query, getClient } = require('../config/database');
const { authenticateToken, optionalAuth } = require('../middleware/auth');
const { validateUser, validateId } = require('../middleware/validation');
const { trackDatabaseQuery } = require('../config/metrics');

// GET /api/users - Get all users (with pagination)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const search = req.query.search || '';
    
    let whereClause = '';
    let queryParams = [];
    
    if (search) {
      whereClause = 'WHERE name ILIKE $1 OR email ILIKE $1';
      queryParams.push(`%${search}%`);
    }
    
    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM users ${whereClause}`;
    const countResult = await trackDatabaseQuery('SELECT', 'users', () => 
      query(countQuery, queryParams)
    );
    const total = parseInt(countResult.rows[0].total);
    
    // Get users with pagination
    const usersQuery = `
      SELECT id, name, email, phone, address, created_at, updated_at 
      FROM users 
      ${whereClause}
      ORDER BY created_at DESC 
      LIMIT $${queryParams.length + 1} OFFSET $${queryParams.length + 2}
    `;
    
    const usersResult = await trackDatabaseQuery('SELECT', 'users', () => 
      query(usersQuery, [...queryParams, limit, offset])
    );
    
    res.json({
      users: usersResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// GET /api/users/:id - Get user by ID
router.get('/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const userId = req.params.id;
    
    const userResult = await trackDatabaseQuery('SELECT', 'users', () => 
      query('SELECT id, name, email, phone, address, created_at, updated_at FROM users WHERE id = $1', [userId])
    );
    
    if (userResult.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    res.json({ user: userResult.rows[0] });
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// POST /api/users - Create new user
router.post('/', validateUser, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const { name, email, phone, address } = req.body;
    
    // Check if email already exists
    const existingUser = await client.query('SELECT id FROM users WHERE email = $1', [email]);
    if (existingUser.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Email already exists' });
    }
    
    // Create user
    const userResult = await client.query(
      'INSERT INTO users (name, email, phone, address) VALUES ($1, $2, $3, $4) RETURNING id, name, email, phone, address, created_at',
      [name, email, phone, address]
    );
    
    await client.query('COMMIT');
    
    res.status(201).json({
      message: 'User created successfully',
      user: userResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating user:', error);
    res.status(500).json({ error: 'Failed to create user' });
  } finally {
    client.release();
  }
});

// PUT /api/users/:id - Update user
router.put('/:id', validateId, validateUser, authenticateToken, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const userId = req.params.id;
    const { name, email, phone, address } = req.body;
    
    // Check if user exists
    const existingUser = await client.query('SELECT id FROM users WHERE id = $1', [userId]);
    if (existingUser.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Check if email is taken by another user
    const emailCheck = await client.query('SELECT id FROM users WHERE email = $1 AND id != $2', [email, userId]);
    if (emailCheck.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Email already exists' });
    }
    
    // Update user
    const userResult = await client.query(
      'UPDATE users SET name = $1, email = $2, phone = $3, address = $4, updated_at = CURRENT_TIMESTAMP WHERE id = $5 RETURNING id, name, email, phone, address, created_at, updated_at',
      [name, email, phone, address, userId]
    );
    
    await client.query('COMMIT');
    
    res.json({
      message: 'User updated successfully',
      user: userResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error updating user:', error);
    res.status(500).json({ error: 'Failed to update user' });
  } finally {
    client.release();
  }
});

// DELETE /api/users/:id - Delete user
router.delete('/:id', validateId, authenticateToken, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const userId = req.params.id;
    
    // Check if user exists
    const existingUser = await client.query('SELECT id FROM users WHERE id = $1', [userId]);
    if (existingUser.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Check if user has orders
    const ordersCheck = await client.query('SELECT COUNT(*) as count FROM orders WHERE user_id = $1', [userId]);
    if (parseInt(ordersCheck.rows[0].count) > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Cannot delete user with existing orders' });
    }
    
    // Delete user
    await client.query('DELETE FROM users WHERE id = $1', [userId]);
    
    await client.query('COMMIT');
    
    res.json({ message: 'User deleted successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error deleting user:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  } finally {
    client.release();
  }
});

// GET /api/users/:id/orders - Get user's orders
router.get('/:id/orders', validateId, optionalAuth, async (req, res) => {
  try {
    const userId = req.params.id;
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    
    // Check if user exists
    const userCheck = await query('SELECT id FROM users WHERE id = $1', [userId]);
    if (userCheck.rows.length === 0) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Get total count
    const countResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query('SELECT COUNT(*) as total FROM orders WHERE user_id = $1', [userId])
    );
    const total = parseInt(countResult.rows[0].total);
    
    // Get orders with pagination
    const ordersResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT o.id, o.total_amount, o.status, o.shipping_address, o.created_at, o.updated_at,
               u.name as user_name, u.email as user_email
        FROM orders o
        JOIN users u ON o.user_id = u.id
        WHERE o.user_id = $1
        ORDER BY o.created_at DESC
        LIMIT $2 OFFSET $3
      `, [userId, limit, offset])
    );
    
    res.json({
      orders: ordersResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      }
    });
  } catch (error) {
    console.error('Error fetching user orders:', error);
    res.status(500).json({ error: 'Failed to fetch user orders' });
  }
});

module.exports = router;
