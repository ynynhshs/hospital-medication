const test = require('node:test');
const assert = require('node:assert/strict');
process.env.NODE_ENV = 'test';
process.env.SESSION_SECRET = 'patient-medication-permission-test-secret';
process.env.TZ = 'Asia/Manila';
process.env.MONGODB_URI = 'mongodb://127.0.0.1:27017';
process.env.MONGODB_DB_NAME = 'medilink_patient_medication_permission_test';

const request = require('supertest');
const app = require('../backend/src/app');
const User = require('../backend/src/models/User');
const Patient = require('../backend/src/models/Patient');
const MedicationOrder = require('../backend/src/models/MedicationOrder');
const MedicationSchedule = require('../backend/src/models/MedicationSchedule');
const MedicationAdministration = require('../backend/src/models/MedicationAdministration');
const MedicationException = require('../backend/src/models/MedicationException');
const AuditLog = require('../backend/src/models/AuditLog');
const { hashPassword } = require('../backend/src/utils/password');
const { connectDatabase, stopDatabase } = require('../backend/src/config/database');

let agent;

async function clearDatabase() {
  await User.deleteMany({});
  await Patient.deleteMany({});
  await MedicationOrder.deleteMany({});
  await MedicationSchedule.deleteMany({});
  await MedicationAdministration.deleteMany({});
  await MedicationException.deleteMany({});
  await AuditLog.deleteMany({});
}

test.before(async () => {
  await connectDatabase();
  await clearDatabase();

  const passwordHash = await hashPassword('SecureTest123!');
  await User.create({
    firstName: 'Medication',
    lastName: 'Admin',
    employeeId: 'MED-PERMISSION-ADMIN',
    username: 'medication-permission-admin',
    email: 'medication-permission-admin@example.test',
    passwordHash,
    role: 'medication_admin',
    Status: 'Active'
  });
  await Patient.create({
    patientId: 'P-1001',
    firstName: 'Maria',
    lastName: 'Dela Cruz',
    birthDate: new Date('1990-01-15'),
    sex: 'Female',
    civilStatus: 'Single',
    address: 'Manila',
    city: 'Manila',
    email: 'patient-medication@example.test'
  });

  agent = request.agent(app);
  const login = await agent.post('/api/v1/auth/login').send({
    username: 'medication-permission-admin',
    password: 'SecureTest123!'
  });
  assert.equal(login.status, 200);
});

test.after(async () => {
  await clearDatabase();
  await stopDatabase();
  process.exit(0);
});

async function createVerifiedPrnOrder({ medicationName, route = 'Oral', prescribedDose = '500', patientId = 'P-1001' }) {
  const created = await agent.post('/api/v1/medication-orders').send({
    patientId,
    medicationName,
    prescribedDose,
    doseUnit: 'mg',
    route,
    frequency: 'PRN',
    prnIndicator: true,
    prnIndication: 'As needed',
    startDate: new Date(Date.now() - 60 * 60 * 1000).toISOString()
  });
  assert.equal(created.status, 201);
  const orderId = created.body.data._id;
  const verified = await agent.post(`/api/v1/medication-orders/${orderId}/verify`);
  assert.equal(verified.status, 200);
  return verified.body.data;
}

function administrationPayload(order, overrides = {}) {
  return {
    orderId: order._id,
    patientId: order.patientId,
    medicationName: order.medicationName,
    prescribedDose: order.prescribedDose,
    actualDose: order.prescribedDose,
    doseUnit: order.doseUnit || 'mg',
    route: order.route,
    status: 'Administered',
    ...overrides
  };
}

test('per-patient medication permission tracks allowed, inject, take, scheduled time, and dosage in mg', async () => {
  const page = await agent.get('/pages/patient-medication-permissions.html');
  assert.equal(page.status, 200);
  assert.match(page.text, /\/js\/patient-medication-permissions\.js/);

  const scheduledDateTime = new Date('2026-12-08T01:00:00.000Z').toISOString();
  const created = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Paracetamol',
    allowed: true,
    canInject: false,
    canTake: true,
    scheduledDateTime,
    dosageMg: 500,
    route: 'Oral',
    notes: 'Patient can take 500 mg orally at the scheduled time.'
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.patientId, 'P-1001');
  assert.equal(created.body.data.patientName, 'Maria Dela Cruz');
  assert.equal(created.body.data.medicationName, 'Paracetamol');
  assert.equal(created.body.data.allowed, true);
  assert.equal(created.body.data.canInject, false);
  assert.equal(created.body.data.canTake, true);
  assert.equal(new Date(created.body.data.scheduledDateTime).toISOString(), scheduledDateTime);
  assert.equal(created.body.data.dosageMg, 500);

  const permissionId = created.body.data._id;
  const patient = await Patient.findOne({ patientId: 'P-1001' }).lean();
  assert.equal(patient.medicationPermissions.length, 1);
  assert.equal(patient.medicationPermissions[0].dosageMg, 500);
  assert.equal(patient.medicationPermissions[0].canTake, true);
  assert.ok(await AuditLog.exists({ action: 'PATIENT_MEDICATION_PERMISSION_CREATED' }));

  const list = await agent.get('/api/v1/patient-medication-permissions').query({ patientId: 'P-1001' });
  assert.equal(list.status, 200);
  assert.equal(list.body.data.length, 1);
  assert.equal(list.body.data[0]._id, permissionId);

  const patientPermissions = await agent.get('/api/v1/patient-medication-permissions/patient/P-1001');
  assert.equal(patientPermissions.status, 200);
  assert.equal(patientPermissions.body.data[0].dosageMg, 500);

  const patientDetails = await agent.get('/api/v1/patients/P-1001/medications');
  assert.equal(patientDetails.status, 200);
  assert.equal(patientDetails.body.data.medicationPermissions[0].medicationName, 'Paracetamol');

  const updated = await agent.put(`/api/v1/patient-medication-permissions/${permissionId}`).send({
    allowed: true,
    canInject: true,
    canTake: true,
    dosageMg: 250,
    scheduledDateTime
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.dosageMg, 250);
  assert.equal(updated.body.data.canInject, true);
  assert.ok(await AuditLog.exists({ action: 'PATIENT_MEDICATION_PERMISSION_UPDATED' }));
});

test('permission records can be removed from an existing patient without removing the patient', async () => {
  const created = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Temporary Medicine',
    allowed: true,
    canTake: true,
    dosageMg: 100
  });
  assert.equal(created.status, 201);

  const removed = await agent.delete(`/api/v1/patient-medication-permissions/${created.body.data._id}`);
  assert.equal(removed.status, 200);

  const patient = await Patient.findOne({ patientId: 'P-1001' }).lean();
  assert.ok(patient);
  assert.equal((patient.medicationPermissions || []).some((permission) => permission._id.toString() === created.body.data._id), false);
  assert.ok(await AuditLog.exists({ action: 'PATIENT_MEDICATION_PERMISSION_DELETED' }));
});

test('permission records require a known patient and valid mg dosage', async () => {
  const unknownPatient = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-9999',
    medicationName: 'Paracetamol',
    allowed: true,
    dosageMg: 500
  });
  assert.equal(unknownPatient.status, 404);

  const negativeDosage = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Paracetamol',
    allowed: true,
    dosageMg: -1
  });
  assert.equal(negativeDosage.status, 400);

  const nonNumericDosage = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Paracetamol',
    allowed: true,
    dosageMg: 'not-a-number'
  });
  assert.equal(nonNumericDosage.status, 400);
});

test('scheduled doses carry per-patient scheduled time and numeric mg dosage', async () => {
  const startDate = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const created = await agent.post('/api/v1/medication-orders').send({
    patientId: 'P-1001',
    medicationName: 'Amoxicillin',
    prescribedDose: '500',
    doseUnit: 'mg',
    route: 'Oral',
    frequency: 'Daily',
    startDate
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.data.dosageMg, 500);

  const orderId = created.body.data._id;
  await agent.post(`/api/v1/medication-orders/${orderId}/verify`);
  const generated = await agent.post('/api/v1/medication-schedules/generate');
  assert.equal(generated.status, 201);

  const schedules = await MedicationSchedule.find({ orderId, patientId: 'P-1001' }).sort({ scheduledDateTime: 1 }).lean();
  assert.ok(schedules.length > 0);
  assert.equal(schedules[0].medicationName, 'Amoxicillin');
  assert.equal(schedules[0].dosageMg, 500);
  assert.equal(schedules[0].doseUnit, 'mg');
  assert.ok(schedules[0].scheduledDateTime);

  const schedule = schedules[0];
  const recorded = await agent.post('/api/v1/medication-administration/record').send({
    orderId,
    scheduleId: schedule._id,
    patientId: 'P-1001',
    medicationName: 'Amoxicillin',
    prescribedDose: '500',
    actualDose: '500',
    doseUnit: 'mg',
    route: 'Oral',
    status: 'Administered'
  });
  assert.equal(recorded.status, 201);
  assert.equal(recorded.body.data.dosageMg, 500);
  assert.equal(new Date(recorded.body.data.scheduledDateTime).toISOString(), new Date(schedule.scheduledDateTime).toISOString());
});

test('a patient marked not allowed cannot receive scheduled medication', async () => {
  const order = await createVerifiedPrnOrder({ medicationName: 'Clindamycin' });
  const permission = await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Clindamycin',
    allowed: false,
    canTake: true,
    canInject: true,
    dosageMg: order.dosageMg || 500
  });
  assert.equal(permission.status, 201);

  const response = await agent.post('/api/v1/medication-administration/record').send(administrationPayload(order));
  assert.equal(response.status, 403);
  assert.match(response.body.message, /not permitted/i);
});

test('patient inject and take permissions are checked per medication route', async () => {
  const injectOrder = await createVerifiedPrnOrder({ medicationName: 'Insulin', route: 'Intramuscular', prescribedDose: '10' });
  await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Insulin',
    allowed: true,
    canInject: false,
    canTake: true,
    dosageMg: 10
  });

  const injectResponse = await agent.post('/api/v1/medication-administration/record').send(administrationPayload(injectOrder));
  assert.equal(injectResponse.status, 403);
  assert.match(injectResponse.body.message, /inject/i);

  const takeOrder = await createVerifiedPrnOrder({ medicationName: 'Morphine', route: 'Oral' });
  await agent.post('/api/v1/patient-medication-permissions').send({
    patientId: 'P-1001',
    medicationName: 'Morphine',
    allowed: true,
    canInject: true,
    canTake: false,
    dosageMg: 500
  });

  const takeResponse = await agent.post('/api/v1/medication-administration/record').send(administrationPayload(takeOrder));
  assert.equal(takeResponse.status, 403);
  assert.match(takeResponse.body.message, /take/i);
});
