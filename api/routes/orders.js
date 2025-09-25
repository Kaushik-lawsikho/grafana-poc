const express = require('express');
const router = express.Router();
const { query, getClient } = require('../config/database');
const { optionalAuth } = require('../middleware/auth');
const { validateOrder, validateOrderItem, validateId } = require('../middleware/validation');
const { trackDatabaseQuery } = require('../config/metrics');

// GET /api/orders - Get all orders (with pagination and filtering)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const status = req.query.status || '';
    const userId = req.query.user_id || '';
    const startDate = req.query.start_date || '';
    const endDate = req.query.end_date || '';
    
    let whereConditions = [];
    let queryParams = [];
    let paramCount = 0;
    
    if (status) {
      paramCount++;
      whereConditions.push(`o.status = $${paramCount}`);
      queryParams.push(status);
    }
    
    if (userId) {
      paramCount++;
      whereConditions.push(`o.user_id = $${paramCount}`);
      queryParams.push(userId);
    }
    
    if (startDate) {
      paramCount++;
      whereConditions.push(`DATE(o.created_at) >= $${paramCount}`);
      queryParams.push(startDate);
    }
    
    if (endDate) {
      paramCount++;
      whereConditions.push(`DATE(o.created_at) <= $${paramCount}`);
      queryParams.push(endDate);
    }
    
    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
    
    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM orders o ${whereClause}`;
    const countResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(countQuery, queryParams)
    );
    const total = parseInt(countResult.rows[0].total);
    
    // Get orders with pagination
    const ordersQuery = `
      SELECT o.id, o.user_id, o.total_amount, o.status, o.shipping_address, o.created_at, o.updated_at,
             u.name as user_name, u.email as user_email
      FROM orders o
      JOIN users u ON o.user_id = u.id
      ${whereClause}
      ORDER BY o.created_at DESC 
      LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}
    `;
    
    const ordersResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(ordersQuery, [...queryParams, limit, offset])
    );
    
    res.json({
      orders: ordersResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      filters: {
        status,
        user_id: userId,
        start_date: startDate,
        end_date: endDate
      }
    });
  } catch (error) {
    console.error('Error fetching orders:', error);
    res.status(500).json({ error: 'Failed to fetch orders' });
  }
});

// GET /api/orders/:id - Get order by ID with items
router.get('/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const orderId = req.params.id;
    
    // Get order details
    const orderResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT o.id, o.user_id, o.total_amount, o.status, o.shipping_address, o.created_at, o.updated_at,
               u.name as user_name, u.email as user_email
        FROM orders o
        JOIN users u ON o.user_id = u.id
        WHERE o.id = $1
      `, [orderId])
    );
    
    if (orderResult.rows.length === 0) {
      return res.status(404).json({ error: 'Order not found' });
    }
    
    // Get order items
    const itemsResult = await trackDatabaseQuery('SELECT', 'order_items', () => 
      query(`
        SELECT oi.id, oi.quantity, oi.price, oi.created_at,
               p.name as product_name, p.sku as product_sku
        FROM order_items oi
        JOIN products p ON oi.product_id = p.id
        WHERE oi.order_id = $1
        ORDER BY oi.created_at
      `, [orderId])
    );
    
    res.json({
      order: {
        ...orderResult.rows[0],
        items: itemsResult.rows
      }
    });
  } catch (error) {
    console.error('Error fetching order:', error);
    res.status(500).json({ error: 'Failed to fetch order' });
  }
});

// POST /api/orders - Create new order
router.post('/', validateOrder, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const { user_id, total_amount, status, shipping_address, items } = req.body;
    
    // Validate user exists
    const userCheck = await client.query('SELECT id FROM users WHERE id = $1', [user_id]);
    if (userCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'User not found' });
    }
    
    // Validate items if provided
    if (items && items.length > 0) {
      for (const item of items) {
        const productCheck = await client.query('SELECT id, price FROM products WHERE id = $1', [item.product_id]);
        if (productCheck.rows.length === 0) {
          await client.query('ROLLBACK');
          return res.status(404).json({ error: `Product with ID ${item.product_id} not found` });
        }
        
        // Check inventory
        const inventoryCheck = await client.query('SELECT quantity FROM inventory WHERE product_id = $1', [item.product_id]);
        if (inventoryCheck.rows.length === 0 || inventoryCheck.rows[0].quantity < item.quantity) {
          await client.query('ROLLBACK');
          return res.status(400).json({ error: `Insufficient inventory for product ID ${item.product_id}` });
        }
      }
    }
    
    // Create order
    const orderResult = await client.query(
      'INSERT INTO orders (user_id, total_amount, status, shipping_address) VALUES ($1, $2, $3, $4) RETURNING id, user_id, total_amount, status, shipping_address, created_at',
      [user_id, total_amount, status || 'pending', shipping_address]
    );
    
    const orderId = orderResult.rows[0].id;
    
    // Create order items if provided
    if (items && items.length > 0) {
      for (const item of items) {
        const productResult = await client.query('SELECT price FROM products WHERE id = $1', [item.product_id]);
        const price = productResult.rows[0].price;
        
        await client.query(
          'INSERT INTO order_items (order_id, product_id, quantity, price) VALUES ($1, $2, $3, $4)',
          [orderId, item.product_id, item.quantity, price]
        );
        
        // Update inventory
        await client.query(
          'UPDATE inventory SET quantity = quantity - $1, updated_at = CURRENT_TIMESTAMP WHERE product_id = $2',
          [item.quantity, item.product_id]
        );
      }
    }
    
    await client.query('COMMIT');
    
    res.status(201).json({
      message: 'Order created successfully',
      order: orderResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating order:', error);
    res.status(500).json({ error: 'Failed to create order' });
  } finally {
    client.release();
  }
});

// PUT /api/orders/:id - Update order status
router.put('/:id', validateId, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const orderId = req.params.id;
    const { status, shipping_address } = req.body;
    
    // Check if order exists
    const existingOrder = await client.query('SELECT id, status FROM orders WHERE id = $1', [orderId]);
    if (existingOrder.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }
    
    const currentStatus = existingOrder.rows[0].status;
    
    // Validate status transition
    const validTransitions = {
      'pending': ['confirmed', 'cancelled'],
      'confirmed': ['shipped', 'cancelled'],
      'shipped': ['delivered'],
      'delivered': [],
      'cancelled': []
    };
    
    if (status && !validTransitions[currentStatus].includes(status)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ 
        error: `Invalid status transition from ${currentStatus} to ${status}` 
      });
    }
    
    // Update order
    const updateFields = [];
    const updateValues = [];
    let paramCount = 0;
    
    if (status) {
      paramCount++;
      updateFields.push(`status = $${paramCount}`);
      updateValues.push(status);
    }
    
    if (shipping_address) {
      paramCount++;
      updateFields.push(`shipping_address = $${paramCount}`);
      updateValues.push(shipping_address);
    }
    
    if (updateFields.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No fields to update' });
    }
    
    updateFields.push(`updated_at = CURRENT_TIMESTAMP`);
    paramCount++;
    updateValues.push(orderId);
    
    const orderResult = await client.query(
      `UPDATE orders SET ${updateFields.join(', ')} WHERE id = $${paramCount} RETURNING id, user_id, total_amount, status, shipping_address, created_at, updated_at`,
      updateValues
    );
    
    await client.query('COMMIT');
    
    res.json({
      message: 'Order updated successfully',
      order: orderResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error updating order:', error);
    res.status(500).json({ error: 'Failed to update order' });
  } finally {
    client.release();
  }
});

// DELETE /api/orders/:id - Cancel order
router.delete('/:id', validateId, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const orderId = req.params.id;
    
    // Check if order exists
    const existingOrder = await client.query('SELECT id, status FROM orders WHERE id = $1', [orderId]);
    if (existingOrder.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Order not found' });
    }
    
    const currentStatus = existingOrder.rows[0].status;
    
    // Only allow cancellation of pending or confirmed orders
    if (!['pending', 'confirmed'].includes(currentStatus)) {
      await client.query('ROLLBACK');
      return res.status(400).json({ 
        error: `Cannot cancel order with status: ${currentStatus}` 
      });
    }
    
    // Get order items to restore inventory
    const itemsResult = await client.query(
      'SELECT product_id, quantity FROM order_items WHERE order_id = $1',
      [orderId]
    );
    
    // Restore inventory
    for (const item of itemsResult.rows) {
      await client.query(
        'UPDATE inventory SET quantity = quantity + $1, updated_at = CURRENT_TIMESTAMP WHERE product_id = $2',
        [item.quantity, item.product_id]
      );
    }
    
    // Update order status to cancelled
    await client.query(
      'UPDATE orders SET status = $1, updated_at = CURRENT_TIMESTAMP WHERE id = $2',
      ['cancelled', orderId]
    );
    
    await client.query('COMMIT');
    
    res.json({ message: 'Order cancelled successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error cancelling order:', error);
    res.status(500).json({ error: 'Failed to cancel order' });
  } finally {
    client.release();
  }
});

// GET /api/orders/stats/summary - Get order statistics
router.get('/stats/summary', optionalAuth, async (req, res) => {
  try {
    const statsResult = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          COUNT(*) as total_orders,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders,
          COUNT(CASE WHEN status = 'confirmed' THEN 1 END) as confirmed_orders,
          COUNT(CASE WHEN status = 'shipped' THEN 1 END) as shipped_orders,
          COUNT(CASE WHEN status = 'delivered' THEN 1 END) as delivered_orders,
          COUNT(CASE WHEN status = 'cancelled' THEN 1 END) as cancelled_orders,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) as total_revenue,
          COALESCE(AVG(CASE WHEN status = 'delivered' THEN total_amount END), 0) as avg_order_value
        FROM orders
      `)
    );
    
    res.json({ stats: statsResult.rows[0] });
  } catch (error) {
    console.error('Error fetching order stats:', error);
    res.status(500).json({ error: 'Failed to fetch order statistics' });
  }
});

module.exports = router;
