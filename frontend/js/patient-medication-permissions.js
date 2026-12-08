const permissionForm = document.getElementById('permission-form');
const permissionRows = document.getElementById('permission-rows');
const pageMessage = document.getElementById('page-message');
const patientFilter = document.getElementById('patientFilter');

function addCell(row, value) {
  const cell = document.createElement('td');
  cell.textContent = value == null || value === '' ? '—' : String(value);
  row.appendChild(cell);
  return cell;
}

function addCheckCell(row, checked) {
  return addCell(row, checked ? 'Yes' : 'No');
}

function formatScheduledTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString();
}

async function loadPermissions() {
  try {
    const patientId = patientFilter.value.trim();
    const query = patientId ? `?patientId=${encodeURIComponent(patientId)}` : '';
    const permissions = await apiFetch(`/api/v1/patient-medication-permissions${query}`);
    permissionRows.replaceChildren();
    for (const permission of permissions) {
      const row = document.createElement('tr');
      addCell(row, `${permission.patientName || permission.patientId} (${permission.patientId})`);
      addCell(row, permission.medicationName);
      addCheckCell(row, permission.allowed);
      addCheckCell(row, permission.canInject);
      addCheckCell(row, permission.canTake);
      addCell(row, formatScheduledTime(permission.scheduledDateTime));
      addCell(row, permission.dosageMg == null ? null : permission.dosageMg);
      addCell(row, permission.route);
      addCell(row, permission.notes);
      permissionRows.appendChild(row);
    }
    if (permissions.length === 0) {
      const row = document.createElement('tr');
      const cell = document.createElement('td');
      cell.colSpan = 9;
      cell.textContent = 'No medication permissions recorded.';
      row.appendChild(cell);
      permissionRows.appendChild(row);
    }
  } catch (error) {
    pageMessage.textContent = error.message || 'Unable to load medication permissions.';
  }
}

permissionForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const scheduledDateTime = document.getElementById('scheduledDateTime').value;
  const dosageMgValue = document.getElementById('dosageMg').value.trim();
  const payload = {
    patientId: document.getElementById('patientId').value.trim(),
    medicationName: document.getElementById('medicationName').value.trim(),
    allowed: document.getElementById('allowed').checked,
    canInject: document.getElementById('canInject').checked,
    canTake: document.getElementById('canTake').checked,
    route: document.getElementById('route').value,
    scheduledDateTime: scheduledDateTime ? new Date(scheduledDateTime).toISOString() : null,
    dosageMg: dosageMgValue === '' ? null : Number(dosageMgValue),
    notes: document.getElementById('notes').value.trim()
  };
  pageMessage.textContent = '';
  try {
    await apiFetch('/api/v1/patient-medication-permissions', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    pageMessage.textContent = 'Medication permission saved.';
    permissionForm.reset();
    await loadPermissions();
  } catch (error) {
    pageMessage.textContent = error.message || 'Unable to save medication permission.';
  }
});

patientFilter.addEventListener('input', () => {
  void loadPermissions();
});

void loadPermissions();
