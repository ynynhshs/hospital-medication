const test = require('node:test');
const assert = require('node:assert/strict');
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'user-creation-test-secret';
process.env.TZ = 'Asia/Manila';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
process.env.MONGODB_DB_NAME = 'medilink_user_creation_test';

const request = require('supertest');
const app = require('../backend/src/app');
const User = require('../backend/src/models/User');
const AuditLog = require('../backend/src/models/AuditLog');
const { hashPassword, verifyPassword } = require('../backend/src/utils/password');
const { connectDatabase, stopDatabase } = require('../backend/src/config/database');

let medAdminAgent;
let nurseAgent;
let auditorAgent;

async function clearDatabase() {
  await User.deleteMany({});
  await AuditLog.deleteMany({});
}

async function createUser(overrides = {}) {
  const passwordHash = await hashPassword('ExistingSecure123!');
  return User.create({
    firstName: 'Existing',
    lastName: 'User',
    employeeId: `EMP-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    username: `user-${Date.now()}-${Math.random().toString(16).slice(2)}`,
    email: `user-${Date.now()}-${Math.random().toString(16).slice(2)}@example.test`,
    passwordHash,
    role: 'nurse',
    status: 'Active',
    ...overrides
  });
}

test.before(async () => {
  await connectDatabase();
  await clearDatabase();

  await createUser({
    firstName: 'Medication',
    lastName: 'Administrator',
    employeeId: 'MED-ADMIN-001',
    username: 'MedAdmin',
    email: 'medadmin@example.test',
    passwordHash: await hashPassword('admin123456789'),
    role: 'medication_admin'
  });

  medAdminAgent = request.agent(app);
  nurseAgent = request.agent(app);
  auditorAgent = request.agent(app);

  const adminLogin = await medAdminAgent.post('/api/v1/auth/login').send({ username: 'MedAdmin', password: 'admin123456789' });
  assert.equal(adminLogin.status, 200);

  const nurse = await createUser({ employeeId: 'NURSE-001', username: 'nurse-user', email: 'nurse-user@example.test' });
  const nurseLogin = await nurseAgent.post('/api/v1/auth/login').send({ username: nurse.username, password: 'ExistingSecure123!' });
  assert.equal(nurseLogin.status, 200);

  const auditor = await createUser({
    employeeId: 'AUDITOR-001',
    username: 'auditor-user',
    email: 'auditor-user@example.test',
    role: 'medication_auditor'
  });
  const auditorLogin = await auditorAgent.post('/api/v1/auth/login').send({ username: auditor.username, password: 'ExistingSecure123!' });
  assert.equal(auditorLogin.status, 200);
});

test.after(async () => {
  await clearDatabase();
  await stopDatabase();
  process.exit(0);
});

test('MedAdmin medication administrator can create users in existing users collection with RBAC role assignment', async () => {
  const page = await medAdminAgent.get('/pages/user-creation.html');
  assert.equal(page.status, 200);
  assert.match(page.text, /\/js\/user-creation\.js/);

  const session = await medAdminAgent.get('/api/v1/auth/me');
  assert.equal(session.body.data.user.username, 'MedAdmin');
  assert.equal(session.body.data.user.role, 'medication_admin');

  const response = await medAdminAgent.post('/api/v1/users').send({
    firstName: 'New',
    lastName: 'Nurse',
    employeeId: 'NEW-NURSE-001',
    username: 'new-nurse',
    email: 'New.Nurse@Example.test',
    password: 'SecurePassword123!',
    role: 'nurse'
  });
  assert.equal(response.status, 201);
  assert.equal(response.body.success, true);
  assert.equal(response.body.data.username, 'new-nurse');
  assert.equal(response.body.data.email, 'new.nurse@example.test');
  assert.equal(response.body.data.role, 'nurse');
  assert.equal(response.body.data.status, 'Active');
  assert.equal(response.body.data.passwordHash, undefined);
  assert.equal(response.body.data.password, undefined);

  const saved = await User.findOne({ username: 'new-nurse' }).select('+passwordHash').lean();
  assert.ok(saved);
  assert.equal(User.collection.name, 'users');
  assert.equal(saved.role, 'nurse');
  assert.equal(saved.status, 'Active');
  assert.notEqual(saved.passwordHash, 'SecurePassword123!');
  assert.equal(await verifyPassword('SecurePassword123!', saved.passwordHash), true);
  assert.ok(await AuditLog.exists({ action: 'USER_CREATED', username: 'MedAdmin', module: 'users' }));

  const createdLoginAgent = request.agent(app);
  const createdLogin = await createdLoginAgent.post('/api/v1/auth/login').send({
    username: 'new-nurse',
    password: 'SecurePassword123!'
  });
  assert.equal(createdLogin.status, 200);
});

test('medication admins can create medication administrators but invalid roles are rejected', async () => {
  const createAdmin = await medAdminAgent.post('/api/v1/users').send({
    firstName: 'Second',
    lastName: 'Admin',
    employeeId: 'NEW-ADMIN-002',
    username: 'new-admin',
    email: 'new-admin@example.test',
    password: 'SecurePassword123!',
    role: 'medication_admin'
  });
  assert.equal(createAdmin.status, 201);
  assert.equal(createAdmin.body.data.role, 'medication_admin');

  const invalidRole = await medAdminAgent.post('/api/v1/users').send({
    firstName: 'Invalid',
    lastName: 'Role',
    employeeId: 'INVALID-ROLE-001',
    username: 'invalid-role',
    email: 'invalid-role@example.test',
    password: 'SecurePassword123!',
    role: 'superuser'
  });
  assert.equal(invalidRole.status, 400);
});

test('duplicate employee IDs, usernames, emails, and malformed users are rejected', async () => {
  const base = {
    firstName: 'Duplicate',
    lastName: 'User',
    employeeId: 'DUP-001',
    username: 'duplicate-user',
    email: 'duplicate@example.test',
    password: 'SecurePassword123!',
    role: 'nurse'
  };
  assert.equal((await medAdminAgent.post('/api/v1/users').send(base)).status, 201);

  const duplicateEmployeeId = await medAdminAgent.post('/api/v1/users').send({
    ...base,
    username: 'duplicate-user-2',
    email: 'duplicate-2@example.test'
  });
  assert.equal(duplicateEmployeeId.status, 409);

  const duplicateUsername = await medAdminAgent.post('/api/v1/users').send({
    ...base,
    employeeId: 'DUP-002',
    email: 'duplicate-3@example.test'
  });
  assert.equal(duplicateUsername.status, 409);

  const duplicateEmail = await medAdminAgent.post('/api/v1/users').send({
    ...base,
    employeeId: 'DUP-003',
    username: 'duplicate-user-3'
  });
  assert.equal(duplicateEmail.status, 409);

  const invalid = await medAdminAgent.post('/api/v1/users').send({ username: 'bad' });
  assert.equal(invalid.status, 400);

  const shortPassword = await medAdminAgent.post('/api/v1/users').send({
    ...base,
    employeeId: 'DUP-004',
    username: 'short-password',
    email: 'short-password@example.test',
    password: 'short'
  });
  assert.equal(shortPassword.status, 400);
});

test('only medication administrators can create users; other roles are denied', async () => {
  const payload = {
    firstName: 'Forbidden',
    lastName: 'User',
    employeeId: 'FORBIDDEN-001',
    username: 'forbidden-user',
    email: 'forbidden@example.test',
    password: 'SecurePassword123!',
    role: 'nurse'
  };

  const unauthenticated = await request(app).post('/api/v1/users').send(payload);
  assert.equal(unauthenticated.status, 401);

  const nurseResponse = await nurseAgent.post('/api/v1/users').send(payload);
  assert.equal(nurseResponse.status, 403);

  const auditorResponse = await auditorAgent.post('/api/v1/users').send({
    ...payload,
    employeeId: 'FORBIDDEN-002',
    username: 'forbidden-user-2',
    email: 'forbidden-2@example.test'
  });
  assert.equal(auditorResponse.status, 403);

  assert.equal(await User.exists({ username: 'forbidden-user' }), null);
});
