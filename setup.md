# Grafana POC Setup Guide

This guide will help you set up the complete Grafana POC with Node.js APIs, PostgreSQL, and monitoring.

## Prerequisites

- Docker Desktop installed and running
- PostgreSQL installed locally (for manual setup)
- pgAdmin installed (optional, for database management)
- Node.js 16+ installed
- Git (for cloning the repository)

## Step 1: PostgreSQL Setup (Manual)

### 1.1 Install PostgreSQL
1. Download PostgreSQL from https://www.postgresql.org/download/
2. Install with default settings
3. Remember the postgres user password during installation
4. Start PostgreSQL service

### 1.2 Create Database
1. Open pgAdmin or use psql command line
2. Connect to PostgreSQL server
3. Create a new database named `grafana_poc`
4. Run the SQL script from `database/init.sql` to create tables and sample data

```sql
-- Connect to grafana_poc database and run:
\i database/init.sql
```

### 1.3 Verify Database Setup
```sql
-- Check if tables were created
\dt

-- Check sample data
SELECT COUNT(*) FROM users;
SELECT COUNT(*) FROM products;
SELECT COUNT(*) FROM orders;
```

## Step 2: Node.js API Setup

### 2.1 Install Dependencies
```bash
cd api
npm install
```

### 2.2 Environment Configuration
```bash
# Copy environment template
cp env.example .env

# Edit .env file with your database credentials
DB_HOST=localhost
DB_PORT=5432
DB_NAME=grafana_poc
DB_USER=postgres
DB_PASSWORD=your_postgres_password
```

### 2.3 Start the API Server
```bash
# Development mode with auto-reload
npm run dev

# Or production mode
npm start
```

The API will be available at `http://localhost:3001`

### 2.4 Test API Endpoints
```bash
# Health check
curl http://localhost:3001/health

# Get all users
curl http://localhost:3001/api/users

# Get metrics for Prometheus
curl http://localhost:3001/metrics
```

## Step 3: Monitoring Stack Setup

### 3.1 Start Docker Services
```bash
# Start Grafana, Prometheus, and exporters
docker-compose up -d

# Check if all services are running
docker-compose ps
```

### 3.2 Access Services
- **Grafana**: http://localhost:3000 (admin/admin)
- **Prometheus**: http://localhost:9090
- **Node Exporter**: http://localhost:9100/metrics
- **PostgreSQL Exporter**: http://localhost:9187/metrics

### 3.3 Configure Grafana Data Sources
1. Open Grafana at http://localhost:3000
2. Login with admin/admin
3. Go to Configuration > Data Sources
4. Verify Prometheus data source is configured
5. Add PostgreSQL data source if needed:
   - Type: PostgreSQL
   - Host: host.docker.internal:5432
   - Database: grafana_poc
   - User: postgres
   - Password: your_postgres_password

## Step 4: Import Dashboards

### 4.1 Import Pre-built Dashboards
1. In Grafana, go to + > Import
2. Upload the JSON files from `monitoring/grafana/dashboards/`:
   - `api-performance.json`
   - `business-metrics.json`

### 4.2 Create Custom Dashboards
1. Go to + > Dashboard
2. Add panels for different metrics
3. Use Prometheus queries to visualize data

## Step 5: Testing and Validation

### 5.1 Generate API Traffic
```bash
# Create some test data
curl -X POST http://localhost:3001/api/users \
  -H "Content-Type: application/json" \
  -d '{"name":"Test User","email":"test@example.com","phone":"1234567890"}'

# Get users
curl http://localhost:3001/api/users

# Create products
curl -X POST http://localhost:3001/api/products \
  -H "Content-Type: application/json" \
  -d '{"name":"Test Product","price":99.99,"category":"Electronics"}'
```

### 5.2 Monitor Metrics
1. Check Prometheus targets: http://localhost:9090/targets
2. Verify all targets are UP
3. Check Grafana dashboards for data
4. Look for API metrics in Grafana

### 5.3 Test Alerting
1. Create alert rules in Grafana
2. Set up notification channels
3. Test alert conditions

## Step 6: API Endpoints Reference

### Users API
- `GET /api/users` - List all users
- `GET /api/users/:id` - Get user by ID
- `POST /api/users` - Create new user
- `PUT /api/users/:id` - Update user
- `DELETE /api/users/:id` - Delete user

### Products API
- `GET /api/products` - List all products
- `GET /api/products/:id` - Get product by ID
- `POST /api/products` - Create new product
- `PUT /api/products/:id` - Update product
- `DELETE /api/products/:id` - Delete product

### Orders API
- `GET /api/orders` - List all orders
- `GET /api/orders/:id` - Get order by ID
- `POST /api/orders` - Create new order
- `PUT /api/orders/:id` - Update order status
- `DELETE /api/orders/:id` - Cancel order

### Inventory API
- `GET /api/inventory` - List inventory
- `GET /api/inventory/:id` - Get inventory item
- `POST /api/inventory` - Add inventory
- `PUT /api/inventory/:id` - Update inventory
- `DELETE /api/inventory/:id` - Delete inventory

### Analytics API
- `GET /api/analytics/sales` - Sales analytics
- `GET /api/analytics/users` - User analytics
- `GET /api/analytics/products` - Product analytics
- `GET /api/analytics/orders` - Order analytics
- `GET /api/analytics/inventory` - Inventory analytics
- `GET /api/analytics/dashboard` - Dashboard summary

### Authentication API
- `POST /api/auth/login` - User login
- `POST /api/auth/logout` - User logout
- `GET /api/auth/me` - Get current user
- `POST /api/auth/register` - User registration

## Troubleshooting

### Common Issues

1. **Database Connection Failed**
   - Check PostgreSQL is running
   - Verify database credentials in .env
   - Ensure database `grafana_poc` exists

2. **Prometheus Targets Down**
   - Check if Node.js API is running
   - Verify metrics endpoint: http://localhost:3001/metrics
   - Check Docker network connectivity

3. **Grafana No Data**
   - Verify Prometheus data source
   - Check time range in dashboards
   - Ensure metrics are being generated

4. **Docker Services Not Starting**
   - Check Docker Desktop is running
   - Verify ports are not in use
   - Check Docker logs: `docker-compose logs`

### Useful Commands

```bash
# Check API health
curl http://localhost:3001/health

# Check metrics
curl http://localhost:3001/metrics

# View Docker logs
docker-compose logs grafana
docker-compose logs prometheus

# Restart services
docker-compose restart

# Stop all services
docker-compose down

# Remove all data (careful!)
docker-compose down -v
```

## Next Steps

1. **Customize Dashboards**: Modify existing dashboards or create new ones
2. **Set Up Alerting**: Configure alerts for critical metrics
3. **Add More Metrics**: Implement additional business metrics
4. **Performance Testing**: Load test the APIs and monitor performance
5. **Production Setup**: Plan for production deployment

## Support

For issues or questions:
1. Check the troubleshooting section
2. Review Docker and application logs
3. Verify all prerequisites are met
4. Ensure all services are running and accessible
