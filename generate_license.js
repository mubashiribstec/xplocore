const crypto = require('crypto');

// Internal secret for signing activation keys.
// MUST match LICENSE_SECRET in server.js (same env var, same default).
// In production, set LICENSE_SECRET in the environment for both processes.
const LICENSE_SECRET = process.env.LICENSE_SECRET || 'smartstock_enterprise_master_key_2025';

// Helper to generate signature
const generateSignature = (payload) => crypto.createHmac('sha256', LICENSE_SECRET).update(payload).digest('hex');

const generateLicense = (systemId) => {
  if (!systemId) {
    console.error('Error: System ID is required.');
    console.log('Usage: node generate_license.js <SYSTEM_ID>');
    process.exit(1);
  }

  // Create payload
  // Setting expiry to 5 years from now for convenience
  const expiryDate = new Date();
  expiryDate.setFullYear(expiryDate.getFullYear() + 5);
  
  const payload = {
    expiry: expiryDate.toISOString().split('T')[0], // YYYY-MM-DD
    sid: systemId
  };

  const payloadJson = JSON.stringify(payload);
  const payloadBase64 = Buffer.from(payloadJson).toString('base64');
  const signature = generateSignature(payloadJson);

  const licenseKey = `${payloadBase64}.${signature}`;

  console.log('\n--- License Generated Successfully ---');
  console.log(`System ID: ${systemId}`);
  console.log(`Expiry:    ${payload.expiry}`);
  console.log(`\nLicense Key:\n${licenseKey}\n`);
  console.log('Copy the above License Key and paste it into the application activation screen.');
};

// Get System ID from command line arguments
const args = process.argv.slice(2);
const systemId = args[0];

generateLicense(systemId);
