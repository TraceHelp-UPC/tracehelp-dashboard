export default {
  guardandoBrecha: false,

  tienePermiso() {
    const p = appsmith.store.user?.permissions || [];
    return p.includes('audit:read') || p.includes('analytics:read');
  },

  puedeAuditar() {
    return (appsmith.store.user?.permissions || []).includes('audit:read');
  },

  puedeEditarKb() {
    return (appsmith.store.user?.permissions || []).includes('kb:write');
  },

  problema(query) {
    let data = query.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = null; }
    }
    return data || {};
  },

  detalle(query, porDefecto) {
    return this.problema(query).detail || porDefecto;
  },

  esCodigo(query, codigo) {
    return String(query.responseMeta?.statusCode || '').startsWith(String(codigo));
  },

  async ejecutar(query, params = {}) {
    try {
      return await query.run(params);
    } catch (e) {
      if (!this.esCodigo(query, 401)) throw e;
      const r = await RefreshQuery.run();
      await storeValue('accessToken', r.access_token);
      return await query.run(params);
    }
  },

  async alCargar() {
    if (appsmith.mode === 'EDIT') {
      if (appsmith.store.accessToken) await this.cargarTodo();
      return;
    }
    await Sesion.verificar();
    if (!appsmith.store.accessToken) return;
    if (!this.tienePermiso()) {
      showAlert('Solo el Líder de TI puede consultar la auditoría y las brechas de conocimiento.', 'warning');
      navigateTo('Inicio');
      return;
    }
    await this.cargarTodo();
  },

  async cargarTodo() {
    try { await this.ejecutar(ListarUsuariosFiltroQuery); } catch (e) { /* opcional para filtro actor */ }
    await Promise.all([this.cargarAuditoria(), this.cargarBrechas()]);
  },

  escaparHtml(t) {
    return String(t ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  formatearFecha(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
  },

  // =================== TAB 1: BITÁCORA DE AUDITORÍA (US21 / T98) ===================
  opcionesActores() {
    const base = [{ label: 'Todos los actores', value: '' }];
    const items = ListarUsuariosFiltroQuery.data?.items || [];
    return base.concat(items.map(u => ({ label: u.full_name || u.email, value: u.id })));
  },

  filtrosAuditoriaObj() {
    const desde = (InputDesdeAudit.text || '').trim();
    const hasta = (InputHastaAudit.text || '').trim();
    const params = {};
    if (desde) params.from_date = desde.includes('T') ? desde : `${desde}T00:00:00Z`;
    if (hasta) params.to_date = hasta.includes('T') ? hasta : `${hasta}T23:59:59Z`;
    if (SelectEventoAudit.selectedOptionValue) params.event_type = SelectEventoAudit.selectedOptionValue;
    if (SelectActorAudit.selectedOptionValue) params.actor_id = SelectActorAudit.selectedOptionValue;
    const tid = (InputTicketAudit.text || '').trim();
    if (tid) params.ticket_id = tid;
    return params;
  },

  serializarQuery(params) {
    const q = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
    return q ? `?${q}` : '';
  },

  async cargarAuditoria(paginaForzada) {
    if (!this.puedeAuditar()) return;
    const params = {
      ...this.filtrosAuditoriaObj(),
      page: paginaForzada || TablaAuditoria.pageNo || 1,
      size: 20,
    };
    try {
      await this.ejecutar(ListarAuditoriaQuery, { consulta: this.serializarQuery(params) });
    } catch (e) {
      if (this.esCodigo(ListarAuditoriaQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(ListarAuditoriaQuery, 'No pudimos consultar la bitácora de auditoría.'), this.esCodigo(ListarAuditoriaQuery, 4) ? 'warning' : 'error');
    }
  },

  async filtrarAuditoria() {
    resetWidget('TablaAuditoria', true);
    await this.cargarAuditoria(1);
  },

  async limpiarFiltrosAuditoria() {
    resetWidget('InputDesdeAudit', true);
    resetWidget('InputHastaAudit', true);
    resetWidget('SelectEventoAudit', true);
    resetWidget('SelectActorAudit', true);
    resetWidget('InputTicketAudit', true);
    resetWidget('TablaAuditoria', true);
    await this.cargarAuditoria(1);
  },

  filasAuditoria() {
    return (ListarAuditoriaQuery.data?.items || []).map(item => ({
      _id: item.id,
      _ticket_id: item.ticket_id || '',
      fecha: this.formatearFecha(item.occurred_at),
      evento: item.event_type,
      actor: item.actor_name || 'Sistema',
      entidad: item.entity_type || '—',
      ticket: item.ticket_id ? String(item.ticket_id).slice(0, 8) : '—',
      hash: item.integrity_hash ? `${String(item.integrity_hash).slice(0, 16)}…` : '—',
    }));
  },

  resumenAuditoria() {
    const d = ListarAuditoriaQuery.data;
    if (!d) return 'Cargando bitácora…';
    const total = d.total || 0;
    const items = (d.items || []).length;
    return `Mostrando ${items} de ${total} registros (página ${d.page || 1} de ${d.total_pages || 1})`;
  },

  async verificarIntegridad(fila) {
    if (!fila?._id) return;
    try {
      await this.ejecutar(VerificarIntegridadQuery, { id: fila._id });
      showModal('ModalIntegridad');
    } catch (e) {
      if (this.esCodigo(VerificarIntegridadQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(VerificarIntegridadQuery, 'No pudimos verificar la integridad del registro.'), 'error');
    }
  },

  colorEstadoIntegridad() {
    return {
      VALID: '#10B981',
      TAMPERED: '#EF4444',
      CHAIN_BROKEN: '#F59E0B',
    }[VerificarIntegridadQuery.data?.status] || '#64748B';
  },

  fondoEstadoIntegridad() {
    return {
      VALID: '#D1FAE5',
      TAMPERED: '#FEE2E2',
      CHAIN_BROKEN: '#FEF3C7',
    }[VerificarIntegridadQuery.data?.status] || '#F1F5F9';
  },

  detalleIntegridadTexto() {
    const v = VerificarIntegridadQuery.data;
    if (!v) return '';
    return [
      `Secuencia: #${v.seq}`,
      `Hash guardado:  ${v.stored_hash}`,
      `Hash calculado: ${v.computed_hash}`,
      `Previo guardado: ${v.stored_previous_hash || '(inicio de cadena)'}`,
      `Previo esperado: ${v.expected_previous_hash || '(inicio de cadena)'}`,
      `Verificado: ${this.formatearFecha(v.verified_at)}`,
    ].join('\n');
  },

  async verTrazabilidad(ticketId) {
    if (!ticketId) {
      showAlert('Esta entrada no está asociada a un ticket.', 'info');
      return;
    }
    try {
      await this.ejecutar(TrazabilidadTicketQuery, { ticketId });
      showModal('ModalTrazabilidad');
    } catch (e) {
      if (this.esCodigo(TrazabilidadTicketQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(TrazabilidadTicketQuery, 'No pudimos cargar la trazabilidad del ticket.'), 'error');
    }
  },

  trazabilidadHtml() {
    const tr = TrazabilidadTicketQuery.data;
    if (!tr || !tr.ticket) {
      return '<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#64748B;padding:16px">Cargando expediente de trazabilidad…</body></html>';
    }
    const t = tr.ticket;
    const d = tr.diagnosis;
    const auth = tr.authorizing_analyst;
    const sources = tr.sources || [];
    const events = tr.events || [];
    const esc = v => this.escaparHtml(v);
    const badgeColor = tr.all_hashes_valid ? '#065F46' : '#991B1B';
    const badgeBg = tr.all_hashes_valid ? '#D1FAE5' : '#FEE2E2';
    const badgeTxt = tr.all_hashes_valid ? '✓ Todos los sellos SHA-256 válidos' : '⚠ Se detectaron inconsistencias de hash';

    const diagHtml = d
      ? `<div class="card"><h4>Diagnóstico RAG</h4><p><b>Resultado:</b> ${esc(d.outcome)} · <b>Confianza:</b> ${esc(d.confidence_level || '—')} · <b>Mejor similitud:</b> ${d.best_score !== null && d.best_score !== undefined ? Number(d.best_score).toFixed(4) : '—'} (umbral ${esc(d.similarity_threshold)})</p><p><b>Modelo:</b> ${esc(d.model || '—')} · <b>Revisión HITL:</b> ${esc(d.review_status || '—')}</p></div>`
      : '<div class="card"><h4>Diagnóstico RAG</h4><p class="muted">Sin diagnóstico registrado.</p></div>';

    const authHtml = auth
      ? `<div class="card"><h4>Analista autorizador</h4><p><b>${esc(auth.name)}</b> (${esc(auth.role)}) · Decisión: <b>${esc(auth.decision)}</b> · ${esc(this.formatearFecha(auth.reviewed_at))}</p></div>`
      : '';

    const srcHtml = sources.length
      ? `<div class="card"><h4>Fuentes técnicas citadas (${sources.length})</h4><ul>${sources.map(s => `<li><b>[${esc(s.reference)}]</b> ${esc(s.document_title || '')} — ${esc(s.citation)} <span class="muted">(similitud ${(Number(s.similarity || 0) * 100).toFixed(1)}%)</span></li>`).join('')}</ul></div>`
      : '<div class="card"><h4>Fuentes técnicas citadas</h4><p class="muted">Ninguna fuente citada.</p></div>';

    const evHtml = events.map(ev => {
      const det = ev.detail ? JSON.stringify(ev.detail) : '';
      return `<div class="ev"><div class="ev-top"><b>#${esc(ev.seq)} · ${esc(ev.event_type)}</b><span>${esc(this.formatearFecha(ev.occurred_at))}</span></div><div class="ev-sub">Actor: ${esc(ev.actor_name || 'Sistema')} · Hash: <code>${esc(String(ev.integrity_hash || '').slice(0, 16))}…</code></div>${det && det !== '{}' ? `<div class="ev-det">${esc(det)}</div>` : ''}</div>`;
    }).join('');

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;margin:0;padding:10px;background:#F8FAFC;color:#0F172A;font-size:12.5px}
      .top{display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:6px}
      .badge{padding:4px 10px;border-radius:999px;font-weight:700;font-size:11.5px;color:${badgeColor};background:${badgeBg}}
      .card{background:#FFFFFF;border:1px solid #E2E8F0;border-radius:8px;padding:10px 12px;margin-bottom:10px}
      h4{margin:0 0 6px 0;color:#0B192C;font-size:13px}
      p{margin:3px 0} ul{margin:4px 0 0 18px;padding:0} li{margin-bottom:3px}
      .muted{color:#64748B}
      .ev{border-left:3px solid #2563EB;padding:6px 10px;margin:6px 0;background:#F8FAFC;border-radius:0 6px 6px 0}
      .ev-top{display:flex;justify-content:space-between;font-size:12px}
      .ev-sub{font-size:11px;color:#475569;margin-top:2px}
      .ev-det{font-size:11px;color:#334155;font-family:monospace;margin-top:3px;word-break:break-all}
    </style></head><body>
      <div class="top"><div><b>${esc(t.code)}</b> — ${esc(t.title)}</div><span class="badge">${badgeTxt}</span></div>
      <div class="card"><h4>Resumen del ticket</h4><p><b>Estado:</b> ${esc(t.status)} · <b>Prioridad:</b> ${esc(t.priority)} · <b>Categoría:</b> ${esc(t.category || '—')}</p><p><b>Colaborador:</b> ${esc(t.reporter_name || '—')} · <b>Analista L1:</b> ${esc(t.assigned_analyst_name || '—')} · <b>Creado:</b> ${esc(this.formatearFecha(t.created_at))}</p></div>
      ${diagHtml}${authHtml}${srcHtml}
      <div class="card"><h4>Línea de tiempo de eventos (${tr.total_events || events.length})</h4>${evHtml || '<p class="muted">Sin eventos.</p>'}</div>
    </body></html>`;
  },

  async exportarAuditoria(formato) {
    const params = {
      ...this.filtrosAuditoriaObj(),
      format: formato,
      as_base64: 'true',
    };
    try {
      const r = await this.ejecutar(ExportarAuditoriaQuery, { consulta: this.serializarQuery(params) });
      if (r && r.data_url && r.file_name) {
        download(r.data_url, r.file_name);
        showAlert(`Descargando ${r.file_name}…`, 'success');
      }
    } catch (e) {
      if (this.esCodigo(ExportarAuditoriaQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(ExportarAuditoriaQuery, 404)) {
        showAlert(this.detalle(ExportarAuditoriaQuery, 'No hay registros para exportar con los filtros seleccionados.'), 'info');
      } else if (this.esCodigo(ExportarAuditoriaQuery, 400)) {
        showAlert(this.detalle(ExportarAuditoriaQuery, 'La consulta no es válida o supera el límite de filas.'), 'warning');
      } else {
        showAlert(this.detalle(ExportarAuditoriaQuery, 'No pudimos exportar la bitácora.'), 'error');
      }
    }
  },

  // =================== TAB 2: DETECCIÓN DE BRECHAS (US22 / T101) ===================
  async cargarBrechas(paginaForzada) {
    const params = {
      status: SelectEstadoBrecha.selectedOptionValue,
      only_candidates: SwSoloCandidatos.isSwitchedOn ? 'true' : 'false',
      page: paginaForzada || TablaBrechas.pageNo || 1,
      size: 20,
    };
    try {
      await this.ejecutar(ListarBrechasQuery, { consulta: this.serializarQuery(params) });
    } catch (e) {
      if (this.esCodigo(ListarBrechasQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(ListarBrechasQuery, 'No pudimos cargar las brechas de conocimiento.'), 'error');
    }
  },

  async filtrarBrechas() {
    resetWidget('TablaBrechas', true);
    await this.cargarBrechas(1);
  },

  async analizarAhora() {
    try {
      const r = await this.ejecutar(AnalizarBrechasQuery);
      showAlert(`Se encontraron ${r.candidates} temas candidatos (${r.new_candidates} nuevos).`, 'success');
      await this.cargarBrechas(1);
    } catch (e) {
      if (this.esCodigo(AnalizarBrechasQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(AnalizarBrechasQuery, 'No pudimos ejecutar el análisis de brechas.'), 'error');
    }
  },

  cabeceraBrechasTexto() {
    const d = ListarBrechasQuery.data;
    if (!d) return 'Cargando estado del análisis de brechas…';
    const ultimo = d.analyzed_at ? this.formatearFecha(d.analyzed_at) : 'Aún no se ha ejecutado';
    const ventana = d.window_days ?? 30;
    const minOc = d.min_occurrences ?? 3;
    const umbral = d.similarity_threshold !== null && d.similarity_threshold !== undefined
      ? Number(d.similarity_threshold).toFixed(2)
      : '—';
    return `Último análisis: ${ultimo} · Ventana: ${ventana} días · Candidato desde ${minOc} consultas · Umbral RAG vigente: ${umbral}`;
  },

  filasBrechas() {
    const estados = { OPEN: 'Abierta', DOCUMENTED: 'Documentada', DISMISSED: 'Descartada' };
    return (ListarBrechasQuery.data?.items || []).map(g => ({
      _id: g.id,
      _is_candidate: g.is_candidate ? 'SI' : 'NO',
      _status: g.status,
      tema: g.label,
      consultas: g.occurrences,
      similitud: g.avg_best_score !== null && g.avg_best_score !== undefined ? `${(Number(g.avg_best_score) * 100).toFixed(1)}%` : '—',
      ultima: this.formatearFecha(g.last_seen_at),
      estado: estados[g.status] || g.status,
      candidato: g.is_candidate ? '★ Candidato' : '—',
    }));
  },

  brechaSeleccionada() {
    const id = TablaBrechas.selectedRow?._id;
    const items = ListarBrechasQuery.data?.items || [];
    return items.find(g => g.id === id) || items[0] || null;
  },

  muestraTicketsHtml() {
    const g = this.brechaSeleccionada();
    if (!g) {
      return '<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#64748B;font-size:12px;padding:10px">Selecciona una brecha de la tabla para ver los tickets de muestra.</body></html>';
    }
    const esc = v => this.escaparHtml(v);
    const tickets = g.sample_tickets || [];
    const nota = g.status_note ? `<div class="nota"><b>Nota:</b> ${esc(g.status_note)}</div>` : '';
    const rows = tickets.length
      ? tickets.map(tk => `<div class="tk"><div><b>${esc(tk.code)}</b> — ${esc(tk.title)}</div><div class="sub">Similitud: ${(Number(tk.best_score || 0) * 100).toFixed(1)}% · ${esc(this.formatearFecha(tk.occurred_at))} <a href="#" onclick="abrir('${esc(tk.ticket_id)}');return false;">Ver trazabilidad →</a></div></div>`).join('')
      : '<p class="muted">Sin tickets de muestra en la ventana actual.</p>';
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;margin:0;padding:8px;background:#F8FAFC;color:#0F172A;font-size:12px}
      .hdr{font-weight:700;color:#0B192C;margin-bottom:4px}
      .meta{font-size:11px;color:#475569;margin-bottom:6px}
      .nota{background:#EFF6FF;border:1px solid #BFDBFE;border-radius:6px;padding:5px 8px;margin-bottom:6px;font-size:11.5px}
      .tk{background:#FFFFFF;border:1px solid #E2E8F0;border-radius:6px;padding:6px 8px;margin-bottom:5px}
      .sub{font-size:11px;color:#64748B;margin-top:2px}
      a{color:#2563EB;text-decoration:none;font-weight:600;margin-left:6px}
      a:hover{text-decoration:underline}
      .muted{color:#64748B}
    </style></head><body>
      <div class="hdr">${esc(g.label)}</div>
      <div class="meta">${g.occurrences} consultas · Similitud prom. ${(Number(g.avg_best_score || 0) * 100).toFixed(1)}% · Mín. ${(Number(g.min_best_score || 0) * 100).toFixed(1)}%</div>
      ${nota}${rows}
      <script>function abrir(id){window.parent.postMessage({ticketId:id,ts:Date.now()},"*");}</script>
    </body></html>`;
  },

  async actualizarEstadoBrecha(nuevoEstado) {
    if (this.guardandoBrecha || !this.puedeEditarKb()) return;
    const g = this.brechaSeleccionada();
    if (!g) {
      showAlert('Selecciona una brecha primero.', 'warning');
      return;
    }
    const note = (InputNotaBrecha.text || '').trim();
    if (note.length > 500) {
      showAlert('La nota no puede superar los 500 caracteres.', 'warning');
      return;
    }
    const body = { status: nuevoEstado };
    if (note) body.note = note;
    this.guardandoBrecha = true;
    try {
      await this.ejecutar(ActualizarBrechaQuery, { id: g.id, body });
      resetWidget('InputNotaBrecha', true);
      showAlert(`Brecha actualizada a ${nuevoEstado}.`, 'success');
      await this.cargarBrechas();
    } catch (e) {
      if (this.esCodigo(ActualizarBrechaQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(ActualizarBrechaQuery, 'No pudimos actualizar el estado de la brecha.'), 'error');
    } finally {
      this.guardandoBrecha = false;
    }
  },

  graficoBrechasHtml() {
    const items = (ListarBrechasQuery.data?.items || []).slice(0, 5);
    if (!items.length) {
      return '<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#64748B;padding:16px;font-size:13px">No hay brechas de conocimiento detectadas para graficar. Pulsa «Analizar ahora» para recalcular.</body></html>';
    }
    const maxVal = Math.max(...items.map(i => i.occurrences || 0), 1);
    const esc = v => this.escaparHtml(v);
    const barras = items.map(it => {
      const pct = Math.max(4, Math.round(((it.occurrences || 0) / maxVal) * 100));
      const color = it.is_candidate && it.status === 'OPEN' ? '#F59E0B' : '#2563EB';
      return `<div class="row"><div class="lbl" title="${esc(it.label)}">${esc(it.label)}</div><div class="track"><div class="bar" style="width:${pct}%;background:${color}"></div></div><div class="val">${it.occurrences} (${(Number(it.avg_best_score || 0) * 100).toFixed(0)}%)</div></div>`;
    }).join('');
    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      body{font-family:Inter,Arial,sans-serif;margin:0;padding:12px 16px;background:#FFFFFF;color:#0F172A;font-size:12.5px}
      h4{margin:0 0 10px 0;color:#0B192C;font-size:13.5px}
      .row{display:grid;grid-template-columns:220px 1fr 90px;gap:10px;align-items:center;margin-bottom:8px}
      .lbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:#1E293B}
      .track{background:#F1F5F9;border-radius:6px;height:18px;overflow:hidden}
      .bar{height:100%;border-radius:6px}
      .val{text-align:right;font-weight:700;color:#334155;font-size:12px}
    </style></head><body><h4>Top 5 temas con mayor brecha documental (consultas sin evidencia)</h4>${barras}</body></html>`;
  },
};
