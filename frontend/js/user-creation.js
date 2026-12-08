const userCreationForm = document.getElementById('user-creation-form');
const userCreationMessage = document.getElementById('page-message');

async function verifyMedicationAdmin() {
  try {
    const session = await apiFetch('/api/v1/auth/me');
    if (session.user.role !== 'medication_admin') {
      userCreationMessage.textContent = 'Only medication administrators can create users.';
      userCreationForm.hidden = true;
      return false;
    }
    return true;
  } catch (error) {
    userCreationMessage.textContent = error.message || 'Unable to verify your permissions.';
    return false;
  }
}

userCreationForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!(await verifyMedicationAdmin())) return;

  const payload = {
    firstName: document.getElementById('firstName').value.trim(),
    lastName: document.getElementById('lastName').value.trim(),
    employeeId: document.getElementById('employeeId').value.trim(),
    username: document.getElementById('username').value.trim(),
    email: document.getElementById('email').value.trim(),
    password: document.getElementById('password').value,
    role: document.getElementById('role').value
  };

  userCreationMessage.textContent = '';
  try {
    const created = await apiFetch('/api/v1/users', {
      method: 'POST',
      body: JSON.stringify(payload)
    });
    userCreationMessage.textContent = `Created ${created.role} account ${created.username}.`;
    userCreationForm.reset();
  } catch (error) {
    userCreationMessage.textContent = error.message || 'Unable to create user.';
  }
});

void verifyMedicationAdmin();
