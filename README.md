# Grafana POC - Comprehensive Monitoring System

This project demonstrates Grafana's capabilities for monitoring Node.js APIs, PostgreSQL databases, and system metrics.

## Project Structure

```
grafana-poc/
├── README.md
├── setup.md                     # Detailed setup guide
├── start.bat                    # Windows startup script
├── start.sh                     # Linux/Mac startup script
├── docker-compose.yml           # Docker services configuration
├── api/                         # Node.js APIs
│   ├── package.json
│   ├── server.js
│   ├── env.example
│   ├── routes/
│   │   ├── users.js
│   │   ├── products.js
│   │   ├── orders.js
│   │   ├── inventory.js
│   │   ├── analytics.js
│   │   └── auth.js
│   ├── middleware/
│   │   ├── auth.js
│   │   └── validation.js
│   └── config/
│       ├── database.js
│       └── metrics.js
├── monitoring/                  # Grafana & Prometheus
│   ├── grafana/
│   │   ├── provisioning/
│   │   │   ├── datasources/
│   │   │   └── dashboards/
│   │   └── dashboards/
│   │       ├── api-performance.json
│   │       └── business-metrics.json
│   └── prometheus/
│       └── prometheus.yml
└── database/                    # PostgreSQL setup
    └── init.sql
```

## Features

- **5-6 Node.js APIs** with CRUD operations
- **PostgreSQL Database** with pgAdmin
- **Grafana Dashboards** for monitoring
- **Prometheus** for metrics collection
- **Real-time Monitoring** of APIs and database
- **Alerting System** for critical issues

## Quick Start

1. **Setup PostgreSQL** (Manual):
   - Install PostgreSQL and pgAdmin
   - Create database `grafana_poc`
   - Run `database/init.sql`

2. **Start Monitoring Stack**:
   ```bash
   docker-compose up -d
   ```

3. **Start APIs**:
   ```bash
   cd api
   npm install
   npm start
   ```

4. **Access Services**:
   - Grafana: http://localhost:3000 (admin/admin)
   - Prometheus: http://localhost:9090
   - APIs: http://localhost:3001

## APIs Available

1. **User Management** - `/api/users`
2. **Product Catalog** - `/api/products`
3. **Order Management** - `/api/orders`
4. **Inventory Management** - `/api/inventory`
5. **Analytics** - `/api/analytics`
6. **Authentication** - `/api/auth`

## Monitoring Dashboards

- System Performance
- API Performance
- Database Performance
- Business Metrics
- Error Tracking
- User Analytics
