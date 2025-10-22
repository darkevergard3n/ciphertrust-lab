// Customer Registration Performance Test - 100,000 entries
// Tests 100,000 customer insertions on encrypted vs non-encrypted database
// Optimized for high-volume testing with proper batching and error handling

const https = require('https');
const http = require('http');
const fs = require('fs');

// Test configuration - optimized for 100K entries
const TEST_CONFIG = {
    baseUrl: 'http://192.168.50.84:3000',
    endpoint: '/api/customers',
    totalCustomers: 200000, // Increased to 100K
    batchSize: 100, // Increased batch size for efficiency
    batchDelay: 50, // Reduced delay between batches (ms)
    concurrentRequests: 10, // Number of concurrent requests per batch
    maxRetries: 3, // Retry failed requests
    progressInterval: 100, // Show progress every N batches
    connectionTimeout: 30000, // 30 second timeout
    logDetailedErrors: false // Set to true for debugging
};

// Enhanced customer data generation with better randomization
class CustomerGenerator {
    constructor() {
        this.firstNames = [
            'James', 'Mary', 'John', 'Patricia', 'Robert', 'Jennifer', 'Michael', 'Linda',
            'William', 'Elizabeth', 'David', 'Barbara', 'Richard', 'Susan', 'Joseph', 'Jessica',
            'Thomas', 'Sarah', 'Christopher', 'Karen', 'Charles', 'Nancy', 'Daniel', 'Lisa',
            'Matthew', 'Betty', 'Anthony', 'Helen', 'Mark', 'Sandra', 'Donald', 'Donna',
            'Steven', 'Carol', 'Paul', 'Ruth', 'Andrew', 'Sharon', 'Kenneth', 'Michelle',
            'Alexander', 'Laura', 'Emily', 'Frank', 'Brian', 'Kevin', 'George', 'Ronald'
        ];
        
        this.lastNames = [
            'Smith', 'Johnson', 'Williams', 'Brown', 'Jones', 'Garcia', 'Miller', 'Davis',
            'Rodriguez', 'Martinez', 'Hernandez', 'Lopez', 'Gonzalez', 'Wilson', 'Anderson', 'Thomas',
            'Taylor', 'Moore', 'Jackson', 'Martin', 'Lee', 'Perez', 'Thompson', 'White',
            'Harris', 'Sanchez', 'Clark', 'Ramirez', 'Lewis', 'Robinson', 'Walker', 'Young',
            'Allen', 'King', 'Wright', 'Scott', 'Torres', 'Nguyen', 'Hill', 'Flores',
            'Green', 'Adams', 'Nelson', 'Baker', 'Hall', 'Rivera', 'Campbell', 'Mitchell'
        ];
        
        this.domains = [
            'garuda.com', 'nusantara.com', 'majapahit.org', 'sriwijaya.net', 'mandiri.com',
            'bayu.io', 'indotech.net', 'merdeka.org', 'sejahtera.biz', 'indonesia.co',
            'bhineka.tech', 'pancasila.net', 'lombok.io', 'borobudur.dev', 'komodo.org'
        ];
        
        this.streets = [
            'Main St', 'Oak Ave', 'Pine Rd', 'Elm Dr', 'First St', 'Second Ave', 'Park Blvd', 'Market St',
            'Broadway', 'Central Ave', 'Highland Dr', 'Sunset Blvd', 'Washington St', 'Lincoln Ave',
            'Madison Dr', 'Jefferson St', 'Adams Ave', 'Monroe Rd', 'Jackson Blvd', 'Franklin St'
        ];
        
        this.cities = [
            'New York', 'Los Angeles', 'Chicago', 'Houston', 'Phoenix', 'Philadelphia',
            'San Antonio', 'San Diego', 'Dallas', 'San Jose', 'Austin', 'Jacksonville',
            'Fort Worth', 'Columbus', 'Charlotte', 'Seattle', 'Denver', 'Boston'
        ];
        
        this.states = ['NY', 'CA', 'TX', 'FL', 'IL', 'PA', 'OH', 'GA', 'NC', 'MI', 'WA', 'AZ'];
    }
    
    generate(index) {
        const firstName = this.firstNames[Math.floor(Math.random() * this.firstNames.length)];
        const lastName = this.lastNames[Math.floor(Math.random() * this.lastNames.length)];
        const domain = this.domains[Math.floor(Math.random() * this.domains.length)];
        const street = this.streets[Math.floor(Math.random() * this.streets.length)];
        const city = this.cities[Math.floor(Math.random() * this.cities.length)];
        const state = this.states[Math.floor(Math.random() * this.states.length)];
        
        return {
            name: `${firstName} ${lastName}`,
            email: `${firstName.toLowerCase()}.${lastName.toLowerCase()}.${index}@${domain}`,
            phone: `${Math.floor(Math.random() * 900) + 100}-${Math.floor(Math.random() * 900) + 100}-${String(Math.floor(Math.random() * 9000) + 1000)}`,
            address: `${Math.floor(Math.random() * 9999) + 1} ${street}, ${city}, ${state} ${String(Math.floor(Math.random() * 90000) + 10000)}`
        };
    }
}

// Enhanced HTTP request handler with retry logic
class RequestHandler {
    constructor() {
        this.agent = new http.Agent({
            keepAlive: true,
            maxSockets: 50,
            timeout: TEST_CONFIG.connectionTimeout
        });
    }
    
    async makeRequest(customerData, retryCount = 0) {
        return new Promise((resolve, reject) => {
            const postData = JSON.stringify(customerData);
            
            const options = {
                hostname: 'localhost',
                port: 3000,
                path: '/api/customers',
                method: 'POST',
                agent: this.agent,
                timeout: TEST_CONFIG.connectionTimeout,
                headers: {
                    'Content-Type': 'application/json',
                    'Content-Length': Buffer.byteLength(postData),
                    'Connection': 'keep-alive'
                }
            };
            
            const startTime = Date.now();
            
            const req = http.request(options, (res) => {
                let responseData = '';
                
                res.on('data', (chunk) => {
                    responseData += chunk;
                });
                
                res.on('end', () => {
                    const endTime = Date.now();
                    const responseTime = endTime - startTime;
                    
                    try {
                        const response = JSON.parse(responseData);
                        resolve({
                            success: res.statusCode === 200,
                            responseTime: responseTime,
                            statusCode: res.statusCode,
                            customerId: response.customerId,
                            customerData: customerData,
                            retryCount: retryCount
                        });
                    } catch (error) {
                        if (retryCount < TEST_CONFIG.maxRetries) {
                            // Retry on parse error
                            setTimeout(() => {
                                this.makeRequest(customerData, retryCount + 1)
                                    .then(resolve)
                                    .catch(reject);
                            }, 1000 * (retryCount + 1));
                        } else {
                            resolve({
                                success: false,
                                responseTime: responseTime,
                                statusCode: res.statusCode,
                                error: 'Invalid JSON response after retries',
                                customerData: customerData,
                                retryCount: retryCount
                            });
                        }
                    }
                });
            });
            
            req.on('error', (error) => {
                const endTime = Date.now();
                const responseTime = endTime - startTime;
                
                if (retryCount < TEST_CONFIG.maxRetries) {
                    // Retry on connection error
                    setTimeout(() => {
                        this.makeRequest(customerData, retryCount + 1)
                            .then(resolve)
                            .catch(reject);
                    }, 1000 * (retryCount + 1));
                } else {
                    resolve({
                        success: false,
                        responseTime: responseTime,
                        error: error.message,
                        customerData: customerData,
                        retryCount: retryCount
                    });
                }
            });
            
            req.on('timeout', () => {
                req.destroy();
                const endTime = Date.now();
                const responseTime = endTime - startTime;
                
                if (retryCount < TEST_CONFIG.maxRetries) {
                    setTimeout(() => {
                        this.makeRequest(customerData, retryCount + 1)
                            .then(resolve)
                            .catch(reject);
                    }, 1000 * (retryCount + 1));
                } else {
                    resolve({
                        success: false,
                        responseTime: responseTime,
                        error: 'Request timeout after retries',
                        customerData: customerData,
                        retryCount: retryCount
                    });
                }
            });
            
            req.write(postData);
            req.end();
        });
    }
    
    // Process requests with concurrency control
    async processConcurrentRequests(customers) {
        const results = [];
        
        for (let i = 0; i < customers.length; i += TEST_CONFIG.concurrentRequests) {
            const batch = customers.slice(i, i + TEST_CONFIG.concurrentRequests);
            const promises = batch.map(customer => this.makeRequest(customer));
            
            try {
                const batchResults = await Promise.allSettled(promises);
                results.push(...batchResults.map(r => r.status === 'fulfilled' ? r.value : r.reason));
            } catch (error) {
                console.error('Concurrent processing error:', error);
                results.push(...batch.map(customer => ({
                    success: false,
                    error: 'Concurrent processing failed',
                    customerData: customer
                })));
            }
        }
        
        return results;
    }
}

// Statistics calculator
class StatsCalculator {
    static calculate(results) {
        const successfulResults = results.filter(r => r.success);
        const failedResults = results.filter(r => !r.success);
        
        if (successfulResults.length === 0) {
            return {
                successful: 0,
                failed: results.length,
                responseTimes: { average: 0, min: 0, max: 0, p50: 0, p95: 0, p99: 0 }
            };
        }
        
        const responseTimes = successfulResults.map(r => r.responseTime);

        // Calculate stats iteratively to avoid stack overflow with large arrays
        let sum = 0;
        let minResponseTime = Infinity;
        let maxResponseTime = -Infinity;
        for (const time of responseTimes) {
            sum += time;
            if (time < minResponseTime) minResponseTime = time;
            if (time > maxResponseTime) maxResponseTime = time;
        }
        const avgResponseTime = sum / responseTimes.length;
        
        // Calculate percentiles
        responseTimes.sort((a, b) => a - b);
        const p50 = responseTimes[Math.floor(responseTimes.length * 0.5)] || 0;
        const p95 = responseTimes[Math.floor(responseTimes.length * 0.95)] || 0;
        const p99 = responseTimes[Math.floor(responseTimes.length * 0.99)] || 0;
        
        return {
            successful: successfulResults.length,
            failed: failedResults.length,
            responseTimes: {
                average: parseFloat(avgResponseTime.toFixed(2)),
                min: minResponseTime,
                max: maxResponseTime,
                p50: p50,
                p95: p95,
                p99: p99
            },
            retryStats: this.calculateRetryStats(successfulResults)
        };
    }
    
    static calculateRetryStats(results) {
        const retryCount = {};
        results.forEach(r => {
            const count = r.retryCount || 0;
            retryCount[count] = (retryCount[count] || 0) + 1;
        });
        
        return retryCount;
    }
}

// Progress reporter
class ProgressReporter {
    constructor(totalBatches) {
        this.totalBatches = totalBatches;
        this.startTime = Date.now();
        this.lastReportTime = Date.now();
    }
    
    report(currentBatch, batchResult) {
        const now = Date.now();
        const elapsedTotal = now - this.startTime;
        const progress = (currentBatch / this.totalBatches * 100).toFixed(1);
        
        // Estimate remaining time
        const avgTimePerBatch = elapsedTotal / currentBatch;
        const remainingBatches = this.totalBatches - currentBatch;
        const estimatedRemainingTime = avgTimePerBatch * remainingBatches;
        
        const eta = new Date(now + estimatedRemainingTime).toLocaleTimeString();
        
        if (currentBatch % TEST_CONFIG.progressInterval === 0 || currentBatch === this.totalBatches) {
            console.log(`Batch ${currentBatch}/${this.totalBatches} (${progress}%) - Success: ${batchResult.successful}/${batchResult.totalRequests} - Time: ${batchResult.batchTime}ms - ETA: ${eta}`);
        }
        
        this.lastReportTime = now;
    }
}

// Main performance test class
class PerformanceTest {
    constructor() {
        this.customerGenerator = new CustomerGenerator();
        this.requestHandler = new RequestHandler();
    }
    
    async processBatch(customers, batchNumber) {
        const batchStartTime = Date.now();
        
        try {
            const results = await this.requestHandler.processConcurrentRequests(customers);
            const batchEndTime = Date.now();
            
            const stats = StatsCalculator.calculate(results);
            
            return {
                batchNumber: batchNumber,
                totalRequests: customers.length,
                successful: stats.successful,
                failed: stats.failed,
                batchTime: batchEndTime - batchStartTime,
                results: results
            };
        } catch (error) {
            console.error(`Batch ${batchNumber} error:`, error);
            return {
                batchNumber: batchNumber,
                totalRequests: customers.length,
                successful: 0,
                failed: customers.length,
                batchTime: Date.now() - batchStartTime,
                error: error.message,
                results: []
            };
        }
    }
    
    async run(testName) {
        console.log(`\n🚀 Starting ${testName}`);
        console.log(`Target: ${TEST_CONFIG.totalCustomers.toLocaleString()} customers in batches of ${TEST_CONFIG.batchSize}`);
        console.log(`Concurrent requests per batch: ${TEST_CONFIG.concurrentRequests}`);
        console.log(`Server: ${TEST_CONFIG.baseUrl}${TEST_CONFIG.endpoint}`);
        console.log(`Started at: ${new Date().toISOString()}\n`);
        
        // Generate all customer data in chunks to manage memory
        console.log('📊 Generating customer data...');
        const totalBatches = Math.ceil(TEST_CONFIG.totalCustomers / TEST_CONFIG.batchSize);
        
        const testStartTime = Date.now();
        const batchResults = [];
        const progressReporter = new ProgressReporter(totalBatches);
        
        // Process each batch
        for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
            const startIndex = batchIndex * TEST_CONFIG.batchSize;
            const endIndex = Math.min(startIndex + TEST_CONFIG.batchSize, TEST_CONFIG.totalCustomers);
            
            // Generate customers for this batch
            const customers = [];
            for (let i = startIndex; i < endIndex; i++) {
                customers.push(this.customerGenerator.generate(i + 1));
            }
            
            const batchResult = await this.processBatch(customers, batchIndex + 1);
            batchResults.push(batchResult);
            
            progressReporter.report(batchIndex + 1, batchResult);
            
            // Delay between batches (except for last batch)
            if (batchIndex < totalBatches - 1) {
                await new Promise(resolve => setTimeout(resolve, TEST_CONFIG.batchDelay));
            }
            
            // Memory cleanup suggestion
            if (batchIndex % 100 === 0 && global.gc) {
                global.gc();
            }
        }
        
        const testEndTime = Date.now();

        // Calculate final statistics - use iterative approach to avoid stack overflow
        const allResults = [];
        for (const batch of batchResults) {
            allResults.push(...batch.results);
        }
        const finalStats = StatsCalculator.calculate(allResults);
        
        const totalTime = testEndTime - testStartTime;
        const throughput = (finalStats.successful / totalTime * 1000).toFixed(2);
        
        // Print comprehensive results
        this.printResults(testName, {
            totalTime,
            totalRequests: TEST_CONFIG.totalCustomers,
            ...finalStats,
            throughput: parseFloat(throughput),
            batchResults
        });
        
        return {
            testName: testName,
            totalTime: totalTime,
            totalRequests: TEST_CONFIG.totalCustomers,
            ...finalStats,
            throughput: parseFloat(throughput),
            rawResults: allResults,
            config: TEST_CONFIG
        };
    }
    
    printResults(testName, results) {
        console.log(`\n📊 ${testName} - RESULTS:`);
        console.log(`==============================================`);
        console.log(`Total Time: ${results.totalTime.toLocaleString()}ms (${(results.totalTime/1000).toFixed(2)}s)`);
        console.log(`Total Requests: ${results.totalRequests.toLocaleString()}`);
        console.log(`Successful: ${results.successful.toLocaleString()} (${(results.successful/results.totalRequests*100).toFixed(2)}%)`);
        console.log(`Failed: ${results.failed.toLocaleString()} (${(results.failed/results.totalRequests*100).toFixed(2)}%)`);
        console.log(`Throughput: ${results.throughput} requests/second`);
        console.log(`\nResponse Times:`);
        console.log(`  Average: ${results.responseTimes.average}ms`);
        console.log(`  Minimum: ${results.responseTimes.min}ms`);
        console.log(`  Maximum: ${results.responseTimes.max}ms`);
        console.log(`  50th percentile (P50): ${results.responseTimes.p50}ms`);
        console.log(`  95th percentile (P95): ${results.responseTimes.p95}ms`);
        console.log(`  99th percentile (P99): ${results.responseTimes.p99}ms`);
        
        if (results.retryStats) {
            console.log(`\nRetry Statistics:`);
            Object.entries(results.retryStats).forEach(([retries, count]) => {
                console.log(`  ${retries} retries: ${count.toLocaleString()} requests`);
            });
        }
        
        const failedBatches = results.batchResults.filter(b => b.failed > 0);
        if (failedBatches.length > 0) {
            console.log(`\n⚠️  Batches with failures: ${failedBatches.length}`);
            if (TEST_CONFIG.logDetailedErrors) {
                failedBatches.slice(0, 5).forEach(batch => {
                    console.log(`  Batch ${batch.batchNumber}: ${batch.failed} failures`);
                });
            }
        }
        
        // Memory usage info
        const memUsage = process.memoryUsage();
        console.log(`\nMemory Usage:`);
        console.log(`  RSS: ${(memUsage.rss / 1024 / 1024).toFixed(2)} MB`);
        console.log(`  Heap Used: ${(memUsage.heapUsed / 1024 / 1024).toFixed(2)} MB`);
        console.log(`  Heap Total: ${(memUsage.heapTotal / 1024 / 1024).toFixed(2)} MB`);
    }
}

// Server health check
async function checkServer() {
    return new Promise((resolve) => {
        const req = http.request({
            hostname: 'localhost',
            port: 3000,
            path: '/api/health',
            method: 'GET',
            timeout: 10000
        }, (res) => {
            resolve(res.statusCode === 200);
        });
        
        req.on('error', () => resolve(false));
        req.on('timeout', () => {
            req.destroy();
            resolve(false);
        });
        
        req.end();
    });
}

// Save results with timestamp
function saveResults(results, type) {
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${type}_db_results_${timestamp}.json`;
    
    fs.writeFileSync(filename, JSON.stringify(results, null, 2));
    console.log(`\n💾 Results saved to: ${filename}`);
    
    // Also save a summary
    const summary = {
        testName: results.testName,
        timestamp: new Date().toISOString(),
        totalRequests: results.totalRequests,
        successful: results.successful,
        failed: results.failed,
        successRate: ((results.successful / results.totalRequests) * 100).toFixed(2) + '%',
        throughput: results.throughput,
        averageResponseTime: results.responseTimes.average,
        totalTime: results.totalTime,
        config: results.config
    };
    
    const summaryFilename = `${type}_db_summary_${timestamp}.json`;
    fs.writeFileSync(summaryFilename, JSON.stringify(summary, null, 2));
    console.log(`📋 Summary saved to: ${summaryFilename}`);
}

// Main execution
async function main() {
    console.log('🔍 Checking if Node.js server is running...');
    
    const serverRunning = await checkServer();
    if (!serverRunning) {
        console.error('❌ Node.js server is not running on localhost:3000');
        console.error('Please start your server with: npm start');
        process.exit(1);
    }
    
    console.log('✅ Server is running');
    console.log(`⚠️  WARNING: This test will create ${TEST_CONFIG.totalCustomers.toLocaleString()} customer records!`);
    console.log('Make sure your database can handle this volume.\n');
    
    const performanceTest = new PerformanceTest();
    
    if (process.argv.includes('--encrypted')) {
        console.log('🔐 Running test on ENCRYPTED database');
        const results = await performanceTest.run('ENCRYPTED DATABASE TEST - 100K CUSTOMERS');
        saveResults(results, 'encrypted');
        
    } else if (process.argv.includes('--unencrypted')) {
        console.log('📊 Running test on UNENCRYPTED database');
        const results = await performanceTest.run('UNENCRYPTED DATABASE TEST - 100K CUSTOMERS');
        saveResults(results, 'unencrypted');
        
    } else {
        console.log('📋 Usage:');
        console.log('  node customer_performance_test.js --encrypted    (test encrypted database)');
        console.log('  node customer_performance_test.js --unencrypted  (test unencrypted database)');
        console.log('\n⚠️  Important Notes:');
        console.log(`  - This test will create ${TEST_CONFIG.totalCustomers.toLocaleString()} customer records`);
        console.log(`  - Estimated time: ${Math.ceil(TEST_CONFIG.totalCustomers / TEST_CONFIG.batchSize * TEST_CONFIG.batchDelay / 1000 / 60)} minutes`);
        console.log('  - Make sure your database has sufficient storage space');
        console.log('  - Monitor server resources during the test');
        console.log('  - Consider running tests during low-traffic periods');
    }
}

// Run if this file is executed directly
if (require.main === module) {
    main().catch(console.error);
}

module.exports = { PerformanceTest, CustomerGenerator };