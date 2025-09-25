const express = require('express');
const router = express.Router();
const { query } = require('../config/database');
const { optionalAuth } = require('../middleware/auth');
const { trackDatabaseQuery } = require('../config/metrics');

// GET /api/analytics/sales - Sales analytics
router.get('/sales', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period || '30'; // days
    const startDate = req.query.start_date;
    const endDate = req.query.end_date;
    
    let dateFilter = '';
    let queryParams = [];
    
    if (startDate && endDate) {
      dateFilter = 'WHERE DATE(created_at) BETWEEN $1 AND $2';
      queryParams = [startDate, endDate];
    } else {
      dateFilter = 'WHERE created_at >= CURRENT_DATE - INTERVAL \'$1 days\'';
      queryParams = [period];
    }
    
    // Sales summary
    const salesSummary = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          COUNT(*) as total_orders,
          COUNT(CASE WHEN status = 'delivered' THEN 1 END) as delivered_orders,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) as total_revenue,
          COALESCE(AVG(CASE WHEN status = 'delivered' THEN total_amount END), 0) as avg_order_value,
          COALESCE(MAX(CASE WHEN status = 'delivered' THEN total_amount END), 0) as max_order_value,
          COALESCE(MIN(CASE WHEN status = 'delivered' THEN total_amount END), 0) as min_order_value
        FROM orders 
        ${dateFilter}
      `, queryParams)
    );
    
    // Daily sales trend
    const dailySales = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          DATE(created_at) as date,
          COUNT(*) as orders_count,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) as revenue
        FROM orders 
        ${dateFilter}
        GROUP BY DATE(created_at)
        ORDER BY date DESC
      `, queryParams)
    );
    
    // Sales by status
    const salesByStatus = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          status,
          COUNT(*) as count,
          COALESCE(SUM(total_amount), 0) as total_amount
        FROM orders 
        ${dateFilter}
        GROUP BY status
        ORDER BY count DESC
      `, queryParams)
    );
    
    res.json({
      period: period,
      date_range: { start_date: startDate, end_date: endDate },
      summary: salesSummary.rows[0],
      daily_trend: dailySales.rows,
      by_status: salesByStatus.rows
    });
  } catch (error) {
    console.error('Error fetching sales analytics:', error);
    res.status(500).json({ error: 'Failed to fetch sales analytics' });
  }
});

// GET /api/analytics/users - User analytics
router.get('/users', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period || '30'; // days
    
    // User summary
    const userSummary = await trackDatabaseQuery('SELECT', 'users', () => 
      query(`
        SELECT 
          COUNT(*) as total_users,
          COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '${period} days' THEN 1 END) as new_users,
          COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END) as new_users_week
        FROM users
      `)
    );
    
    // User registration trend
    const userTrend = await trackDatabaseQuery('SELECT', 'users', () => 
      query(`
        SELECT 
          DATE(created_at) as date,
          COUNT(*) as registrations
        FROM users 
        WHERE created_at >= CURRENT_DATE - INTERVAL '${period} days'
        GROUP BY DATE(created_at)
        ORDER BY date DESC
      `)
    );
    
    // Top users by order count
    const topUsers = await trackDatabaseQuery('SELECT', 'users', () => 
      query(`
        SELECT 
          u.id, u.name, u.email,
          COUNT(o.id) as order_count,
          COALESCE(SUM(CASE WHEN o.status = 'delivered' THEN o.total_amount END), 0) as total_spent
        FROM users u
        LEFT JOIN orders o ON u.id = o.user_id
        GROUP BY u.id, u.name, u.email
        ORDER BY order_count DESC, total_spent DESC
        LIMIT 10
      `)
    );
    
    res.json({
      period: period,
      summary: userSummary.rows[0],
      registration_trend: userTrend.rows,
      top_users: topUsers.rows
    });
  } catch (error) {
    console.error('Error fetching user analytics:', error);
    res.status(500).json({ error: 'Failed to fetch user analytics' });
  }
});

// GET /api/analytics/products - Product analytics
router.get('/products', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period || '30'; // days
    
    // Product performance
    const productPerformance = await trackDatabaseQuery('SELECT', 'products', () => 
      query(`
        SELECT 
          p.id, p.name, p.sku, p.price, p.category,
          COALESCE(SUM(oi.quantity), 0) as total_sold,
          COALESCE(SUM(oi.quantity * oi.price), 0) as total_revenue,
          COALESCE(AVG(oi.quantity * oi.price), 0) as avg_order_value,
          i.quantity as current_stock,
          i.min_stock_level
        FROM products p
        LEFT JOIN order_items oi ON p.id = oi.product_id
        LEFT JOIN orders o ON oi.order_id = o.id AND o.created_at >= CURRENT_DATE - INTERVAL '${period} days'
        LEFT JOIN inventory i ON p.id = i.product_id
        GROUP BY p.id, p.name, p.sku, p.price, p.category, i.quantity, i.min_stock_level
        ORDER BY total_revenue DESC
      `)
    );
    
    // Category performance
    const categoryPerformance = await trackDatabaseQuery('SELECT', 'products', () => 
      query(`
        SELECT 
          p.category,
          COUNT(DISTINCT p.id) as product_count,
          COALESCE(SUM(oi.quantity), 0) as total_sold,
          COALESCE(SUM(oi.quantity * oi.price), 0) as total_revenue
        FROM products p
        LEFT JOIN order_items oi ON p.id = oi.product_id
        LEFT JOIN orders o ON oi.order_id = o.id AND o.created_at >= CURRENT_DATE - INTERVAL '${period} days'
        WHERE p.category IS NOT NULL
        GROUP BY p.category
        ORDER BY total_revenue DESC
      `)
    );
    
    // Low stock products
    const lowStockProducts = await trackDatabaseQuery('SELECT', 'products', () => 
      query(`
        SELECT 
          p.id, p.name, p.sku, p.category,
          i.quantity, i.min_stock_level,
          (i.min_stock_level - i.quantity) as shortage
        FROM products p
        JOIN inventory i ON p.id = i.product_id
        WHERE i.quantity <= i.min_stock_level
        ORDER BY (i.min_stock_level - i.quantity) DESC
      `)
    );
    
    res.json({
      period: period,
      product_performance: productPerformance.rows,
      category_performance: categoryPerformance.rows,
      low_stock_products: lowStockProducts.rows
    });
  } catch (error) {
    console.error('Error fetching product analytics:', error);
    res.status(500).json({ error: 'Failed to fetch product analytics' });
  }
});

// GET /api/analytics/orders - Order analytics
router.get('/orders', optionalAuth, async (req, res) => {
  try {
    const period = req.query.period || '30'; // days
    
    // Order summary
    const orderSummary = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          COUNT(*) as total_orders,
          COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '${period} days' THEN 1 END) as recent_orders,
          COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders,
          COUNT(CASE WHEN status = 'delivered' THEN 1 END) as delivered_orders,
          COALESCE(AVG(total_amount), 0) as avg_order_value,
          COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) as total_revenue
        FROM orders
      `)
    );
    
    // Order trend
    const orderTrend = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          DATE(created_at) as date,
          COUNT(*) as orders_count,
          COALESCE(SUM(total_amount), 0) as total_amount,
          COUNT(CASE WHEN status = 'delivered' THEN 1 END) as delivered_count
        FROM orders 
        WHERE created_at >= CURRENT_DATE - INTERVAL '${period} days'
        GROUP BY DATE(created_at)
        ORDER BY date DESC
      `)
    );
    
    // Order status distribution
    const statusDistribution = await trackDatabaseQuery('SELECT', 'orders', () => 
      query(`
        SELECT 
          status,
          COUNT(*) as count,
          ROUND(COUNT(*) * 100.0 / SUM(COUNT(*)) OVER(), 2) as percentage
        FROM orders
        GROUP BY status
        ORDER BY count DESC
      `)
    );
    
    res.json({
      period: period,
      summary: orderSummary.rows[0],
      trend: orderTrend.rows,
      status_distribution: statusDistribution.rows
    });
  } catch (error) {
    console.error('Error fetching order analytics:', error);
    res.status(500).json({ error: 'Failed to fetch order analytics' });
  }
});

// GET /api/analytics/inventory - Inventory analytics
router.get('/inventory', optionalAuth, async (req, res) => {
  try {
    // Inventory summary
    const inventorySummary = await trackDatabaseQuery('SELECT', 'inventory', () => 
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
    
    // Inventory by category
    const inventoryByCategory = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(`
        SELECT 
          p.category,
          COUNT(*) as product_count,
          SUM(i.quantity) as total_quantity,
          SUM(i.quantity * p.price) as category_value,
          COUNT(CASE WHEN i.quantity <= i.min_stock_level THEN 1 END) as low_stock_count
        FROM inventory i
        JOIN products p ON i.product_id = p.id
        WHERE p.category IS NOT NULL
        GROUP BY p.category
        ORDER BY category_value DESC
      `)
    );
    
    // Stock movement (simplified - would need a stock_movements table for real tracking)
    const stockMovement = await trackDatabaseQuery('SELECT', 'inventory', () => 
      query(`
        SELECT 
          p.name, p.sku,
          i.quantity as current_stock,
          i.min_stock_level,
          COALESCE(SUM(oi.quantity), 0) as total_sold_last_30_days
        FROM inventory i
        JOIN products p ON i.product_id = p.id
        LEFT JOIN order_items oi ON p.id = oi.product_id
        LEFT JOIN orders o ON oi.order_id = o.id AND o.created_at >= CURRENT_DATE - INTERVAL '30 days'
        GROUP BY p.id, p.name, p.sku, i.quantity, i.min_stock_level
        ORDER BY total_sold_last_30_days DESC
        LIMIT 20
      `)
    );
    
    res.json({
      summary: inventorySummary.rows[0],
      by_category: inventoryByCategory.rows,
      stock_movement: stockMovement.rows
    });
  } catch (error) {
    console.error('Error fetching inventory analytics:', error);
    res.status(500).json({ error: 'Failed to fetch inventory analytics' });
  }
});

// GET /api/analytics/dashboard - Dashboard summary
router.get('/dashboard', optionalAuth, async (req, res) => {
  try {
    // Get all key metrics for dashboard
    const [
      userStats,
      orderStats,
      productStats,
      inventoryStats,
      recentOrders,
      topProducts
    ] = await Promise.all([
      // User stats
      trackDatabaseQuery('SELECT', 'users', () => 
        query(`
          SELECT 
            COUNT(*) as total_users,
            COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '30 days' THEN 1 END) as new_users_30d,
            COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '7 days' THEN 1 END) as new_users_7d
          FROM users
        `)
      ),
      
      // Order stats
      trackDatabaseQuery('SELECT', 'orders', () => 
        query(`
          SELECT 
            COUNT(*) as total_orders,
            COUNT(CASE WHEN created_at >= CURRENT_DATE - INTERVAL '30 days' THEN 1 END) as orders_30d,
            COUNT(CASE WHEN status = 'pending' THEN 1 END) as pending_orders,
            COALESCE(SUM(CASE WHEN status = 'delivered' THEN total_amount END), 0) as total_revenue,
            COALESCE(AVG(CASE WHEN status = 'delivered' THEN total_amount END), 0) as avg_order_value
          FROM orders
        `)
      ),
      
      // Product stats
      trackDatabaseQuery('SELECT', 'products', () => 
        query('SELECT COUNT(*) as total_products FROM products')
      ),
      
      // Inventory stats
      trackDatabaseQuery('SELECT', 'inventory', () => 
        query(`
          SELECT 
            COUNT(CASE WHEN quantity <= min_stock_level THEN 1 END) as low_stock_count,
            COUNT(CASE WHEN quantity = 0 THEN 1 END) as out_of_stock_count
          FROM inventory
        `)
      ),
      
      // Recent orders
      trackDatabaseQuery('SELECT', 'orders', () => 
        query(`
          SELECT o.id, o.total_amount, o.status, o.created_at,
                 u.name as user_name
          FROM orders o
          JOIN users u ON o.user_id = u.id
          ORDER BY o.created_at DESC
          LIMIT 5
        `)
      ),
      
      // Top products
      trackDatabaseQuery('SELECT', 'products', () => 
        query(`
          SELECT p.name, p.sku,
                 COALESCE(SUM(oi.quantity), 0) as total_sold,
                 COALESCE(SUM(oi.quantity * oi.price), 0) as total_revenue
          FROM products p
          LEFT JOIN order_items oi ON p.id = oi.product_id
          LEFT JOIN orders o ON oi.order_id = o.id AND o.created_at >= CURRENT_DATE - INTERVAL '30 days'
          GROUP BY p.id, p.name, p.sku
          ORDER BY total_revenue DESC
          LIMIT 5
        `)
      )
    ]);
    
    res.json({
      users: userStats.rows[0],
      orders: orderStats.rows[0],
      products: productStats.rows[0],
      inventory: inventoryStats.rows[0],
      recent_orders: recentOrders.rows,
      top_products: topProducts.rows,
      last_updated: new Date().toISOString()
    });
  } catch (error) {
    console.error('Error fetching dashboard analytics:', error);
    res.status(500).json({ error: 'Failed to fetch dashboard analytics' });
  }
});

module.exports = router;
