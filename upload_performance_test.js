// Simplified Document Upload Performance Test
// No customer validation - assumes customer ID 1 exists

const http = require('http');
const fs = require('fs');
const path = require('path');
const FormData = require('form-data');

// Test configuration
const TEST_CONFIG = {
    totalUploads: 1000,
    fileSizeMB: 2,
    batchSize: 10,
    batchDelay: 200,
    concurrentUploads: 3,
    customerId: 1, // Fixed customer ID
    testFilesDir: './test_files',
    cleanupAfterTest: true,
    verbose: true // Enable detailed logging
};

// Simple file generator
class SimpleFileGenerator {
    constructor() {
        this.fileTypes = [
            { ext: 'pdf', mimeType: 'application/pdf' },
            { ext: 'docx', mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' },
            { ext: 'txt', mimeType: 'text/plain' }
        ];
        this.templateFiles = []; // Store pre-generated template files
    }
    
    ensureTestDirectory() {
        if (!fs.existsSync(TEST_CONFIG.testFilesDir)) {
            fs.mkdirSync(TEST_CONFIG.testFilesDir, { recursive: true });
        }
    }
    
    // Create template files once at the beginning
    createTemplateFiles() {
        console.log('Creating template files for reuse...');

        this.fileTypes.forEach((fileType, index) => {
            const filename = `template_${fileType.ext}`;
            const filepath = path.join(TEST_CONFIG.testFilesDir, filename);

            // Generate exactly 2MB of content efficiently using Buffer
            const targetSizeBytes = TEST_CONFIG.fileSizeMB * 1024 * 1024;
            const buffer = Buffer.alloc(targetSizeBytes);

            // Fill with a repeating pattern
            const pattern = Buffer.from('ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789\n');
            for (let i = 0; i < targetSizeBytes; i += pattern.length) {
                const remaining = targetSizeBytes - i;
                const length = Math.min(pattern.length, remaining);
                pattern.copy(buffer, i, 0, length);
            }

            fs.writeFileSync(filepath, buffer);

            const actualSize = fs.statSync(filepath).size;

            this.templateFiles.push({
                filepath: filepath,
                mimeType: fileType.mimeType,
                extension: fileType.ext,
                size: actualSize
            });

            console.log(`  Created template: ${filename} (${(actualSize / 1024 / 1024).toFixed(2)}MB)`);
        });

        console.log(`Template files created: ${this.templateFiles.length} files ready for reuse\n`);
    }
    
    // Get file data for upload (no file generation needed)
    getFileForUpload(index) {
        const template = this.templateFiles[index % this.templateFiles.length];
        
        return {
            filename: `test_document_${index}.${template.extension}`,
            filepath: template.filepath, // Reuse the same template file
            originalName: `Customer_1_Document_${index}.${template.extension}`,
            mimeType: template.mimeType,
            size: template.size
        };
    }
    
    cleanup() {
        // Clean up test directory recursively
        if (fs.existsSync(TEST_CONFIG.testFilesDir)) {
            fs.rmSync(TEST_CONFIG.testFilesDir, { recursive: true, force: true });
            console.log(`Cleaned up test directory with ${this.templateFiles.length} template files`);
        }
    }
}

// Simple upload handler
class SimpleUploadHandler {
    async uploadFile(fileData, uploadIndex) {
        return new Promise((resolve, reject) => {
            if (TEST_CONFIG.verbose) {
                console.log(`    Starting upload ${uploadIndex}: ${fileData.originalName} (${(fileData.size / 1024 / 1024).toFixed(2)}MB)`);
            }
            
            const form = new FormData();
            form.append('customer_id', TEST_CONFIG.customerId.toString());
            form.append('document', fs.createReadStream(fileData.filepath), {
                filename: fileData.originalName,
                contentType: fileData.mimeType
            });
            
            const startTime = Date.now();
            let connectionTime = null;
            let firstByteTime = null;
            
            const options = {
                hostname: '192.168.50.84',
                port: 3000,
                path: '/api/upload',
                method: 'POST',
                headers: form.getHeaders()
            };
            
            if (TEST_CONFIG.verbose) {
                console.log(`      Creating HTTP request for upload ${uploadIndex}...`);
            }
            
            const req = http.request(options, (res) => {
                connectionTime = Date.now() - startTime;
                if (TEST_CONFIG.verbose) {
                    console.log(`      Upload ${uploadIndex} connected (${connectionTime}ms), status: ${res.statusCode}`);
                }
                
                let responseData = '';
                let receivedFirstByte = false;
                
                res.on('data', (chunk) => {
                    if (!receivedFirstByte) {
                        firstByteTime = Date.now() - startTime;
                        receivedFirstByte = true;
                        if (TEST_CONFIG.verbose) {
                            console.log(`      Upload ${uploadIndex} first response byte received (${firstByteTime}ms)`);
                        }
                    }
                    responseData += chunk;
                });
                
                res.on('end', () => {
                    const endTime = Date.now();
                    const responseTime = endTime - startTime;
                    
                    if (TEST_CONFIG.verbose) {
                        console.log(`      Upload ${uploadIndex} completed in ${responseTime}ms`);
                        console.log(`        Connection: ${connectionTime}ms, First byte: ${firstByteTime}ms, Total: ${responseTime}ms`);
                    }
                    
                    try {
                        const response = JSON.parse(responseData);
                        if (TEST_CONFIG.verbose) {
                            console.log(`        Upload ${uploadIndex} success: documentId=${response.documentId}`);
                        }
                        resolve({
                            success: res.statusCode === 200,
                            responseTime: responseTime,
                            connectionTime: connectionTime,
                            firstByteTime: firstByteTime,
                            statusCode: res.statusCode,
                            documentId: response.documentId,
                            fileSize: fileData.size,
                            uploadIndex: uploadIndex
                        });
                    } catch (error) {
                        if (TEST_CONFIG.verbose) {
                            console.log(`        Upload ${uploadIndex} JSON parse error: ${error.message}`);
                            console.log(`        Response: ${responseData.substring(0, 200)}...`);
                        }
                        resolve({
                            success: false,
                            responseTime: responseTime,
                            connectionTime: connectionTime,
                            statusCode: res.statusCode,
                            error: 'Invalid JSON response',
                            uploadIndex: uploadIndex
                        });
                    }
                });
            });
            
            req.on('error', (error) => {
                const responseTime = Date.now() - startTime;
                if (TEST_CONFIG.verbose) {
                    console.log(`      Upload ${uploadIndex} ERROR after ${responseTime}ms: ${error.message}`);
                }
                resolve({
                    success: false,
                    responseTime: responseTime,
                    error: error.message,
                    uploadIndex: uploadIndex
                });
            });
            
            req.on('timeout', () => {
                if (TEST_CONFIG.verbose) {
                    console.log(`      Upload ${uploadIndex} TIMEOUT`);
                }
                req.destroy();
                resolve({
                    success: false,
                    responseTime: Date.now() - startTime,
                    error: 'Request timeout',
                    uploadIndex: uploadIndex
                });
            });
            
            if (TEST_CONFIG.verbose) {
                console.log(`      Piping form data for upload ${uploadIndex}...`);
            }
            
            form.pipe(req);
        });
    }
    
    async processBatch(files, batchIndex) {
        if (TEST_CONFIG.verbose) {
            console.log(`  Processing batch ${batchIndex} with ${files.length} files using ${TEST_CONFIG.concurrentUploads} concurrent uploads`);
        }
        
        const results = [];
        
        // Process with concurrency control
        for (let i = 0; i < files.length; i += TEST_CONFIG.concurrentUploads) {
            const batch = files.slice(i, i + TEST_CONFIG.concurrentUploads);
            
            if (TEST_CONFIG.verbose) {
                console.log(`    Starting concurrent upload group ${Math.floor(i / TEST_CONFIG.concurrentUploads) + 1} (files ${i + 1}-${Math.min(i + batch.length, files.length)})`);
            }
            
            const groupStartTime = Date.now();
            const promises = batch.map((file, index) => 
                this.uploadFile(file, i + index + 1 + (batchIndex - 1) * TEST_CONFIG.batchSize)
            );
            
            const batchResults = await Promise.allSettled(promises);
            const groupResults = batchResults.map(r => r.status === 'fulfilled' ? r.value : r.reason);
            results.push(...groupResults);
            
            const groupTime = Date.now() - groupStartTime;
            const successful = groupResults.filter(r => r.success).length;
            const failed = groupResults.filter(r => !r.success).length;
            
            if (TEST_CONFIG.verbose) {
                console.log(`    Concurrent group completed in ${groupTime}ms: ${successful} successful, ${failed} failed`);
                
                // Show individual upload results
                groupResults.forEach(result => {
                    if (result.success) {
                        console.log(`      Upload ${result.uploadIndex}: SUCCESS (${result.responseTime}ms, docId: ${result.documentId})`);
                    } else {
                        console.log(`      Upload ${result.uploadIndex}: FAILED (${result.responseTime || 'N/A'}ms, error: ${result.error})`);
                    }
                });
            }
            
            // Small delay between concurrent groups
            if (i + TEST_CONFIG.concurrentUploads < files.length) {
                await new Promise(resolve => setTimeout(resolve, 100));
            }
        }
        
        return results;
    }
}

// Main test runner
class SimpleUploadTest {
    constructor() {
        this.fileGenerator = new SimpleFileGenerator();
        this.uploadHandler = new SimpleUploadHandler();
        this.startTime = Date.now();
    }
    
    async run(testName) {
        console.log(`\nStarting ${testName}`);
        console.log(`Target: ${TEST_CONFIG.totalUploads} files of ${TEST_CONFIG.fileSizeMB}MB each`);
        console.log(`Customer ID: ${TEST_CONFIG.customerId}`);
        console.log(`Server: http://192.168.50.84:3000/api/upload`);
        console.log(`Started at: ${new Date().toISOString()}\n`);
        
        // Setup
        this.fileGenerator.ensureTestDirectory();
        this.fileGenerator.createTemplateFiles(); // Create template files once
        
        const totalBatches = Math.ceil(TEST_CONFIG.totalUploads / TEST_CONFIG.batchSize);
        const allResults = [];
        
        // Process each batch
        for (let batchIndex = 0; batchIndex < totalBatches; batchIndex++) {
            const startIndex = batchIndex * TEST_CONFIG.batchSize;
            const endIndex = Math.min(startIndex + TEST_CONFIG.batchSize, TEST_CONFIG.totalUploads);
            
            console.log(`Processing batch ${batchIndex + 1}/${totalBatches} (files ${startIndex + 1}-${endIndex})`);
            
            // Get file data for this batch (no file generation needed)
            if (TEST_CONFIG.verbose) {
                console.log(`  Preparing ${endIndex - startIndex} uploads using template files...`);
            }
            
            const files = [];
            for (let i = startIndex; i < endIndex; i++) {
                files.push(this.fileGenerator.getFileForUpload(i + 1));
            }
            
            if (TEST_CONFIG.verbose) {
                console.log(`  File preparation completed (no disk I/O needed)`);
                console.log(`  Starting uploads for batch ${batchIndex + 1}...`);
            }
            
            // Upload batch
            const batchStartTime = Date.now();
            const batchResults = await this.uploadHandler.processBatch(files, batchIndex + 1);
            const batchEndTime = Date.now();
            
            // No cleanup needed since we're reusing template files
            
            // Track results
            allResults.push(...batchResults);
            
            const successful = batchResults.filter(r => r.success).length;
            const failed = batchResults.filter(r => !r.success).length;
            const batchTime = batchEndTime - batchStartTime;
            
            console.log(`Batch ${batchIndex + 1} completed: ${successful}/${batchResults.length} successful, ${batchTime}ms`);
            
            if (TEST_CONFIG.verbose) {
                console.log(`  Pure upload time: ${batchTime}ms (no file generation or cleanup overhead)`);
                
                // Show detailed response time stats for this batch
                const successfulInBatch = batchResults.filter(r => r.success);
                if (successfulInBatch.length > 0) {
                    const batchResponseTimes = successfulInBatch.map(r => r.responseTime);
                    const avgBatchResponse = batchResponseTimes.reduce((a, b) => a + b, 0) / batchResponseTimes.length;
                    const minBatchResponse = Math.min(...batchResponseTimes);
                    const maxBatchResponse = Math.max(...batchResponseTimes);
                    
                    console.log(`  Batch response times: avg=${avgBatchResponse.toFixed(0)}ms, min=${minBatchResponse}ms, max=${maxBatchResponse}ms`);
                }
                
                // Show failures in detail
                const failedInBatch = batchResults.filter(r => !r.success);
                if (failedInBatch.length > 0) {
                    console.log(`  Failed uploads in this batch:`);
                    failedInBatch.forEach(failure => {
                        console.log(`    Upload ${failure.uploadIndex}: ${failure.error} (${failure.statusCode || 'N/A'})`);
                    });
                }
            }
            
            // Progress update
            const totalProcessed = (batchIndex + 1) * TEST_CONFIG.batchSize;
            const progress = Math.min(totalProcessed / TEST_CONFIG.totalUploads * 100, 100);
            const elapsed = Date.now() - this.startTime;
            const eta = elapsed / progress * (100 - progress);
            
            console.log(`Progress: ${progress.toFixed(1)}% - ETA: ${new Date(Date.now() + eta).toLocaleTimeString()}`);
            
            // Delay between batches
            if (batchIndex < totalBatches - 1) {
                await new Promise(resolve => setTimeout(resolve, TEST_CONFIG.batchDelay));
            }
        }
        
        // Calculate final statistics
        const successful = allResults.filter(r => r.success);
        const failed = allResults.filter(r => !r.success);
        const totalTime = Date.now() - this.startTime;
        
        const responseTimes = successful.map(r => r.responseTime);
        const avgResponseTime = responseTimes.length > 0 ? 
            responseTimes.reduce((a, b) => a + b, 0) / responseTimes.length : 0;
        
        const totalDataMB = successful.reduce((sum, r) => sum + (r.fileSize || 0), 0) / (1024 * 1024);
        const throughputMBps = totalDataMB / (totalTime / 1000);
        const uploadRate = successful.length / (totalTime / 1000);
        
        // Print results
        console.log(`\n${testName} - RESULTS:`);
        console.log(`==============================================`);
        console.log(`Total Time: ${totalTime}ms (${(totalTime/1000/60).toFixed(2)} minutes)`);
        console.log(`Total Uploads: ${TEST_CONFIG.totalUploads}`);
        console.log(`Successful: ${successful.length} (${(successful.length/TEST_CONFIG.totalUploads*100).toFixed(2)}%)`);
        console.log(`Failed: ${failed.length} (${(failed.length/TEST_CONFIG.totalUploads*100).toFixed(2)}%)`);
        console.log(`Upload Rate: ${uploadRate.toFixed(2)} files/second`);
        console.log(`Data Throughput: ${throughputMBps.toFixed(2)} MB/s`);
        console.log(`Total Data Uploaded: ${totalDataMB.toFixed(2)} MB`);
        console.log(`Average Response Time: ${avgResponseTime.toFixed(2)}ms`);
        
        if (failed.length > 0) {
            console.log(`\nFailed uploads sample:`);
            failed.slice(0, 3).forEach((result, index) => {
                console.log(`  ${index + 1}. Status: ${result.statusCode || 'N/A'}, Error: ${result.error || 'Unknown'}`);
            });
        }
        
        // Cleanup
        if (TEST_CONFIG.cleanupAfterTest) {
            this.fileGenerator.cleanup();
        }
        
        // Save results
        const results = {
            testName,
            timestamp: new Date().toISOString(),
            totalTime,
            totalUploads: TEST_CONFIG.totalUploads,
            successful: successful.length,
            failed: failed.length,
            successRate: ((successful.length / TEST_CONFIG.totalUploads) * 100).toFixed(2) + '%',
            uploadRate,
            dataThroughput: throughputMBps,
            avgResponseTime,
            totalDataMB,
            config: TEST_CONFIG,
            detailedResults: allResults // Include all individual upload results
        };

        const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
        const testType = process.argv.includes('--encrypted') ? 'encrypted' : 'unencrypted';
        const filename = `${testType}_upload_results_${timestamp}.json`;

        try {
            fs.writeFileSync(filename, JSON.stringify(results, null, 2));
            console.log(`\n✅ Detailed results saved to: ${filename}`);
        } catch (error) {
            console.error(`\n❌ Failed to save detailed results: ${error.message}`);
        }
        
        // Also save a summary file
        const summary = {
            testName,
            timestamp: new Date().toISOString(),
            totalUploads: TEST_CONFIG.totalUploads,
            successful: successful.length,
            failed: failed.length,
            successRate: results.successRate,
            uploadRate: uploadRate.toFixed(2),
            dataThroughput: throughputMBps.toFixed(2) + ' MB/s',
            avgResponseTime: avgResponseTime.toFixed(2) + 'ms',
            totalTime: totalTime + 'ms',
            totalDataMB: totalDataMB.toFixed(2)
        };
        
        const summaryFilename = `${testType}_upload_summary_${timestamp}.json`;
        try {
            fs.writeFileSync(summaryFilename, JSON.stringify(summary, null, 2));
            console.log(`✅ Summary saved to: ${summaryFilename}`);
        } catch (error) {
            console.error(`❌ Failed to save summary: ${error.message}`);
        }
        
        return results;
    }
}

// Server health check
async function checkServer() {
    return new Promise((resolve) => {
        const req = http.request({
            hostname: '192.168.50.84',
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

// Main execution
async function main() {
    console.log('Checking if Node.js server is running...');
    
    const serverRunning = await checkServer();
    if (!serverRunning) {
        console.error('Node.js server is not running on 192.168.50.84:3000');
        console.error('Please start your server with: npm start');
        process.exit(1);
    }
    
    console.log('Server is running');
    console.log(`All files will be uploaded to customer ID: ${TEST_CONFIG.customerId}`);
    console.log(`Total data: ${(TEST_CONFIG.totalUploads * TEST_CONFIG.fileSizeMB / 1024).toFixed(2)} GB\n`);
    
    const uploadTest = new SimpleUploadTest();
    
    if (process.argv.includes('--encrypted')) {
        console.log('Testing ENCRYPTED file system');
        await uploadTest.run('ENCRYPTED FILE UPLOAD TEST');
        
    } else if (process.argv.includes('--unencrypted')) {
        console.log('Testing UNENCRYPTED file system');
        await uploadTest.run('UNENCRYPTED FILE UPLOAD TEST');
        
    } else {
        console.log('Usage:');
        console.log('  node upload_performance_test.js --encrypted    (test encrypted file system)');
        console.log('  node upload_performance_test.js --unencrypted  (test unencrypted file system)');
    }
}

if (require.main === module) {
    main().catch(console.error);
}

module.exports = { SimpleUploadTest };