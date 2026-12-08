const express = require('express');
const z = require('zod');
const mongoose = require('mongoose');
const Patient = require('../../models/Patient');
const { requireAuth, requireRole } = require('../../middleware/auth.middleware');
const { recordAudit } = require('../../lib/audit');

const router = express.Router();
const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'A valid permission ID is required.');
const objectIdFieldSchema = z.string().regex(/^[a-f\d]{24}$/i, 'A valid medication catalog ID is required.');
const writeRoles = ['nurse', 'prescriber', 'pharmacist', 'medication_admin'];

const dosageMgSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.number().min(0).optional().nullable()
);
const scheduledDateTimeSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  z.coerce.date().optional().nullable()
);
const medicationCatalogIdSchema = z.preprocess(
  (value) => (value === '' ? null : value),
  objectIdFieldSchema.optional().nullable()
);

const permissionSchema = z.object({
  patientId: z.string().trim().min(1),
  medicationName: z.string().trim().min(1),
  medicationCatalogId: medicationCatalogIdSchema,
  allowed: z.boolean().default(false),
  canInject: z.boolean().default(false),
  canTake: z.boolean().default(false),
  scheduledDateTime: scheduledDateTimeSchema,
  dosageMg: dosageMgSchema,
  route: z.string().trim().optional().default(''),
  notes: z.string().trim().optional().default('')
}).strict();

const permissionUpdateSchema = z.object({
  medicationName: z.string().trim().min(1).optional(),
  medicationCatalogId: medicationCatalogIdSchema,
  allowed: z.boolean().optional(),
  canInject: z.boolean().optional(),
  canTake: z.boolean().optional(),
  scheduledDateTime: scheduledDateTimeSchema,
  dosageMg: dosageMgSchema,
  route: z.string().trim().optional(),
  notes: z.string().trim().optional()
}).strict().refine((payload) => Object.keys(payload).length > 0, { message: 'At least one field is required.' });

function validatePermissionId(req, res, next) {
  if (!objectIdSchema.safeParse(req.params.id).success) {
    return res.status(400).json({ success: false, message: 'A valid permission ID is required.' });
  }
  next();
}

function patientNameFor(patient) {
  return [patient.firstName, patient.lastName].filter(Boolean).join(' ');
}

function permissionId(permission) {
  return permission._id ? permission._id.toString() : permission.id ? permission.id.toString() : '';
}

function serializePermission(patient, permission) {
  const source = permission.toObject ? permission.toObject() : { ...permission };
  const id = permissionId(source);
  return {
    _id: id,
    id,
    patientId: patient.patientId,
    patientName: patientNameFor(patient),
    medicationName: source.medicationName || '',
    medicationCatalogId: source.medicationCatalogId || null,
    allowed: source.allowed === true,
    canInject: source.canInject === true,
    canTake: source.canTake === true,
    scheduledDateTime: source.scheduledDateTime || null,
    dosageMg: source.dosageMg == null ? null : source.dosageMg,
    route: source.route || '',
    notes: source.notes || '',
    createdAt: source.createdAt || null,
    updatedAt: source.updatedAt || null
  };
}

function zodErrorResponse(res, error, message) {
  return res.status(400).json({
    success: false,
    message,
    errors: error.issues.map(({ path, message: issueMessage }) => ({ path, message: issueMessage }))
  });
}

function sortPermissions(permissions) {
  return permissions.sort((first, second) => {
    const firstTime = first.scheduledDateTime ? new Date(first.scheduledDateTime).getTime() : Number.MAX_SAFE_INTEGER;
    const secondTime = second.scheduledDateTime ? new Date(second.scheduledDateTime).getTime() : Number.MAX_SAFE_INTEGER;
    return firstTime - secondTime;
  });
}

async function findPermissionPatient(permissionRecordId) {
  return Patient.findOne({ 'medicationPermissions._id': permissionRecordId });
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const patientFilter = {};
    if (req.query.patientId) patientFilter.patientId = String(req.query.patientId).trim();

    const patients = await Patient.find(patientFilter).lean();
    let permissions = patients.flatMap((patient) => {
      return (patient.medicationPermissions || []).map((permission) => serializePermission(patient, permission));
    });

    if (req.query.medicationName) {
      const medicationName = String(req.query.medicationName).trim().toLowerCase();
      permissions = permissions.filter((permission) => permission.medicationName.toLowerCase() === medicationName);
    }
    if (req.query.allowed === 'true') permissions = permissions.filter((permission) => permission.allowed === true);
    if (req.query.allowed === 'false') permissions = permissions.filter((permission) => permission.allowed === false);

    res.json({ success: true, data: sortPermissions(permissions) });
  } catch (error) {
    next(error);
  }
});

router.get('/patient/:patientId', requireAuth, async (req, res, next) => {
  try {
    const patientId = String(req.params.patientId || '').trim();
    if (!patientId) return res.status(400).json({ success: false, message: 'A patient ID is required.' });
    const patient = await Patient.findOne({ patientId }).lean();
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found.' });
    const permissions = (patient.medicationPermissions || []).map((permission) => serializePermission(patient, permission));
    res.json({ success: true, data: sortPermissions(permissions) });
  } catch (error) {
    next(error);
  }
});

router.get('/:id', requireAuth, validatePermissionId, async (req, res, next) => {
  try {
    const patient = await findPermissionPatient(req.params.id);
    if (!patient) return res.status(404).json({ success: false, message: 'Medication permission not found.' });
    const permission = patient.medicationPermissions.id(req.params.id);
    if (!permission) return res.status(404).json({ success: false, message: 'Medication permission not found.' });
    res.json({ success: true, data: serializePermission(patient, permission) });
  } catch (error) {
    next(error);
  }
});

router.post('/', requireAuth, requireRole(writeRoles), async (req, res, next) => {
  try {
    const parsed = permissionSchema.safeParse(req.body);
    if (!parsed.success) return zodErrorResponse(res, parsed.error, 'Invalid patient medication permission.');

    const payload = parsed.data;
    const patient = await Patient.findOne({ patientId: payload.patientId });
    if (!patient) return res.status(404).json({ success: false, message: 'Patient not found.' });

    const permissionRecord = {
      _id: new mongoose.Types.ObjectId(),
      medicationName: payload.medicationName,
      medicationCatalogId: payload.medicationCatalogId || null,
      allowed: payload.allowed,
      canInject: payload.canInject,
      canTake: payload.canTake,
      scheduledDateTime: payload.scheduledDateTime || null,
      dosageMg: payload.dosageMg == null ? null : payload.dosageMg,
      route: payload.route || '',
      notes: payload.notes || ''
    };

    await Patient.updateOne(
      { patientId: payload.patientId },
      { $push: { medicationPermissions: permissionRecord } }
    );

    await recordAudit({
      username: req.session.user.username,
      role: req.session.user.role,
      action: 'PATIENT_MEDICATION_PERMISSION_CREATED',
      module: 'patient-medication-permissions',
      details: `Recorded medication permission for ${patient.patientId}`,
      req
    });

    res.status(201).json({ success: true, data: serializePermission(patient, permissionRecord) });
  } catch (error) {
    next(error);
  }
});

router.put('/:id', requireAuth, requireRole(writeRoles), validatePermissionId, async (req, res, next) => {
  try {
    const parsed = permissionUpdateSchema.safeParse(req.body);
    if (!parsed.success) return zodErrorResponse(res, parsed.error, 'Invalid patient medication permission update.');

    const payload = parsed.data;
    const patient = await findPermissionPatient(req.params.id);
    if (!patient) return res.status(404).json({ success: false, message: 'Medication permission not found.' });
    const existing = patient.medicationPermissions.id(req.params.id);
    if (!existing) return res.status(404).json({ success: false, message: 'Medication permission not found.' });

    const setFields = {};
    for (const key of [
      'medicationName',
      'medicationCatalogId',
      'allowed',
      'canInject',
      'canTake',
      'scheduledDateTime',
      'dosageMg',
      'route',
      'notes'
    ]) {
      if (payload[key] === undefined) continue;
      setFields[`medicationPermissions.$.${key}`] = key === 'medicationCatalogId' && payload[key] === '' ? null : payload[key];
    }
    if (Object.keys(setFields).length === 0) {
      return res.status(400).json({ success: false, message: 'At least one field is required.' });
    }

    await Patient.updateOne(
      { patientId: patient.patientId, 'medicationPermissions._id': req.params.id },
      { $set: setFields }
    );

    const updatedPatient = await findPermissionPatient(req.params.id);
    const permission = updatedPatient.medicationPermissions.id(req.params.id);

    await recordAudit({
      username: req.session.user.username,
      role: req.session.user.role,
      action: 'PATIENT_MEDICATION_PERMISSION_UPDATED',
      module: 'patient-medication-permissions',
      details: `Updated medication permission for ${patient.patientId}`,
      req
    });

    res.json({ success: true, data: serializePermission(updatedPatient, permission) });
  } catch (error) {
    next(error);
  }
});

router.delete('/:id', requireAuth, requireRole(['medication_admin', 'pharmacist']), validatePermissionId, async (req, res, next) => {
  try {
    const patient = await findPermissionPatient(req.params.id);
    if (!patient) return res.status(404).json({ success: false, message: 'Medication permission not found.' });
    const permission = patient.medicationPermissions.id(req.params.id);
    if (!permission) return res.status(404).json({ success: false, message: 'Medication permission not found.' });

    const serialized = serializePermission(patient, permission);
    await Patient.updateOne(
      { patientId: patient.patientId },
      { $pull: { medicationPermissions: { _id: req.params.id } } }
    );

    await recordAudit({
      username: req.session.user.username,
      role: req.session.user.role,
      action: 'PATIENT_MEDICATION_PERMISSION_DELETED',
      module: 'patient-medication-permissions',
      details: `Deleted medication permission for ${patient.patientId}`,
      req
    });

    res.json({ success: true, data: serialized });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
