// CTE Lab Testing Application
// Supports: Oracle, MongoDB, MSSQL, MariaDB, YugabyteDB
// Features: CRUD operations, file upload, database switching

const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

// Database drivers
const oracledb = require('oracledb');
const { MongoClient } = require('mongodb');
const sql = require('mssql');
const mysql = require('mysql2/promise');
const { Client } = require('pg'); // For YugabyteDB (PostgreSQL compatible)

const app = express();
const PORT = 3000;

// Configuration
const config = {
    uploadDir: '/opt/cte-lab/uploadsunencrypt2', // This directory will be encrypted by CTE
    currentDB: process.env.DB_TYPE || 'mysql', // mysql, oracle, mongodb, mssql, yugabyte
    databases: {
        mysql: {
            host: '192.168.50.84',
            user: 'ctelab',
            password: 'password123',
            database: 'cte_lab_db',
            port: 3306
        },
        oracle: {
            user: 'pdbadmin',
            password: 'Primasys2012',
            connectString: '192.168.50.50:1521/ctelabpdb2'
        },
        mongodb: {
            url: 'mongodb://localhost:27017',
            database: 'cte_lab_db'
        },
        mssql: {
            server: '192.168.50.50',
            user: 'sa',
            password: 'Primasys2012',
            database: 'cte_lab',
            options: {
                encrypt: true,
                trustServerCertificate: true
            }
        },
        yugabyte: {
            host: '192.168.50.84',
            port: 5433,
            database: 'cte_lab_db',
            user: 'yugabyte',
            password: 'password123'
        }
    }
};

// Middleware
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(express.static('public'));

// Create upload directory if it doesn't exist
if (!fs.existsSync(config.uploadDir)) {
    fs.mkdirSync(config.uploadDir, { recursive: true });
}

// Multer configuration for file uploads
const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, config.uploadDir);
    },
    filename: (req, file, cb) => {
        const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
        cb(null, file.fieldname + '-' + uniqueSuffix + path.extname(file.originalname));
    }
});

const upload = multer({ 
    storage: storage,
    limits: { fileSize: 10 * 1024 * 1024 } // 10MB limit
});

// Database connection handlers
class DatabaseManager {
    constructor() {
        this.connections = {};
    }

    async connect(dbType) {
        try {
            switch (dbType) {
                case 'mysql':
                    this.connections.mysql = await mysql.createConnection(config.databases.mysql);
                    await this.initMySQLTables();
                    break;
                
                case 'oracle':
                    this.connections.oracle = await oracledb.getConnection(config.databases.oracle);
                    await this.initOracleTables();
                    break;
                
                case 'mongodb':
                    this.connections.mongodb = new MongoClient(config.databases.mongodb.url);
                    await this.connections.mongodb.connect();
                    await this.initMongoCollections();
                    break;
                
                case 'mssql':
                    this.connections.mssql = await sql.connect(config.databases.mssql);
                    await this.initMSSQLTables();
                    break;
                
                case 'yugabyte':
                    this.connections.yugabyte = new Client(config.databases.yugabyte);
                    await this.connections.yugabyte.connect();
                    await this.initYugabyteTables();
                    break;
            }
            console.log(`Connected to ${dbType} database`);
        } catch (error) {
            console.error(`Error connecting to ${dbType}:`, error);
            throw error;
        }
    }

    // MySQL/MariaDB table initialization
    async initMySQLTables() {
        const queries = [
            `CREATE TABLE IF NOT EXISTS customers (
                id INT AUTO_INCREMENT PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                phone VARCHAR(50),
                address TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )`,
            `CREATE TABLE IF NOT EXISTS transactions (
                id INT AUTO_INCREMENT PRIMARY KEY,
                customer_id INT,
                amount DECIMAL(15,2) NOT NULL,
                transaction_type ENUM('deposit', 'withdrawal', 'transfer') NOT NULL,
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`,
            `CREATE TABLE IF NOT EXISTS documents (
                id INT AUTO_INCREMENT PRIMARY KEY,
                customer_id INT,
                filename VARCHAR(255) NOT NULL,
                original_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(500) NOT NULL,
                file_size INT,
                mime_type VARCHAR(100),
                uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`
        ];
        
        for (const query of queries) {
            await this.connections.mysql.execute(query);
        }
    }

    // Oracle table initialization
    async initOracleTables() {
        const queries = [
            `CREATE TABLE customers (
                id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                name VARCHAR2(255) NOT NULL,
                email VARCHAR2(255) UNIQUE NOT NULL,
                phone VARCHAR2(50),
                address CLOB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )`,
            `CREATE TABLE transactions (
                id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                customer_id NUMBER,
                amount NUMBER(15,2) NOT NULL,
                transaction_type VARCHAR2(20) CHECK (transaction_type IN ('deposit', 'withdrawal', 'transfer')),
                description CLOB,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT fk_trans_customer FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`,
            `CREATE TABLE documents (
                id NUMBER GENERATED BY DEFAULT AS IDENTITY PRIMARY KEY,
                customer_id NUMBER,
                filename VARCHAR2(255) NOT NULL,
                original_name VARCHAR2(255) NOT NULL,
                file_path VARCHAR2(500) NOT NULL,
                file_size NUMBER,
                mime_type VARCHAR2(100),
                uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                CONSTRAINT fk_doc_customer FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`
        ];
        
        for (const query of queries) {
            try {
                await this.connections.oracle.execute(query);
            } catch (error) {
                if (!error.message.includes('ORA-00955')) { // Table already exists
                    console.error('Oracle table creation error:', error);
                }
            }
        }
        await this.connections.oracle.commit();
    }

    // MongoDB collection initialization
    async initMongoCollections() {
        const db = this.connections.mongodb.db(config.databases.mongodb.database);
        
        // Create collections with validation
        try {
            await db.createCollection('customers', {
                validator: {
                    $jsonSchema: {
                        bsonType: 'object',
                        required: ['name', 'email'],
                        properties: {
                            name: { bsonType: 'string' },
                            email: { bsonType: 'string' },
                            phone: { bsonType: 'string' },
                            address: { bsonType: 'string' },
                            created_at: { bsonType: 'date' }
                        }
                    }
                }
            });
            
            await db.createCollection('transactions');
            await db.createCollection('documents');
            
            // Create indexes
            await db.collection('customers').createIndex({ email: 1 }, { unique: true });
        } catch (error) {
            // Collections might already exist
            console.log('MongoDB collections initialized');
        }
    }

    // SQL Server table initialization
    async initMSSQLTables() {
        const queries = [
            `IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='customers' AND xtype='U')
             CREATE TABLE customers (
                id INT IDENTITY(1,1) PRIMARY KEY,
                name NVARCHAR(255) NOT NULL,
                email NVARCHAR(255) UNIQUE NOT NULL,
                phone NVARCHAR(50),
                address NTEXT,
                created_at DATETIME2 DEFAULT GETDATE()
            )`,
            `IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='transactions' AND xtype='U')
             CREATE TABLE transactions (
                id INT IDENTITY(1,1) PRIMARY KEY,
                customer_id INT,
                amount DECIMAL(15,2) NOT NULL,
                transaction_type NVARCHAR(20) CHECK (transaction_type IN ('deposit', 'withdrawal', 'transfer')),
                description NTEXT,
                created_at DATETIME2 DEFAULT GETDATE(),
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`,
            `IF NOT EXISTS (SELECT * FROM sysobjects WHERE name='documents' AND xtype='U')
             CREATE TABLE documents (
                id INT IDENTITY(1,1) PRIMARY KEY,
                customer_id INT,
                filename NVARCHAR(255) NOT NULL,
                original_name NVARCHAR(255) NOT NULL,
                file_path NVARCHAR(500) NOT NULL,
                file_size INT,
                mime_type NVARCHAR(100),
                uploaded_at DATETIME2 DEFAULT GETDATE(),
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`
        ];
        
        for (const query of queries) {
            await this.connections.mssql.request().query(query);
        }
    }

    // YugabyteDB table initialization
    async initYugabyteTables() {
        const queries = [
            `CREATE TABLE IF NOT EXISTS customers (
                id SERIAL PRIMARY KEY,
                name VARCHAR(255) NOT NULL,
                email VARCHAR(255) UNIQUE NOT NULL,
                phone VARCHAR(50),
                address TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )`,
            `CREATE TABLE IF NOT EXISTS transactions (
                id SERIAL PRIMARY KEY,
                customer_id INTEGER,
                amount DECIMAL(15,2) NOT NULL,
                transaction_type VARCHAR(20) CHECK (transaction_type IN ('deposit', 'withdrawal', 'transfer')),
                description TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`,
            `CREATE TABLE IF NOT EXISTS documents (
                id SERIAL PRIMARY KEY,
                customer_id INTEGER,
                filename VARCHAR(255) NOT NULL,
                original_name VARCHAR(255) NOT NULL,
                file_path VARCHAR(500) NOT NULL,
                file_size INTEGER,
                mime_type VARCHAR(100),
                uploaded_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (customer_id) REFERENCES customers(id)
            )`
        ];
        
        for (const query of queries) {
            await this.connections.yugabyte.query(query);
        }
    }

    // Generic CRUD operations
    async createCustomer(customerData) {
        const { name, email, phone, address } = customerData;
        
        switch (config.currentDB) {
            case 'mysql':
                const [result] = await this.connections.mysql.execute(
                    'INSERT INTO customers (name, email, phone, address) VALUES (?, ?, ?, ?)',
                    [name, email, phone, address]
                );
                return result.insertId;
            
            case 'oracle':
                const oracleResult = await this.connections.oracle.execute(
                    'INSERT INTO customers (name, email, phone, address) VALUES (:name, :email, :phone, :address) RETURNING id INTO :id',
                    { name, email, phone, address, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
                );
                await this.connections.oracle.commit();
                return oracleResult.outBinds.id[0];
            
            case 'mongodb':
                const db = this.connections.mongodb.db(config.databases.mongodb.database);
                const mongoResult = await db.collection('customers').insertOne({
                    name, email, phone, address, created_at: new Date()
                });
                return mongoResult.insertedId;
            
            case 'mssql':
                const mssqlResult = await this.connections.mssql.request()
                    .input('name', sql.NVarChar, name)
                    .input('email', sql.NVarChar, email)
                    .input('phone', sql.NVarChar, phone)
                    .input('address', sql.NText, address)
                    .query('INSERT INTO customers (name, email, phone, address) OUTPUT INSERTED.id VALUES (@name, @email, @phone, @address)');
                return mssqlResult.recordset[0].id;
            
            case 'yugabyte':
                const yugabyteResult = await this.connections.yugabyte.query(
                    'INSERT INTO customers (name, email, phone, address) VALUES ($1, $2, $3, $4) RETURNING id',
                    [name, email, phone, address]
                );
                return yugabyteResult.rows[0].id;
        }
    }

    async getCustomers() {
        switch (config.currentDB) {
            case 'mysql':
                const [rows] = await this.connections.mysql.execute('SELECT * FROM customers ORDER BY created_at DESC');
                return rows;
            
            case 'oracle':
                const oracleResult = await this.connections.oracle.execute(
                    'SELECT id, name, email, phone, DBMS_LOB.SUBSTR(address, 4000, 1) as address, created_at FROM customers ORDER BY created_at DESC',
                    [],
                    { outFormat: oracledb.OUT_FORMAT_OBJECT }
                );
                // Convert Oracle uppercase column names to lowercase
                return oracleResult.rows.map(row => ({
                    id: row.ID,
                    name: row.NAME,
                    email: row.EMAIL,
                    phone: row.PHONE,
                    address: row.ADDRESS,
                    created_at: row.CREATED_AT
                }));
            
            case 'mongodb':
                const db = this.connections.mongodb.db(config.databases.mongodb.database);
                return await db.collection('customers').find({}).sort({ created_at: -1 }).toArray();
            
            case 'mssql':
                const mssqlResult = await this.connections.mssql.request().query('SELECT * FROM customers ORDER BY created_at DESC');
                return mssqlResult.recordset;
            
            case 'yugabyte':
                const yugabyteResult = await this.connections.yugabyte.query('SELECT * FROM customers ORDER BY created_at DESC');
                return yugabyteResult.rows;
        }
    }

    async createTransaction(transactionData) {
        const { customer_id, amount, transaction_type, description } = transactionData;
        
        switch (config.currentDB) {
            case 'mysql':
                const [result] = await this.connections.mysql.execute(
                    'INSERT INTO transactions (customer_id, amount, transaction_type, description) VALUES (?, ?, ?, ?)',
                    [customer_id, amount, transaction_type, description]
                );
                return result.insertId;
            
            case 'oracle':
                const oracleResult = await this.connections.oracle.execute(
                    'INSERT INTO transactions (customer_id, amount, transaction_type, description) VALUES (:customer_id, :amount, :transaction_type, :description) RETURNING id INTO :id',
                    { customer_id, amount, transaction_type, description, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
                );
                await this.connections.oracle.commit();
                return oracleResult.outBinds.id[0];
            
            case 'mongodb':
                const db = this.connections.mongodb.db(config.databases.mongodb.database);
                const mongoResult = await db.collection('transactions').insertOne({
                    customer_id, amount: parseFloat(amount), transaction_type, description, created_at: new Date()
                });
                return mongoResult.insertedId;
            
            case 'mssql':
                const mssqlResult = await this.connections.mssql.request()
                    .input('customer_id', sql.Int, customer_id)
                    .input('amount', sql.Decimal(15,2), amount)
                    .input('transaction_type', sql.NVarChar, transaction_type)
                    .input('description', sql.NText, description)
                    .query('INSERT INTO transactions (customer_id, amount, transaction_type, description) OUTPUT INSERTED.id VALUES (@customer_id, @amount, @transaction_type, @description)');
                return mssqlResult.recordset[0].id;
            
            case 'yugabyte':
                const yugabyteResult = await this.connections.yugabyte.query(
                    'INSERT INTO transactions (customer_id, amount, transaction_type, description) VALUES ($1, $2, $3, $4) RETURNING id',
                    [customer_id, amount, transaction_type, description]
                );
                return yugabyteResult.rows[0].id;
        }
    }

    async saveDocumentRecord(docData) {
        const { customer_id, filename, original_name, file_path, file_size, mime_type } = docData;
        
        switch (config.currentDB) {
            case 'mysql':
                const [result] = await this.connections.mysql.execute(
                    'INSERT INTO documents (customer_id, filename, original_name, file_path, file_size, mime_type) VALUES (?, ?, ?, ?, ?, ?)',
                    [customer_id, filename, original_name, file_path, file_size, mime_type]
                );
                return result.insertId;
            
            case 'oracle':
                const oracleResult = await this.connections.oracle.execute(
                    'INSERT INTO documents (customer_id, filename, original_name, file_path, file_size, mime_type) VALUES (:customer_id, :filename, :original_name, :file_path, :file_size, :mime_type) RETURNING id INTO :id',
                    { customer_id, filename, original_name, file_path, file_size, mime_type, id: { dir: oracledb.BIND_OUT, type: oracledb.NUMBER } }
                );
                await this.connections.oracle.commit();
                return oracleResult.outBinds.id[0];
            
            case 'mongodb':
                const db = this.connections.mongodb.db(config.databases.mongodb.database);
                const mongoResult = await db.collection('documents').insertOne({
                    customer_id, filename, original_name, file_path, file_size, mime_type, uploaded_at: new Date()
                });
                return mongoResult.insertedId;
            
            case 'mssql':
                const mssqlResult = await this.connections.mssql.request()
                    .input('customer_id', sql.Int, customer_id)
                    .input('filename', sql.NVarChar, filename)
                    .input('original_name', sql.NVarChar, original_name)
                    .input('file_path', sql.NVarChar, file_path)
                    .input('file_size', sql.Int, file_size)
                    .input('mime_type', sql.NVarChar, mime_type)
                    .query('INSERT INTO documents (customer_id, filename, original_name, file_path, file_size, mime_type) OUTPUT INSERTED.id VALUES (@customer_id, @filename, @original_name, @file_path, @file_size, @mime_type)');
                return mssqlResult.recordset[0].id;
            
            case 'yugabyte':
                const yugabyteResult = await this.connections.yugabyte.query(
                    'INSERT INTO documents (customer_id, filename, original_name, file_path, file_size, mime_type) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id',
                    [customer_id, filename, original_name, file_path, file_size, mime_type]
                );
                return yugabyteResult.rows[0].id;
        }
    }

    async getDocuments(customerId = null) {
        const whereClause = customerId ? (config.currentDB === 'mongodb' ? { customer_id: customerId } : `WHERE customer_id = ${customerId}`) : '';
        
        switch (config.currentDB) {
            case 'mysql':
                const query = customerId ? 'SELECT * FROM documents WHERE customer_id = ? ORDER BY uploaded_at DESC' : 'SELECT * FROM documents ORDER BY uploaded_at DESC';
                const params = customerId ? [customerId] : [];
                const [rows] = await this.connections.mysql.execute(query, params);
                return rows;
            
            case 'oracle':
                const oracleQuery = customerId ?
                    'SELECT id, customer_id, filename, original_name, file_path, file_size, mime_type, uploaded_at FROM documents WHERE customer_id = :customer_id ORDER BY uploaded_at DESC' :
                    'SELECT id, customer_id, filename, original_name, file_path, file_size, mime_type, uploaded_at FROM documents ORDER BY uploaded_at DESC';
                const oracleParams = customerId ? { customer_id: customerId } : {};
                const oracleResult = await this.connections.oracle.execute(oracleQuery, oracleParams, { outFormat: oracledb.OUT_FORMAT_OBJECT });
                // Convert Oracle uppercase column names to lowercase
                return oracleResult.rows.map(row => ({
                    id: row.ID,
                    customer_id: row.CUSTOMER_ID,
                    filename: row.FILENAME,
                    original_name: row.ORIGINAL_NAME,
                    file_path: row.FILE_PATH,
                    file_size: row.FILE_SIZE,
                    mime_type: row.MIME_TYPE,
                    uploaded_at: row.UPLOADED_AT
                }));
            
            case 'mongodb':
                const db = this.connections.mongodb.db(config.databases.mongodb.database);
                const filter = customerId ? { customer_id: customerId } : {};
                return await db.collection('documents').find(filter).sort({ uploaded_at: -1 }).toArray();
            
            case 'mssql':
                const mssqlQuery = customerId ? 'SELECT * FROM documents WHERE customer_id = @customer_id ORDER BY uploaded_at DESC' : 'SELECT * FROM documents ORDER BY uploaded_at DESC';
                const request = this.connections.mssql.request();
                if (customerId) request.input('customer_id', sql.Int, customerId);
                const mssqlResult = await request.query(mssqlQuery);
                return mssqlResult.recordset;
            
            case 'yugabyte':
                const yugabyteQuery = customerId ? 'SELECT * FROM documents WHERE customer_id = $1 ORDER BY uploaded_at DESC' : 'SELECT * FROM documents ORDER BY uploaded_at DESC';
                const yugabyteParams = customerId ? [customerId] : [];
                const yugabyteResult = await this.connections.yugabyte.query(yugabyteQuery, yugabyteParams);
                return yugabyteResult.rows;
        }
    }
}

// Initialize database manager
const dbManager = new DatabaseManager();

// Routes
app.get('/', (req, res) => {
    res.send(`
    <!DOCTYPE html>
    <html>
    <head>
        <title>CTE Lab Testing Application</title>
        <style>
            body { font-family: Arial, sans-serif; margin: 40px; background: #f5f5f5; }
            .container { max-width: 1200px; margin: 0 auto; background: white; padding: 30px; border-radius: 8px; box-shadow: 0 2px 10px rgba(0,0,0,0.1); }
            .header { text-align: center; margin-bottom: 30px; padding-bottom: 20px; border-bottom: 2px solid #007acc; }
            .db-info { background: #e8f4f8; padding: 15px; border-radius: 5px; margin-bottom: 20px; }
            .section { margin-bottom: 30px; padding: 20px; border: 1px solid #ddd; border-radius: 5px; }
            .form-group { margin-bottom: 15px; }
            label { display: block; margin-bottom: 5px; font-weight: bold; }
            input, textarea, select { width: 100%; padding: 8px; border: 1px solid #ddd; border-radius: 4px; box-sizing: border-box; }
            button { background: #007acc; color: white; padding: 10px 20px; border: none; border-radius: 4px; cursor: pointer; }
            button:hover { background: #005c99; }
            .upload-area { border: 2px dashed #007acc; padding: 20px; text-align: center; border-radius: 5px; }
            .file-list { margin-top: 20px; }
            .file-item { padding: 10px; background: #f9f9f9; margin: 5px 0; border-radius: 3px; }
        </style>
    </head>
    <body>
        <div class="container">
            <div class="header">
                <h1>🔒 CTE Lab Testing Application</h1>
                <p>Testing Thales CipherTrust Transparent Encryption with Multiple Databases</p>
            </div>
            
            <div class="db-info">
                <strong>Current Database:</strong> ${config.currentDB.toUpperCase()} | 
                <strong>Upload Directory:</strong> ${config.uploadDir} |
                <strong>Status:</strong> <span style="color: green;">●</span> Connected
            </div>

            <div class="section">
                <h2>👥 Customer Management</h2>
                <form action="/api/customers" method="POST">
                    <div class="form-group">
                        <label>Name:</label>
                        <input type="text" name="name" required>
                    </div>
                    <div class="form-group">
                        <label>Email:</label>
                        <input type="email" name="email" required>
                    </div>
                    <div class="form-group">
                        <label>Phone:</label>
                        <input type="tel" name="phone">
                    </div>
                    <div class="form-group">
                        <label>Address:</label>
                        <textarea name="address" rows="3"></textarea>
                    </div>
                    <button type="submit">Add Customer</button>
                </form>
                <div style="margin-top: 20px;">
                    <button onclick="loadCustomers()">Load All Customers</button>
                    <div id="customersList"></div>
                </div>
            </div>

            <div class="section">
                <h2>💰 Transaction Management</h2>
                <form action="/api/transactions" method="POST">
                    <div class="form-group">
                        <label>Customer ID:</label>
                        <input type="number" name="customer_id" required>
                    </div>
                    <div class="form-group">
                        <label>Amount:</label>
                        <input type="number" name="amount" step="0.01" required>
                    </div>
                    <div class="form-group">
                        <label>Type:</label>
                        <select name="transaction_type" required>
                            <option value="deposit">Deposit</option>
                            <option value="withdrawal">Withdrawal</option>
                            <option value="transfer">Transfer</option>
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Description:</label>
                        <textarea name="description" rows="2"></textarea>
                    </div>
                    <button type="submit">Add Transaction</button>
                </form>
            </div>

            <div class="section">
                <h2>📁 Document Upload (CTE Encrypted Directory)</h2>
                <div class="upload-area">
                    <form action="/api/upload" method="POST" enctype="multipart/form-data">
                        <div class="form-group">
                            <label>Customer ID:</label>
                            <input type="number" name="customer_id" required style="width: 200px; display: inline-block;">
                        </div>
                        <div class="form-group">
                            <label>Choose File:</label>
                            <input type="file" name="document" required>
                        </div>
                        <button type="submit">Upload Document</button>
                    </form>
                </div>
                <div style="margin-top: 20px;">
                    <button onclick="loadDocuments()">Load All Documents</button>
                    <div id="documentsList"></div>
                </div>
            </div>

            <div class="section">
                <h2>🛠️ Database Operations</h2>
                <button onclick="testConnection()">Test Database Connection</button>
                <button onclick="getSystemInfo()">Get System Info</button>
                <button onclick="window.location.href='/api/health'">Health Check</button>
                <div id="systemInfo" style="margin-top: 20px; padding: 10px; background: #f0f0f0; border-radius: 4px;"></div>
            </div>
        </div>

        <script>
            async function loadCustomers() {
                const response = await fetch('/api/customers');
                const customers = await response.json();
                const html = customers.map(c => 
                    '<div class="file-item"><strong>ID:</strong> ' + c.id + ' | <strong>Name:</strong> ' + c.name + ' | <strong>Email:</strong> ' + c.email + '</div>'
                ).join('');
                document.getElementById('customersList').innerHTML = html;
            }

            async function loadDocuments() {
                const response = await fetch('/api/documents');
                const docs = await response.json();
                const html = docs.map(d => 
                    '<div class="file-item"><strong>File:</strong> ' + d.original_name + ' | <strong>Size:</strong> ' + d.file_size + ' bytes | <strong>Customer ID:</strong> ' + d.customer_id + '</div>'
                ).join('');
                document.getElementById('documentsList').innerHTML = html;
            }

            async function testConnection() {
                const response = await fetch('/api/test-connection');
                const result = await response.json();
                document.getElementById('systemInfo').innerHTML = '<strong>Connection Test:</strong> ' + JSON.stringify(result, null, 2);
            }

            async function getSystemInfo() {
                const response = await fetch('/api/system-info');
                const result = await response.json();
                document.getElementById('systemInfo').innerHTML = '<pre>' + JSON.stringify(result, null, 2) + '</pre>';
            }
        </script>
    </body>
    </html>
    `);
});

// API Routes
app.post('/api/customers', async (req, res) => {
    try {
        const customerId = await dbManager.createCustomer(req.body);
        res.json({ success: true, customerId, message: 'Customer created successfully' });
    } catch (error) {
        console.error('Error creating customer:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/customers', async (req, res) => {
    try {
        const customers = await dbManager.getCustomers();
        res.json(customers);
    } catch (error) {
        console.error('Error fetching customers:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/transactions', async (req, res) => {
    try {
        const transactionId = await dbManager.createTransaction(req.body);
        res.json({ success: true, transactionId, message: 'Transaction created successfully' });
    } catch (error) {
        console.error('Error creating transaction:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.post('/api/upload', upload.single('document'), async (req, res) => {
    try {
        if (!req.file) {
            return res.status(400).json({ success: false, error: 'No file uploaded' });
        }

        const docData = {
            customer_id: req.body.customer_id,
            filename: req.file.filename,
            original_name: req.file.originalname,
            file_path: req.file.path,
            file_size: req.file.size,
            mime_type: req.file.mimetype
        };

        const documentId = await dbManager.saveDocumentRecord(docData);
        
        res.json({ 
            success: true, 
            documentId, 
            message: 'Document uploaded successfully',
            file: {
                filename: req.file.filename,
                originalName: req.file.originalname,
                size: req.file.size,
                path: req.file.path
            }
        });
    } catch (error) {
        console.error('Error uploading document:', error);
        // Clean up uploaded file if database save failed
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/documents/:customerId?', async (req, res) => {
    try {
        const customerId = req.params.customerId || null;
        const documents = await dbManager.getDocuments(customerId);
        res.json(documents);
    } catch (error) {
        console.error('Error fetching documents:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

app.get('/api/documents', async (req, res) => {
    try {
        const documents = await dbManager.getDocuments();
        res.json(documents);
    } catch (error) {
        console.error('Error fetching documents:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Download uploaded files
app.get('/api/download/:filename', (req, res) => {
    const filename = req.params.filename;
    const filePath = path.join(config.uploadDir, filename);
    
    if (fs.existsSync(filePath)) {
        res.download(filePath);
    } else {
        res.status(404).json({ success: false, error: 'File not found' });
    }
});

// Test database connection
app.get('/api/test-connection', async (req, res) => {
    try {
        let result = {};
        
        switch (config.currentDB) {
            case 'mysql':
                const [testResult] = await dbManager.connections.mysql.execute('SELECT 1 as test, NOW() as current_time');
                result = { database: 'MySQL/MariaDB', status: 'Connected', test: testResult[0] };
                break;
            
            case 'oracle':
                const oracleTest = await dbManager.connections.oracle.execute(
                    'SELECT 1 as test, SYSDATE as current_time FROM dual',
                    [],
                    { outFormat: oracledb.OUT_FORMAT_OBJECT }
                );
                result = { database: 'Oracle', status: 'Connected', test: oracleTest.rows[0] };
                break;
            
            case 'mongodb':
                const db = dbManager.connections.mongodb.db(config.databases.mongodb.database);
                const mongoTest = await db.admin().ping();
                result = { database: 'MongoDB', status: 'Connected', test: mongoTest };
                break;
            
            case 'mssql':
                const mssqlTest = await dbManager.connections.mssql.request().query('SELECT 1 as test, GETDATE() as current_time');
                result = { database: 'SQL Server', status: 'Connected', test: mssqlTest.recordset[0] };
                break;
            
            case 'yugabyte':
                const yugabyteTest = await dbManager.connections.yugabyte.query('SELECT 1 as test, NOW() as current_time');
                result = { database: 'YugabyteDB', status: 'Connected', test: yugabyteTest.rows[0] };
                break;
        }
        
        res.json(result);
    } catch (error) {
        res.status(500).json({ database: config.currentDB, status: 'Error', error: error.message });
    }
});

// System information
app.get('/api/system-info', (req, res) => {
    const os = require('os');
    
    const systemInfo = {
        application: {
            name: 'CTE Lab Testing Application',
            version: '1.0.0',
            currentDatabase: config.currentDB,
            uploadDirectory: config.uploadDir,
            nodeVersion: process.version
        },
        system: {
            platform: os.platform(),
            arch: os.arch(),
            hostname: os.hostname(),
            uptime: os.uptime(),
            totalMemory: os.totalmem(),
            freeMemory: os.freemem(),
            cpus: os.cpus().length
        },
        directories: {
            uploadDirExists: fs.existsSync(config.uploadDir),
            uploadDirWritable: (() => {
                try {
                    fs.accessSync(config.uploadDir, fs.constants.W_OK);
                    return true;
                } catch {
                    return false;
                }
            })(),
            uploadDirFiles: (() => {
                try {
                    return fs.readdirSync(config.uploadDir).length;
                } catch {
                    return 'Error reading directory';
                }
            })()
        },
        encryption: {
            note: 'This application tests CTE encryption on database files and upload directory',
            uploadPath: config.uploadDir,
            databaseType: config.currentDB
        }
    };
    
    res.json(systemInfo);
});

// Health check endpoint
app.get('/api/health', (req, res) => {
    res.json({
        status: 'healthy',
        timestamp: new Date().toISOString(),
        database: config.currentDB,
        uptime: process.uptime()
    });
});

// Database switching endpoint (for testing different databases)
app.post('/api/switch-database', async (req, res) => {
    try {
        const { dbType } = req.body;
        
        if (!config.databases[dbType]) {
            return res.status(400).json({ success: false, error: 'Invalid database type' });
        }
        
        // Close current connection if exists
        if (dbManager.connections[config.currentDB]) {
            // Close connection logic here if needed
        }
        
        config.currentDB = dbType;
        await dbManager.connect(dbType);
        
        res.json({ 
            success: true, 
            message: `Switched to ${dbType} database`,
            currentDatabase: config.currentDB
        });
    } catch (error) {
        console.error('Error switching database:', error);
        res.status(500).json({ success: false, error: error.message });
    }
});

// Error handling middleware
app.use((error, req, res, next) => {
    console.error('Application error:', error);
    res.status(500).json({ 
        success: false, 
        error: 'Internal server error',
        message: error.message 
    });
});

// Initialize and start server
async function startServer() {
    try {
        console.log('🚀 Starting CTE Lab Testing Application...');
        console.log(`📁 Upload directory: ${config.uploadDir}`);
        console.log(`🗄️  Database type: ${config.currentDB}`);
        
        // Connect to the current database
        await dbManager.connect(config.currentDB);
        
        app.listen(PORT, () => {
            console.log(`✅ Server running on http://localhost:${PORT}`);
            console.log(`🔒 Ready for CTE encryption testing!`);
            console.log('\n📋 Test Scenarios:');
            console.log(`   1. Database encryption: Encrypt database files and test CRUD operations`);
            console.log(`   2. File encryption: Upload files to ${config.uploadDir} and encrypt the directory`);
            console.log(`   3. Switch databases: Use /api/switch-database to test different DB types`);
            console.log(`   4. Monitor: Check /api/health and /api/system-info for status`);
        });
    } catch (error) {
        console.error('❌ Failed to start server:', error);
        process.exit(1);
    }
}

// Graceful shutdown
process.on('SIGTERM', async () => {
    console.log('🛑 Shutting down gracefully...');
    // Close database connections
    Object.keys(dbManager.connections).forEach(async (dbType) => {
        if (dbManager.connections[dbType]) {
            try {
                switch (dbType) {
                    case 'mysql':
                        await dbManager.connections[dbType].end();
                        break;
                    case 'oracle':
                        await dbManager.connections[dbType].close();
                        break;
                    case 'mongodb':
                        await dbManager.connections[dbType].close();
                        break;
                    case 'mssql':
                        await dbManager.connections[dbType].close();
                        break;
                    case 'yugabyte':
                        await dbManager.connections[dbType].end();
                        break;
                }
            } catch (error) {
                console.error(`Error closing ${dbType} connection:`, error);
            }
        }
    });
    process.exit(0);
});

// Start the server
startServer();