// Runs before every test file (jest `setupFiles`), before any app module is imported.
// dotenv does not override variables that are already set, so these test values
// win over .env: tests never use the real database, SMTP server or Stripe account.
process.env.NODE_ENV = 'test';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/never-used-in-tests';
process.env.ACCESS_TOKEN_SECRET = 'test-access-secret';
process.env.REFRESH_TOKEN_SECRET = 'test-refresh-secret';
process.env.ACCESS_TOKEN_EXPIRES = '15m';
process.env.REFRESH_TOKEN_EXPIRES = '1d';
process.env.EMAIL_HOST = '127.0.0.1';
process.env.EMAIL_PORT = '1';
process.env.EMAIL_ADDRESS = 'test@example.com';
process.env.EMAIL_PASS = 'test';
process.env.STRIPE_SECRET_KEY = 'sk_test_dummy';
process.env.STRIPE_WEBHOOK_SECRET = 'whsec_dummy';
process.env.CLOUDINARY_CLOUD_NAME = 'test';
process.env.CLOUDINARY_API_KEY = 'test';
process.env.CLOUDINARY_API_SECRET = 'test';
process.env.GOOGLE_CLIENT_ID = 'test-google-client';
process.env.GOOGLE_CLIENT_SECRECT = 'test-google-secret';
process.env.SERVER_URL = 'http://localhost:5000';
process.env.FRONTEND_URL = 'http://localhost:3000';
