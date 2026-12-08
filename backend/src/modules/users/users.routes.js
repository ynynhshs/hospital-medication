const express = require('express');
const z = require('zod');
const User = require('../../models/User');
const { requireAuth, requireRole } = require('../../middleware/auth.middleware');
const { recordAudit } = require('../../lib/audit');
const { hashPassword } = require('../../utils/password');

const router = express.Router();

const supportedRoles = ['nurse', 'prescriber', 'pharmacist', 'medication_admin', 'medication_auditor'];

const createUserSchema = z.object({
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  employeeId: z.string().trim().min(1).max(100),
  username: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(12).max(256),
  role: z.enum(supportedRoles)
}).strict();

function serializeUser(user) {
  return {
    _id: user._id.toString(),
    id: user._id.toString(),
    firstName: user.firstName,
    lastName: user.lastName,
    employeeId: user.employeeId,
    username: user.username,
    email: user.email,
    role: user.role,
    status: user.status || user.Status || 'Active'
  };
}

function zodErrorResponse(res, error) {
  return res.status(400).json({
    success: false,
    message: 'Invalid user creation request.',
    errors: error.issues.map(({ path, message }) => ({ path, message }))
  });
}

router.post('/', requireAuth, requireRole(['medication_admin']), async (req, res, next) => {
  try {
    const parsed = createUserSchema.safeParse(req.body);
    if (!parsed.success) return zodErrorResponse(res, parsed.error);

    const payload = parsed.data;
    const existingUser = await User.findOne({
      $or: [
        { employeeId: payload.employeeId },
        { username: payload.username },
        { email: payload.email }
      ]
    }).select('_id').lean();
    if (existingUser) {
      return res.status(409).json({
        success: false,
        message: 'An account already uses that employee ID, username, or email.'
      });
    }

    const created = await User.create({
      firstName: payload.firstName,
      lastName: payload.lastName,
      employeeId: payload.employeeId,
      username: payload.username,
      email: payload.email,
      passwordHash: await hashPassword(payload.password),
      role: payload.role,
      status: 'Active'
    });

    await recordAudit({
      username: req.session.user.username,
      role: req.session.user.role,
      action: 'USER_CREATED',
      module: 'users',
      details: `Created ${payload.role} account ${payload.username}`,
      req
    });

    res.status(201).json({ success: true, data: serializeUser(created) });
  } catch (error) {
    if (error && error.code === 11000) {
      return res.status(409).json({
        success: false,
        message: 'An account already uses that employee ID, username, or email.'
      });
    }
    next(error);
  }
});

module.exports = router;
module.exports.supportedRoles = supportedRoles;
