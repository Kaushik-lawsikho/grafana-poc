const express = require('express');
const router = express.Router();
const { query, getClient } = require('../config/database');
const { optionalAuth } = require('../middleware/auth');
const { validateProduct, validateId } = require('../middleware/validation');
const { trackDatabaseQuery } = require('../config/metrics');

// GET /api/products - Get all products (with pagination and filtering)
router.get('/', optionalAuth, async (req, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = parseInt(req.query.limit) || 10;
    const offset = (page - 1) * limit;
    const search = req.query.search || '';
    const category = req.query.category || '';
    const minPrice = parseFloat(req.query.min_price) || 0;
    const maxPrice = parseFloat(req.query.max_price) || Infinity;
    
    let whereConditions = [];
    let queryParams = [];
    let paramCount = 0;
    
    if (search) {
      paramCount++;
      whereConditions.push(`(name ILIKE $${paramCount} OR description ILIKE $${paramCount})`);
      queryParams.push(`%${search}%`);
    }
    
    if (category) {
      paramCount++;
      whereConditions.push(`category = $${paramCount}`);
      queryParams.push(category);
    }
    
    if (minPrice > 0) {
      paramCount++;
      whereConditions.push(`price >= $${paramCount}`);
      queryParams.push(minPrice);
    }
    
    if (maxPrice < Infinity) {
      paramCount++;
      whereConditions.push(`price <= $${paramCount}`);
      queryParams.push(maxPrice);
    }
    
    const whereClause = whereConditions.length > 0 ? `WHERE ${whereConditions.join(' AND ')}` : '';
    
    // Get total count
    const countQuery = `SELECT COUNT(*) as total FROM products ${whereClause}`;
    const countResult = await trackDatabaseQuery('SELECT', 'products', () => 
      query(countQuery, queryParams)
    );
    const total = parseInt(countResult.rows[0].total);
    
    // Get products with pagination
    const productsQuery = `
      SELECT p.id, p.name, p.description, p.price, p.category, p.sku, p.created_at, p.updated_at,
             i.quantity as stock_quantity, i.min_stock_level
      FROM products p
      LEFT JOIN inventory i ON p.id = i.product_id
      ${whereClause}
      ORDER BY p.created_at DESC 
      LIMIT $${paramCount + 1} OFFSET $${paramCount + 2}
    `;
    
    const productsResult = await trackDatabaseQuery('SELECT', 'products', () => 
      query(productsQuery, [...queryParams, limit, offset])
    );
    
    res.json({
      products: productsResult.rows,
      pagination: {
        page,
        limit,
        total,
        pages: Math.ceil(total / limit)
      },
      filters: {
        search,
        category,
        min_price: minPrice,
        max_price: maxPrice
      }
    });
  } catch (error) {
    console.error('Error fetching products:', error);
    res.status(500).json({ error: 'Failed to fetch products' });
  }
});

// GET /api/products/:id - Get product by ID
router.get('/:id', validateId, optionalAuth, async (req, res) => {
  try {
    const productId = req.params.id;
    
    const productResult = await trackDatabaseQuery('SELECT', 'products', () => 
      query(`
        SELECT p.id, p.name, p.description, p.price, p.category, p.sku, p.created_at, p.updated_at,
               i.quantity as stock_quantity, i.min_stock_level
        FROM products p
        LEFT JOIN inventory i ON p.id = i.product_id
        WHERE p.id = $1
      `, [productId])
    );
    
    if (productResult.rows.length === 0) {
      return res.status(404).json({ error: 'Product not found' });
    }
    
    res.json({ product: productResult.rows[0] });
  } catch (error) {
    console.error('Error fetching product:', error);
    res.status(500).json({ error: 'Failed to fetch product' });
  }
});

// POST /api/products - Create new product
router.post('/', validateProduct, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const { name, description, price, category, sku } = req.body;
    
    // Check if SKU already exists (if provided)
    if (sku) {
      const existingProduct = await client.query('SELECT id FROM products WHERE sku = $1', [sku]);
      if (existingProduct.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'SKU already exists' });
      }
    }
    
    // Create product
    const productResult = await client.query(
      'INSERT INTO products (name, description, price, category, sku) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, description, price, category, sku, created_at',
      [name, description, price, category, sku]
    );
    
    const productId = productResult.rows[0].id;
    
    // Create inventory entry
    await client.query(
      'INSERT INTO inventory (product_id, quantity, min_stock_level) VALUES ($1, $2, $3)',
      [productId, 0, 10] // Default: 0 quantity, 10 min stock level
    );
    
    await client.query('COMMIT');
    
    res.status(201).json({
      message: 'Product created successfully',
      product: productResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error creating product:', error);
    res.status(500).json({ error: 'Failed to create product' });
  } finally {
    client.release();
  }
});

// PUT /api/products/:id - Update product
router.put('/:id', validateId, validateProduct, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const productId = req.params.id;
    const { name, description, price, category, sku } = req.body;
    
    // Check if product exists
    const existingProduct = await client.query('SELECT id FROM products WHERE id = $1', [productId]);
    if (existingProduct.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Product not found' });
    }
    
    // Check if SKU is taken by another product (if provided)
    if (sku) {
      const skuCheck = await client.query('SELECT id FROM products WHERE sku = $1 AND id != $2', [sku, productId]);
      if (skuCheck.rows.length > 0) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'SKU already exists' });
      }
    }
    
    // Update product
    const productResult = await client.query(
      'UPDATE products SET name = $1, description = $2, price = $3, category = $4, sku = $5, updated_at = CURRENT_TIMESTAMP WHERE id = $6 RETURNING id, name, description, price, category, sku, created_at, updated_at',
      [name, description, price, category, sku, productId]
    );
    
    await client.query('COMMIT');
    
    res.json({
      message: 'Product updated successfully',
      product: productResult.rows[0]
    });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error updating product:', error);
    res.status(500).json({ error: 'Failed to update product' });
  } finally {
    client.release();
  }
});

// DELETE /api/products/:id - Delete product
router.delete('/:id', validateId, optionalAuth, async (req, res) => {
  const client = await getClient();
  
  try {
    await client.query('BEGIN');
    
    const productId = req.params.id;
    
    // Check if product exists
    const existingProduct = await client.query('SELECT id FROM products WHERE id = $1', [productId]);
    if (existingProduct.rows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Product not found' });
    }
    
    // Check if product has orders
    const ordersCheck = await client.query('SELECT COUNT(*) as count FROM order_items WHERE product_id = $1', [productId]);
    if (parseInt(ordersCheck.rows[0].count) > 0) {
      await client.query('ROLLBACK');
      return res.status(409).json({ error: 'Cannot delete product with existing orders' });
    }
    
    // Delete inventory first (foreign key constraint)
    await client.query('DELETE FROM inventory WHERE product_id = $1', [productId]);
    
    // Delete product
    await client.query('DELETE FROM products WHERE id = $1', [productId]);
    
    await client.query('COMMIT');
    
    res.json({ message: 'Product deleted successfully' });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Error deleting product:', error);
    res.status(500).json({ error: 'Failed to delete product' });
  } finally {
    client.release();
  }
});

// GET /api/products/categories - Get all product categories
router.get('/categories/list', optionalAuth, async (req, res) => {
  try {
    const categoriesResult = await trackDatabaseQuery('SELECT', 'products', () => 
      query('SELECT DISTINCT category FROM products WHERE category IS NOT NULL ORDER BY category')
    );
    
    const categories = categoriesResult.rows.map(row => row.category);
    
    res.json({ categories });
  } catch (error) {
    console.error('Error fetching categories:', error);
    res.status(500).json({ error: 'Failed to fetch categories' });
  }
});

// GET /api/products/low-stock - Get products with low stock
router.get('/low-stock/list', optionalAuth, async (req, res) => {
  try {
    const lowStockResult = await trackDatabaseQuery('SELECT', 'products', () => 
      query(`
        SELECT p.id, p.name, p.sku, p.price, i.quantity, i.min_stock_level
        FROM products p
        JOIN inventory i ON p.id = i.product_id
        WHERE i.quantity <= i.min_stock_level
        ORDER BY (i.quantity - i.min_stock_level) ASC
      `)
    );
    
    res.json({
      low_stock_products: lowStockResult.rows,
      count: lowStockResult.rows.length
    });
  } catch (error) {
    console.error('Error fetching low stock products:', error);
    res.status(500).json({ error: 'Failed to fetch low stock products' });
  }
});

module.exports = router;
