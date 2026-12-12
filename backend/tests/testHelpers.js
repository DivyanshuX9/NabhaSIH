const http = require('http');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const User = require('../models/User');
const { getMongoUri, getJwtSecret } = require('../config/env');

async function ensureDbConnected() {
  if (mongoose.connection.readyState !== 1) {
    await mongoose.connect(getMongoUri());
  }
}

function startExpressTestServer(app) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(app);
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({
        server: srv,
        baseUrl: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

function startMockServer(handler) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const chunk of req) {
        chunks.push(chunk);
      }
      const rawBody = Buffer.concat(chunks).toString('utf8');
      let body = null;
      if (rawBody) {
        try {
          body = JSON.parse(rawBody);
        } catch {
          body = rawBody;
        }
      }
      await handler(req, res, body);
    });
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      resolve({
        server: srv,
        baseUrl: `http://127.0.0.1:${addr.port}`
      });
    });
  });
}

function closeServer(srv) {
  return new Promise((resolve) => {
    if (!srv) return resolve();
    srv.close(() => resolve());
  });
}

async function createTestUser(overrides = {}) {
  const uniqueSuffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const role = overrides.role || 'patient';
  const base = {
    firstName: 'Test',
    lastName: `${role}_${uniqueSuffix}`,
    phone: `9${uniqueSuffix.slice(-9).padStart(9, '0')}`,
    email: `test_${role}_${uniqueSuffix}@nabha.test`,
    password: 'password123',
    role,
    village: 'nabha',
    isVerified: true
  };

  if (role === 'patient') {
    base.age = 34;
    base.gender = 'male';
  } else if (role === 'doctor') {
    base.license = `LIC_${uniqueSuffix}`;
    base.specialization = 'General Medicine';
    base.hospital = 'Nabha Civil Hospital';
    base.availableDays = ['Monday', 'Wednesday'];
    base.consultationFee = 200;
  } else if (role === 'pharmacist') {
    base.selectedPharmacy = overrides.selectedPharmacy || '1';
    base.license = `PH_${uniqueSuffix}`;
  }

  const user = new User({ ...base, ...overrides });
  await user.save();
  const token = jwt.sign({ userId: user._id }, getJwtSecret(), { expiresIn: '1d' });
  return { user, token };
}

module.exports = {
  ensureDbConnected,
  startExpressTestServer,
  startMockServer,
  closeServer,
  createTestUser
};
