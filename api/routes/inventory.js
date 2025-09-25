const express = require('express');
const router = express.Router();
const { query, getClient } = require('../config/database');
const { optionalAuth } = require('../middleware/auth');
const { validateInventory, validateId } = require('../middleware/validation');
const { trackDatabaseQuery } = require('../config/metrics');

// GET /api/inventory - Get all inventory items
router.get('/', optionalAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const lowStock = req.query.low_stock === 'true';
    const category = req.query.category || '';
    
    let whereConditions = [];
    let queryParams = [];
    let paramCount = 0;
    
    if (lowStock) {
      whereConditions.push('i.quantity <= i.min_stock_level');
    }
    
    if (category) {
      paramCount++;
      whereConditions.push(`p.category = $${paramCount}`);
      queryParams.push(category);
    }
    
    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
    
    // Get total count
    const countQuery = `
      SELECT COUNT(*) as total 
      FROM inventory i 
      JOIN products p ON i.product_id = p.id 
      ${whereClause}
    `;
    const countResult = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(countQuery, queryParams)
    );
    const total = parseInt(countResult.rows[0].total);
    
    // Get inventory items with pagination
    const inventoryQuery = `
      SELECT i.id, i.product_id, i.quantity, i.min_stock_level, i.updated_at,
             p.name as product_name, p.sku, p.price, p.category
      FROM inventory i
      JOIN products p ON i.product_id = p.id
      ${whereClause}
      ORDER BY i.updated_at DESC 
      LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}
    `;
    
    const inventoryResult = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(inventoryQuery, [...queryParams, limit, offset])
    );
    
    res.json({
      inventory: inventoryResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      filters: {
        low_stock: lowStock,
        category
      }
    });
  } catch (error) {
    console.error('Error fetching inventory:', error);
    res.status(500).json({ error: 'Failed to fetch inventory' });
  }
});

// GET /api/inventory/:id - Get inventory item by ID
router.get('/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const inventoryId = req.params.id;
    
    const inventoryResult = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(`
        SELECT i.id, i.product_id, i.quantity, i.min_stock_level, i.updated_at,
               p.name as product_name, p.sku, p.price, p.category, p.description
        FROM inventory i
        JOIN products p ON i.product_id = p.id
        WHERE i.id = $1
      `, [inventoryId])
    );
    
    if (inventoryResult.rows.length === 0) {
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    
    res.json({ inventory: inventoryResult.rows[0] });
  } catch (error) {
    console.error('Error fetching inventory item:', error);
    res.status(500).json({ error: 'Failed to fetch inventory item' });
  }
});

// POST /api/inventory - Add inventory for a product
router.post('/', validateInventory, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const { product_id, quantity, min_stock_level } = req.body;
    
    // Check if product exists
    const productCheck = await client.query('SELECT id FROM products WHERE id = $1', [product_id]);
    if (productCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Product not found' });
    }
    
    // Check if inventory already exists for this product
    const existingInventory = await client.query('SELECT id FROM inventory WHERE product_id = $1', [product_id]);
    if (existingInventory.rows.length > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Inventory already exists for this product. Use PUT to update.' });
    }
    
    // Create inventory entry
    const inventoryResult = await client.query(
      'INSERT INTO inventory (product_id, quantity, min_stock_level) VALUES ($1, $2, $3) RETURNING id, product_id, quantity, min_stock_level, updated_at',
      [product_id, quantity, min_stock_level || 10]
    );
    
    await client.query('COMMIT');
    
    res.status(201).json({
      message: 'Inventory created successfully',
      inventory: inventoryResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating inventory:', error);
    res.status(500).json({ error: 'Failed to create inventory' });
  } finally {
    client.release();
  }
});

// PUT /api/inventory/:id - Update inventory
router.put('/:id', validateId, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const inventoryId = req.params.id;
    const { quantity, min_stock_level } = req.body;
    
    // Check if inventory item exists
    const existingInventory = await client.query('SELECT id, product_id FROM inventory WHERE id = $1', [inventoryId]);
    if (existingInventory.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    
    // Update inventory
    const updateFields = [];
    const updateValues = [];
    let paramCount = 0;
    
    if (quantity !== undefined) {
      paramCount++;
      updateFields.push(`quantity = $${paramCount}`);
      updateValues.push(quantity);
    }
    
    if (min_stock_level !== undefined) {
      paramCount++;
      updateFields.push(`min_stock_level = $${paramCount}`);
      updateValues.push(min_stock_level);
    }
    
    if (updateFields.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'No fields to update' });
    }
    
    updateFields.push(`updated_at = CURRENT_TIMESTAMP`);
    paramCount++;
    updateValues.push(inventoryId);
    
    const inventoryResult = await client.query(
      `UPDATE inventory SET ${updateFields.join(', ')} WHERE id = $${paramCount} RETURNING id, product_id, quantity, min_stock_level, updated_at`,
      updateValues
    );
    
    await client.query('COMMIT');
    
    res.json({
      message: 'Inventory updated successfully',
      inventory: inventoryResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error updating inventory:', error);
    res.status(500).json({ error: 'Failed to update inventory' });
  } finally {
    client.release();
  }
});

// DELETE /api/inventory/:id - Delete inventory item
router.delete('/:id', validateId, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const inventoryId = req.params.id;
    
    // Check if inventory item exists
    const existingInventory = await client.query('SELECT id FROM inventory WHERE id = $1', [inventoryId]);
    if (existingInventory.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Inventory item not found' });
    }
    
    // Check if there are any orders for this product
    const ordersCheck = await client.query(
      'SELECT COUNT(*) as count FROM order_items oi JOIN inventory i ON oi.product_id = i.product_id WHERE i.id = $1',
      [inventoryId]
    );
    
    if (parseInt(ordersCheck.rows[0].count) > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Cannot delete inventory for product with existing orders' });
    }
    
    // Delete inventory item
    await client.query('DELETE FROM inventory WHERE id = $1', [inventoryId]);
    
    await client.query('COMMIT');
    
    res.json({ message: 'Inventory item deleted successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error deleting inventory item:', error);
    res.status(500).json({ error: 'Failed to delete inventory item' });
  } finally {
    client.release();
  }
});

// GET /api/inventory/low-stock/list - Get low stock items
router.get('/low-stock/list', optionalAuth, async (req, res) => {
  try {
    const lowStockResult = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(`
        SELECT i.id, i.product_id, i.quantity, i.min_stock_level, i.updated_at,
               p.name as product_name, p.sku, p.price, p.category,
               (i.min_stock_level - i.quantity) as shortage
        FROM inventory i
        JOIN products p ON i.product_id = p.id
        WHERE i.quantity <= i.min_stock_level
        ORDER BY (i.min_stock_level - i.quantity) DESC, p.name
      `)
    );
    
    res.json({
      low_stock_items: lowStockResult.rows,
      count: lowStockResult.rows.length
    });
  } catch (error) {
    console.error('Error fetching low stock items:', error);
    res.status(500).json({ error: 'Failed to fetch low stock items' });
  }
});

// POST /api/inventory/adjust - Adjust inventory quantity
router.post('/adjust', optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const { product_id, adjustment, reason } = req.body;
    
    if (!product_id || adjustment === undefined) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'product_id and adjustment are required' });
    }
    
    // Check if inventory exists
    const inventoryCheck = await client.query('SELECT id, quantity FROM inventory WHERE product_id = $1', [product_id]);
    if (inventoryCheck.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Inventory not found for this product' });
    }
    
    const currentQuantity = inventoryCheck.rows[0].quantity;
    const newQuantity = currentQuantity + adjustment;
    
    if (newQuantity < 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'Insufficient inventory for this adjustment' });
    }
    
    // Update inventory
    const inventoryResult = await client.query(
      'UPDATE inventory SET quantity = $1, updated_at = CURRENT_TIMESTAMP WHERE product_id = $2 RETURNING id, product_id, quantity, min_stock_level, updated_at',
      [newQuantity, product_id]
    );
    
    await client.query('COMMIT');
    
    res.json({
      message: 'Inventory adjusted successfully',
      inventory: inventoryResult.rows[0],
      adjustment: {
        previous_quantity: currentQuantity,
        adjustment: adjustment,
        new_quantity: newQuantity,
        reason: reason || 'Manual adjustment'
      }
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error adjusting inventory:', error);
    res.status(500).json({ error: 'Failed to adjust inventory' });
  } finally {
    client.release();
  }
});

// GET /api/inventory/stats/summary - Get inventory statistics
router.get('/stats/summary', optionalAuth, async (req, res) => {
  try {
    const statsResult = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(`
        SELECT 
          COUNT(*) as total_products,
          SUM(quantity) as total_quantity,
          AVG(quantity) as avg_quantity,
          COUNT(CASE WHEN quantity <= min_stock_level THEN 1 END) as low_stock_count,
          COUNT(CASE WHEN quantity = 0 THEN 1 END) as out_of_stock_count,
          SUM(quantity * p.price) as total_inventory_value
        FROM inventory i
        JOIN products p ON i.product_id = p.id
      `)
    );
    
    res.json({ stats: statsResult.rows[0] });
  } catch (error) {
    console.error('Error fetching inventory stats:', error);
    res.status(500).json({ error: 'Failed to fetch inventory statistics' });
  }
});

module.exports = router;
