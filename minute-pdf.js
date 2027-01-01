(() => {
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[character]));
  const safeRich = value => String(value || '').split(/(<[^>]*>)/g).map(token => {
    if (!token.startsWith('<')) return escapeHtml(token).replace(/\r?\n/g, '<br>');
    const tag = token.match(/^<\s*(\/?)\s*([a-z0-9]+)\b([^>]*)>$/i); if (!tag) return '';
    const [, closing, rawName, attrs] = tag; const name = rawName.toLowerCase(); const allowed = new Set(['b', 'strong', 'i', 'em', 'u', 'ol', 'ul', 'li', 'p', 'div', 'br', 'a']); if (!allowed.has(name)) return '';
    if (name === 'br') return '<br>';
    if (name === 'a') { if (closing) return '</a>'; const href = attrs.match(/\bhref\s*=\s*(["'])(.*?)\1/i)?.[2] || ''; return /^(https?:\/\/|mailto:)/i.test(href) ? `<a href="${escapeHtml(href)}" rel="noopener noreferrer">` : ''; }
    return closing ? `</${name}>` : `<${name}>`;
  }).join('');
  const formatDate = value => value ? new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)) : 'No indicada';
  const formatTime = value => value ? new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }).format(new Date(value)) : '';
  const buildMinutePrintHtml = (record, tasks = []) => {
    const points = (record.point_results || []).map(point => `<li>${escapeHtml(point.title)} — ${point.outcome === 'agreed' ? 'Acordado' : point.outcome === 'informative' ? 'Informativo' : 'Aplazado'}${point.postponement_reason ? `: ${escapeHtml(point.postponement_reason)}` : ''}</li>`).join('');
    const taskItems = tasks.map(task => `<li>${escapeHtml(task.title)} — ${escapeHtml(task.assignee_name || 'Sin responsable')} · ${task.due_date ? formatDate(task.due_date) : 'Sin fecha'}</li>`).join('');
    const start = formatTime(record.starts_at); const end = formatTime(record.ends_at); const schedule = [start, end].filter(Boolean).join(' – ') || 'Horario no indicado';
    const sections = [
      ['Asistencia', escapeHtml(record.attendees || 'No indicada')],
      ['Resumen', safeRich(record.summary || 'Sin resumen')],
      ['Puntos tratados', safeRich(record.content || 'Sin puntos tratados')],
      ['Resultado de cada punto', points ? `<ul>${points}</ul>` : 'Sin resultados registrados'],
      ['Acuerdos', safeRich(record.agreements || 'Sin acuerdos')],
      ['Tareas', taskItems ? `<ul>${taskItems}</ul>` : 'Sin tareas'],
      ['Observaciones y pendientes', safeRich(record.pending || 'Sin observaciones o pendientes')]
    ];
    return `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Acta · ${escapeHtml(record.meeting_title || 'Reunión')}</title><style>body{font:14px Arial,sans-serif;line-height:1.55;color:#25282c;max-width:780px;margin:36px auto}h1{font-size:22px;border-bottom:2px solid #9b2242;padding-bottom:10px}.meeting-meta{display:grid;grid-template-columns:1fr 1fr;gap:4px 18px;margin:16px 0 24px}.section{margin:22px 0;break-inside:avoid}.section h2{font-size:15px;margin-bottom:6px}ul{padding-left:22px}@media print{body{margin:15mm}}</style></head><body><h1>Acta · ${escapeHtml(record.meeting_title || 'Reunión')}</h1><div class="meeting-meta"><span><b>Equipo:</b> ${escapeHtml(record.department_name || 'Equipo')}</span><span><b>Fecha:</b> ${formatDate(record.starts_at)}</span><span><b>Horario:</b> ${escapeHtml(schedule)}</span><span><b>Lugar:</b> ${escapeHtml(record.location || 'No indicado')}</span><span><b>Versión:</b> ${escapeHtml(record.version_number || 1)}</span></div>${sections.map(([title, content]) => `<section class="section"><h2>${title}</h2><div>${content}</div></section>`).join('')}<script>window.onload=()=>window.print()</script></body></html>`;
  };
  globalThis.buildMinutePrintHtml = buildMinutePrintHtml;
  if (typeof document !== 'undefined') document.addEventListener('click', event => {
    const button = event.target.closest('#printMinutePdf'); if (!button) return;
    event.preventDefault(); event.stopImmediatePropagation(); const record = globalThis.currentMinutePdfRecord; if (!record) return;
    const printWindow = window.open('', '_blank'); if (!printWindow) { window.dispatchEvent(new CustomEvent('app-toast', { detail: 'Permite la ventana emergente para imprimir el acta' })); return; }
    printWindow.document.write(buildMinutePrintHtml(record, globalThis.currentMinutePdfTasks || [])); printWindow.document.close();
  }, true);
})();
