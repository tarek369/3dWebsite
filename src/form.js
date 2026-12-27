const form = document.getElementById('enquiry');
if (form) {
  const t = JSON.parse(form.dataset.t), opened = performance.now(), status = document.getElementById('form-status'), btn = form.querySelector('button[type=submit]');
  const check = (el) => {
    const ok = el.value.trim() !== '' && el.checkValidity();
    el.setAttribute('aria-invalid', String(!ok)); document.getElementById('e-' + el.name).textContent = ok ? '' : t.bad[el.name]; return ok;
  };
  const required = [...form.querySelectorAll('[required]')];
  required.forEach((el) => el.addEventListener('input', () => el.getAttribute('aria-invalid') === 'true' && check(el)));
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); status.textContent = ''; status.className = 'status';
    const bad = required.filter((el) => !check(el)); if (bad.length) { bad[0].focus(); return; }
    const d = Object.fromEntries(['name', 'email', 'phone', 'message', 'company_url'].map((k) => [k, form.elements[k].value.trim()]));
    const extra = document.getElementById('attach')?.checked ? document.getElementById('scenario').dataset.text : '';
    if (extra) d.message += '\n\n---\n' + extra;
    d.elapsed = Math.round(performance.now() - opened);
    btn.disabled = true; btn.textContent = t.sending;
    try {
      const r = await fetch('/api/contact', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d), signal: AbortSignal.timeout(20000) });
      const j = await r.json(); if (!r.ok || j.ok !== true) throw new Error(j.error || r.status);
      form.reset(); status.textContent = t.ok; status.classList.add('good');
    } catch { status.textContent = t.err; status.classList.add('bad'); }
    btn.disabled = false; btn.textContent = t.send;
  });
}
