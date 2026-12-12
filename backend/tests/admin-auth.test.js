const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');
const { app } = require('../server');
const User = require('../models/User');
const {
  ensureDbConnected,
  startExpressTestServer,
  closeServer,
  createTestUser
} = require('./testHelpers');

describe('Admin, Auth & Server Wiring', () => {
  let apiServer;
  let apiBaseUrl;
  const createdUserIds = [];

  let adminUser;
  let patientUser;
  let targetPharmacist;

  before(async () => {
    await ensureDbConnected();
    const started = await startExpressTestServer(app);
    apiServer = started.server;
    apiBaseUrl = started.baseUrl;

    adminUser = await createTestUser({ role: 'admin' });
    patientUser = await createTestUser({ role: 'patient' });
    targetPharmacist = await createTestUser({
      role: 'pharmacist',
      selectedPharmacy: '3',
      isVerified: false
    });
    createdUserIds.push(adminUser.user._id, patientUser.user._id, targetPharmacist.user._id);
  });

  after(async () => {
    await User.deleteMany({ _id: { $in: createdUserIds } });
    await closeServer(apiServer);
    await mongoose.disconnect();
  });

  it('server.js attaches Socket.IO instance via app.set("io", io)', () => {
    const io = app.get('io');
    assert.ok(io, 'Expected app.get("io") to be set');
    assert.equal(typeof io.to, 'function');
  });

  it('auth /register, /login, and /me return _id alongside id and include selectedPharmacy', async () => {
    const uniqueSuffix = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
    const phone = `98${uniqueSuffix.slice(-8).padStart(8, '0')}`;

    const regRes = await fetch(`${apiBaseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        firstName: 'Pharm',
        lastName: 'Tester',
        phone,
        email: `pharm_${uniqueSuffix}@nabha.test`,
        password: 'password123',
        role: 'pharmacist',
        village: 'nabha',
        selectedPharmacy: '7',
        license: `LIC_${uniqueSuffix}`
      })
    });
    assert.equal(regRes.status, 201);
    const regJson = await regRes.json();
    createdUserIds.push(regJson.user._id);
    assert.ok(regJson.user._id);
    assert.equal(regJson.user._id, regJson.user.id);
    assert.equal(regJson.user.selectedPharmacy, '7');

    const loginRes = await fetch(`${apiBaseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contact: phone,
        password: 'password123',
        role: 'pharmacist'
      })
    });
    assert.equal(loginRes.status, 200);
    const loginJson = await loginRes.json();
    assert.equal(loginJson.user._id, regJson.user._id);
    assert.equal(loginJson.user.id, regJson.user._id);
    assert.equal(loginJson.user.selectedPharmacy, '7');

    const meRes = await fetch(`${apiBaseUrl}/api/auth/me`, {
      headers: { Authorization: `Bearer ${loginJson.token}` }
    });
    assert.equal(meRes.status, 200);
    const meJson = await meRes.json();
    assert.equal(meJson.user._id, regJson.user._id);
    assert.equal(meJson.user.selectedPharmacy, '7');
  });

  it('GET /api/users/admin/dashboard enforces admin role and returns users + stats', async () => {
    const patientRes = await fetch(`${apiBaseUrl}/api/users/admin/dashboard`, {
      headers: { Authorization: `Bearer ${patientUser.token}` }
    });
    assert.equal(patientRes.status, 403);

    const adminRes = await fetch(`${apiBaseUrl}/api/users/admin/dashboard`, {
      headers: { Authorization: `Bearer ${adminUser.token}` }
    });
    assert.equal(adminRes.status, 200);
    const data = await adminRes.json();
    assert.ok(Array.isArray(data.users));
    assert.equal(typeof data.stats.total, 'number');
    assert.equal(typeof data.stats.patients, 'number');
    assert.equal(typeof data.stats.doctors, 'number');
    assert.equal(typeof data.stats.pharmacists, 'number');
    assert.equal(typeof data.stats.verified, 'number');
    assert.equal(typeof data.stats.unverified, 'number');
  });

  it('PATCH /api/users/:id/verify honors boolean req.body.isVerified', async () => {
    const verifyRes = await fetch(`${apiBaseUrl}/api/users/${targetPharmacist.user._id}/verify`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.token}`
      },
      body: JSON.stringify({ isVerified: true })
    });
    assert.equal(verifyRes.status, 200);
    const verifiedJson = await verifyRes.json();
    assert.equal(verifiedJson.user.isVerified, true);

    const unverifyRes = await fetch(`${apiBaseUrl}/api/users/${targetPharmacist.user._id}/verify`, {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${adminUser.token}`
      },
      body: JSON.stringify({ isVerified: false })
    });
    assert.equal(unverifyRes.status, 200);
    const unverifiedJson = await unverifyRes.json();
    assert.equal(unverifiedJson.user.isVerified, false);
  });

  it('DELETE /api/users/admin/:id prevents self-delete and deletes target user', async () => {
    const selfDeleteRes = await fetch(`${apiBaseUrl}/api/users/admin/${adminUser.user._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminUser.token}` }
    });
    assert.equal(selfDeleteRes.status, 400);

    const deleteRes = await fetch(`${apiBaseUrl}/api/users/admin/${targetPharmacist.user._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminUser.token}` }
    });
    assert.equal(deleteRes.status, 200);
    const deleteJson = await deleteRes.json();
    assert.equal(deleteJson.success, true);

    const secondDeleteRes = await fetch(`${apiBaseUrl}/api/users/admin/${targetPharmacist.user._id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminUser.token}` }
    });
    assert.equal(secondDeleteRes.status, 404);
  });
});
