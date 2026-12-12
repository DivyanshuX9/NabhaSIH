const DEFAULT_MONGODB_URI = 'mongodb://127.0.0.1:27017/nabha-health';
const DEV_JWT_SECRET = 'nabha-dev-jwt-secret-change-in-production';

function getMongoUri() {
  return process.env.MONGODB_URI || DEFAULT_MONGODB_URI;
}

function getJwtSecret() {
  if (process.env.JWT_SECRET) {
    return process.env.JWT_SECRET;
  }
  if (process.env.NODE_ENV !== 'production') {
    return DEV_JWT_SECRET;
  }
  throw new Error('JWT_SECRET environment variable must be set in production');
}

function getAiServiceUrl() {
  return (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8001').replace(/\/+$/, '');
}

function getAiRequestTimeoutMs() {
  const parsed = Number(process.env.AI_REQUEST_TIMEOUT_MS);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 20000;
}

module.exports = {
  DEFAULT_MONGODB_URI,
  getMongoUri,
  getJwtSecret,
  getAiServiceUrl,
  getAiRequestTimeoutMs
};
