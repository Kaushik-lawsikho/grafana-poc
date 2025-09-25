const client = require('prom-client');

// Create a Registry to register the metrics
const register = new client.Registry();

// Add a default label which is added to all metrics
register.setDefaultLabels({
  app: 'grafana-poc-api'
});

// Enable the collection of default metrics
client.collectDefaultMetrics({ register });

// Custom metrics for API monitoring
const httpRequestDuration = new client.Histogram({
  name: 'http_request_duration_seconds',
  help: 'Duration of HTTP requests in seconds',
  labelNames: ['method', 'route', 'status_code'],
  buckets: [0.1, 0.3, 0.5, 0.7, 1, 3, 5, 7, 10]
});

const httpRequestTotal = new client.Counter({
  name: 'http_requests_total',
  help: 'Total number of HTTP requests',
  labelNames: ['method', 'route', 'status_code']
});

const httpRequestErrors = new client.Counter({
  name: 'http_request_errors_total',
  help: 'Total number of HTTP request errors',
  labelNames: ['method', 'route', 'error_type']
});

const activeConnections = new client.Gauge({
  name: 'active_connections',
  help: 'Number of active database connections'
});

const databaseQueryDuration = new client.Histogram({
  name: 'database_query_duration_seconds',
  help: 'Duration of database queries in seconds',
  labelNames: ['query_type', 'table'],
  buckets: [0.01, 0.05, 0.1, 0.2, 0.5, 1, 2, 5]
});

const databaseConnections = new client.Gauge({
  name: 'database_connections_total',
  help: 'Total number of database connections',
  labelNames: ['state']
});

const businessMetrics = {
  totalUsers: new client.Gauge({
    name: 'business_total_users',
    help: 'Total number of users in the system'
  }),
  
  totalOrders: new client.Gauge({
    name: 'business_total_orders',
    help: 'Total number of orders'
  }),
  
  totalRevenue: new client.Gauge({
    name: 'business_total_revenue',
    help: 'Total revenue in dollars'
  }),
  
  averageOrderValue: new client.Gauge({
    name: 'business_average_order_value',
    help: 'Average order value in dollars'
  }),
  
  lowStockProducts: new client.Gauge({
    name: 'business_low_stock_products',
    help: 'Number of products with low stock'
  })
};

// Register all metrics
register.registerMetric(httpRequestDuration);
register.registerMetric(httpRequestTotal);
register.registerMetric(httpRequestErrors);
register.registerMetric(activeConnections);
register.registerMetric(databaseQueryDuration);
register.registerMetric(databaseConnections);

// Register business metrics
Object.values(businessMetrics).forEach(metric => {
  register.registerMetric(metric);
});

// Middleware to track HTTP requests
const httpMetricsMiddleware = (req, res, next) => {
  const start = Date.now();
  
  res.on('finish', () => {
    const duration = (Date.now() - start) / 1000;
    const route = req.route ? req.route.path : req.path;
    
    // Record metrics
    httpRequestDuration
      .labels(req.method, route, res.statusCode)
      .observe(duration);
    
    httpRequestTotal
      .labels(req.method, route, res.statusCode)
      .inc();
    
    // Track errors
    if (res.statusCode >= 400) {
      const errorType = res.statusCode >= 500 ? 'server_error' : 'client_error';
      httpRequestErrors
        .labels(req.method, route, errorType)
        .inc();
    }
  });
  
  next();
};

// Function to update business metrics
const updateBusinessMetrics = async (db) => {
  try {
    // Get total users
    const usersResult = await db.query('SELECT COUNT(*) as count FROM users');
    businessMetrics.totalUsers.set(parseInt(usersResult.rows[0].count));
    
    // Get total orders
    const ordersResult = await db.query('SELECT COUNT(*) as count FROM orders');
    businessMetrics.totalOrders.set(parseInt(ordersResult.rows[0].count));
    
    // Get total revenue
    const revenueResult = await db.query('SELECT COALESCE(SUM(total_amount), 0) as total FROM orders WHERE status = \'delivered\'');
    businessMetrics.totalRevenue.set(parseFloat(revenueResult.rows[0].total));
    
    // Get average order value
    const avgOrderResult = await db.query('SELECT COALESCE(AVG(total_amount), 0) as avg FROM orders WHERE status = \'delivered\'');
    businessMetrics.averageOrderValue.set(parseFloat(avgOrderResult.rows[0].avg));
    
    // Get low stock products
    const lowStockResult = await db.query('SELECT COUNT(*) as count FROM inventory WHERE quantity <= min_stock_level');
    businessMetrics.lowStockProducts.set(parseInt(lowStockResult.rows[0].count));
    
  } catch (error) {
    console.error('Error updating business metrics:', error);
  }
};

// Function to track database query
const trackDatabaseQuery = async (queryType, table, queryFn) => {
  const start = Date.now();
  try {
    const result = await queryFn();
    const duration = (Date.now() - start) / 1000;
    databaseQueryDuration.labels(queryType, table).observe(duration);
    return result;
  } catch (error) {
    const duration = (Date.now() - start) / 1000;
    databaseQueryDuration.labels(queryType, table).observe(duration);
    throw error;
  }
};

module.exports = {
  register,
  httpMetricsMiddleware,
  updateBusinessMetrics,
  trackDatabaseQuery,
  businessMetrics,
  httpRequestDuration,
  httpRequestTotal,
  httpRequestErrors,
  activeConnections,
  databaseQueryDuration,
  databaseConnections
};
