const injectionRoutes = new Set([
  'intravenous',
  'intravenous injection',
  'intramuscular',
  'intramuscular injection',
  'subcutaneous',
  'subcutaneous injection',
  'subcut',
  'intradermal',
  'injection',
  'inject',
  'iv',
  'im',
  'sc',
  'sq'
]);

const takeRoutes = new Set([
  'oral',
  'orally',
  'by mouth',
  'po',
  'take',
  'take orally'
]);

function numericValue(value) {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const numeric = Number(trimmed);
  return Number.isFinite(numeric) ? numeric : null;
}

function dosageMgFromOrder(order) {
  if (!order) return null;
  const unit = String(order.doseUnit || 'mg').trim().toLowerCase();
  if (unit !== 'mg') return null;
  return numericValue(order.prescribedDose);
}

function administrationMethodForRoute(route) {
  const normalized = String(route || '').trim().toLowerCase();
  if (injectionRoutes.has(normalized)) return 'Inject';
  if (takeRoutes.has(normalized)) return 'Take';
  return 'Other';
}

module.exports = { numericValue, dosageMgFromOrder, administrationMethodForRoute };
