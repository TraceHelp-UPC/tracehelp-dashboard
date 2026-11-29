export default {
  tienePermiso() {
    return (appsmith.store.user?.permissions || []).includes('analytics:read');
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

  isoFecha(d) {
    const y = d.getUTCFullYear();
    const m = String(d.getUTCMonth() + 1).padStart(2, '0');
    const day = String(d.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  },

  rangoPorDias(dias) {
    const fin = new Date();
    const ini = new Date(fin.getTime() - (Math.max(1, dias) - 1) * 86400000);
    return { start: this.isoFecha(ini), end: this.isoFecha(fin) };
  },

  fechaInicioDefault() {
    return appsmith.store.dashRange?.start || this.rangoPorDias(30).start;
  },

  fechaFinDefault() {
    return appsmith.store.dashRange?.end || this.rangoPorDias(30).end;
  },

  async alCargar() {
    if (!appsmith.store.dashRange) {
      await storeValue('dashRange', this.rangoPorDias(30));
    }
    if (appsmith.mode === 'EDIT') {
      if (appsmith.store.accessToken) await this.cargar();
      return;
    }
    await Sesion.verificar();
    if (!appsmith.store.accessToken) return;
    if (!this.tienePermiso()) {
      showAlert('El Dashboard ejecutivo requiere permisos de Líder de TI (analytics:read).', 'warning');
      navigateTo('Inicio');
      return;
    }
    await this.cargar();
  },

  async cambiarRangoRapido() {
    const v = SelectRangoRapido.selectedOptionValue;
    if (!v || v === 'custom') return;
    const dias = Number(v);
    await storeValue('dashRange', this.rangoPorDias(dias));
    resetWidget('InputFechaInicio', true);
    resetWidget('InputFechaFin', true);
    await this.cargar();
  },

  validarFechas() {
    const ini = (InputFechaInicio.text || this.fechaInicioDefault()).trim();
    const fin = (InputFechaFin.text || this.fechaFinDefault()).trim();
    const re = /^\d{4}-\d{2}-\d{2}$/;
    if (!re.test(ini) || !re.test(fin)) {
      return 'Usa el formato de fecha AAAA-MM-DD.';
    }
    const d1 = new Date(`${ini}T00:00:00Z`);
    const d2 = new Date(`${fin}T00:00:00Z`);
    if (Number.isNaN(d1.getTime()) || Number.isNaN(d2.getTime())) {
      return 'Fecha no válida.';
    }
    if (d1 > d2) {
      return 'La fecha inicial no puede ser posterior a la fecha final.';
    }
    const dias = Math.round((d2 - d1) / 86400000) + 1;
    if (dias > 366) {
      return 'El periodo máximo permitido es de 366 días.';
    }
    return '';
  },

  serializarQuery(params) {
    const q = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
    return q ? `?${q}` : '';
  },

  filtrosBase() {
    return {
      start_date: (InputFechaInicio.text || this.fechaInicioDefault()).trim(),
      end_date: (InputFechaFin.text || this.fechaFinDefault()).trim(),
      department: SelectDepartamento.selectedOptionValue || '',
    };
  },

  async cargar() {
    const err = this.validarFechas();
    if (err) {
      showAlert(err, 'warning');
      return;
    }
    const params = this.filtrosBase();
    try {
      await this.ejecutar(GetMetricsQuery, { consulta: this.serializarQuery(params) });
    } catch (e) {
      if (this.esCodigo(GetMetricsQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(GetMetricsQuery, 'No pudimos cargar las métricas ejecutivas.'), this.esCodigo(GetMetricsQuery, 4) ? 'warning' : 'error');
    }
  },

  opcionesDepartamentos() {
    const base = [{ label: 'Todos los departamentos', value: '' }];
    const deps = GetMetricsQuery.data?.available_departments || [];
    return base.concat(deps.map(d => ({ label: d, value: d })));
  },

  tieneDatos() {
    return GetMetricsQuery.data?.has_data !== false;
  },

  sinDatos() {
    return GetMetricsQuery.data?.has_data === false;
  },

  fmtNum(v, sufijo = '') {
    if (v === null || v === undefined) return '—';
    return `${v}${sufijo}`;
  },

  kpiVolumen() {
    return this.fmtNum(GetMetricsQuery.data?.kpis?.total_tickets);
  },

  kpiVolumenSub() {
    const k = GetMetricsQuery.data?.kpis;
    if (!k) return 'Cargando…';
    return `${k.resolved_tickets ?? 0} resueltos · ${k.open_tickets ?? 0} activos`;
  },

  kpiMttr() {
    return this.fmtNum(GetMetricsQuery.data?.kpis?.mttr_hours, ' h');
  },

  kpiFcr() {
    return this.fmtNum(GetMetricsQuery.data?.kpis?.fcr_rate, '%');
  },

  kpiDeflexion() {
    return this.fmtNum(GetMetricsQuery.data?.kpis?.deflection_rate, '%');
  },

  kpiSla() {
    return this.fmtNum(GetMetricsQuery.data?.kpis?.sla_compliance_rate, '%');
  },

  kpiCsat() {
    const v = GetMetricsQuery.data?.kpis?.csat_average;
    return v === null || v === undefined ? '—' : `${v} ★`;
  },

  kpiCsatSub() {
    const k = GetMetricsQuery.data?.kpis;
    if (!k) return 'Satisfacción';
    const sat = k.satisfaction_rate !== null && k.satisfaction_rate !== undefined ? ` · ${k.satisfaction_rate}% (4–5 ★)` : '';
    return `${k.csat_responses ?? 0} respuestas${sat}`;
  },

  roiTitulo() {
    const r = GetMetricsQuery.data?.roi;
    if (!r) return 'Ahorro estimado (ROI): —';
    const ahorro = Number(r.estimated_savings || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `Ahorro estimado: ${r.currency || 'USD'} ${ahorro}  ·  ${r.hours_saved ?? 0} h liberadas  ·  ${r.deflected_tickets ?? 0} tickets resueltos por autoservicio`;
  },

  roiSupuestos() {
    const a = GetMetricsQuery.data?.roi?.assumptions;
    const cur = GetMetricsQuery.data?.roi?.currency || 'USD';
    if (!a) return 'Supuestos estándar TraceHelp (L1 vs autoservicio).';
    return `Supuestos del cálculo ROI: ${cur} ${a.cost_per_l1_ticket} por ticket L1 · ${cur} ${a.cost_per_self_service_ticket} por autoservicio · ${a.minutes_per_ticket} min liberados por ticket desviado.`;
  },

  // =================== EXPORTACIONES (US23 / T109) ===================
  abrirModalCsv() {
    if (this.sinDatos()) return;
    resetWidget('SelectExportEstado', true);
    resetWidget('SelectExportPrioridad', true);
    resetWidget('SelectExportCategoria', true);
    showModal('ModalExportCsv');
  },

  async exportarCsv() {
    const err = this.validarFechas();
    if (err) {
      showAlert(err, 'warning');
      return;
    }
    const params = {
      ...this.filtrosBase(),
      status: SelectExportEstado.selectedOptionValue || '',
      priority: SelectExportPrioridad.selectedOptionValue || '',
      category: SelectExportCategoria.selectedOptionValue || '',
      as_base64: 'true',
    };
    try {
      const r = await this.ejecutar(ExportTicketsCsvQuery, { consulta: this.serializarQuery(params) });
      if (r && r.data_url && r.file_name) {
        download(r.data_url, r.file_name);
        closeModal('ModalExportCsv');
        showAlert(`Descargando ${r.file_name}…`, 'success');
      }
    } catch (e) {
      if (this.esCodigo(ExportTicketsCsvQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(ExportTicketsCsvQuery, 404)) {
        showAlert(this.detalle(ExportTicketsCsvQuery, 'No hay tickets para los filtros seleccionados.'), 'info');
      } else if (this.esCodigo(ExportTicketsCsvQuery, 400)) {
        showAlert(this.detalle(ExportTicketsCsvQuery, 'Los filtros de exportación no son válidos.'), 'warning');
      } else {
        showAlert(this.detalle(ExportTicketsCsvQuery, 'No pudimos exportar los tickets a CSV.'), 'error');
      }
    }
  },

  async exportarPdf() {
    const err = this.validarFechas();
    if (err) {
      showAlert(err, 'warning');
      return;
    }
    const params = {
      ...this.filtrosBase(),
      as_base64: 'true',
    };
    try {
      const r = await this.ejecutar(ExportMetricsPdfQuery, { consulta: this.serializarQuery(params) });
      if (r && r.data_url && r.file_name) {
        download(r.data_url, r.file_name);
        showAlert(`Descargando ${r.file_name}…`, 'success');
      }
    } catch (e) {
      if (this.esCodigo(ExportMetricsPdfQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(ExportMetricsPdfQuery, 404)) {
        showAlert(this.detalle(ExportMetricsPdfQuery, 'No hay indicadores para el periodo seleccionado.'), 'info');
      } else if (this.esCodigo(ExportMetricsPdfQuery, 400)) {
        showAlert(this.detalle(ExportMetricsPdfQuery, 'El rango de fechas no es válido.'), 'warning');
      } else {
        showAlert(this.detalle(ExportMetricsPdfQuery, 'No pudimos exportar el informe PDF.'), 'error');
      }
    }
  },

  // =================== GRÁFICOS SVG INTERACTIVOS ===================
  escaparHtml(t) {
    return String(t ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  },

  svgLineaTendencia(trend) {
    if (!trend || !trend.length) {
      return '<div class="empty">Sin serie diaria para el periodo.</div>';
    }
    const W = 760, H = 205, padL = 36, padR = 16, padT = 18, padB = 34;
    const cw = W - padL - padR;
    const ch = H - padT - padB;
    const maxY = Math.max(1, ...trend.map(p => Math.max(p.created || 0, p.resolved || 0)));
    const stepX = trend.length > 1 ? cw / (trend.length - 1) : 0;
    const px = i => (trend.length > 1 ? padL + i * stepX : padL + cw / 2);
    const py = v => padT + ch - (v / maxY) * ch;

    const grid = [0, 0.25, 0.5, 0.75, 1].map(f => {
      const y = padT + ch * (1 - f);
      const val = Math.round(maxY * f);
      return `<line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#E2E8F0" stroke-width="1"/><text x="${padL - 6}" y="${(y + 4).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748B">${val}</text>`;
    }).join('');

    const ptsCreated = trend.map((p, i) => `${px(i).toFixed(1)},${py(p.created || 0).toFixed(1)}`).join(' ');
    const ptsResolved = trend.map((p, i) => `${px(i).toFixed(1)},${py(p.resolved || 0).toFixed(1)}`).join(' ');

    const labelEvery = Math.max(1, Math.ceil(trend.length / 8));
    const xLabels = trend.map((p, i) => {
      if ((i % labelEvery !== 0 || i >= trend.length - 2) && i !== trend.length - 1) return '';
      return `<text x="${px(i).toFixed(1)}" y="${H - 10}" text-anchor="middle" font-size="10" fill="#64748B">${String(p.date || '').slice(5)}</text>`;
    }).join('');

    const dots = trend.map((p, i) => {
      const x = px(i).toFixed(1);
      const yC = py(p.created || 0).toFixed(1);
      const yR = py(p.resolved || 0).toFixed(1);
      return `<circle cx="${x}" cy="${yC}" r="3.5" fill="#2563EB"><title>${p.date} · Creados: ${p.created}</title></circle>`
        + `<circle cx="${x}" cy="${yR}" r="3.5" fill="#10B981"><title>${p.date} · Resueltos: ${p.resolved}</title></circle>`;
    }).join('');

    return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block">${grid}`
      + `<polyline fill="none" stroke="#2563EB" stroke-width="2.5" points="${ptsCreated}"/>`
      + `<polyline fill="none" stroke="#10B981" stroke-width="2.5" points="${ptsResolved}"/>`
      + `${dots}${xLabels}</svg>`
      + '<div class="legend"><span><i style="background:#2563EB"></i>Creados</span><span><i style="background:#10B981"></i>Resueltos</span></div>';
  },

  htmlBarras(items, colorFn) {
    if (!items || !items.length) return '<div class="empty">Sin datos.</div>';
    const maxV = Math.max(1, ...items.map(i => i.count || 0));
    return items.map(it => {
      const pct = Math.max(3, Math.round(((it.count || 0) / maxV) * 100));
      const c = colorFn(it.key);
      return `<div class="brow"><div class="blbl" title="${this.escaparHtml(it.key)}">${this.escaparHtml(it.key)}</div><div class="btrk"><div class="bbar" style="width:${pct}%;background:${c}"></div></div><div class="bval">${it.count}</div></div>`;
    }).join('');
  },

  htmlDona(items) {
    if (!items || !items.length) return '<div class="empty">Sin datos.</div>';
    const total = items.reduce((a, b) => a + (b.count || 0), 0) || 1;
    const palette = ['#2563EB', '#10B981', '#06B6D4', '#F59E0B', '#EF4444', '#6366F1', '#8B5CF6', '#64748B'];
    const r = 56, cx = 74, cy = 74, circ = 2 * Math.PI * r;
    let offset = 0;
    const segs = items.map((it, idx) => {
      const len = ((it.count || 0) / total) * circ;
      const color = palette[idx % palette.length];
      const seg = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="transparent" stroke="${color}" stroke-width="22" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 ${cx} ${cy})"><title>${this.escaparHtml(it.key)}: ${it.count} (${((it.count / total) * 100).toFixed(1)}%)</title></circle>`;
      offset += len;
      return seg;
    }).join('');
    const leg = items.map((it, idx) => {
      const color = palette[idx % palette.length];
      const pct = ((it.count / total) * 100).toFixed(0);
      return `<div class="drow"><i style="background:${color}"></i><span class="dlbl">${this.escaparHtml(it.key)}</span><b>${it.count} (${pct}%)</b></div>`;
    }).join('');
    return `<div class="donut-wrap"><svg viewBox="0 0 148 148" style="width:148px;height:148px;flex-shrink:0">${segs}<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="18" font-weight="700" fill="#0B192C">${total}</text></svg><div class="dleg">${leg}</div></div>`;
  },

  graficosHtml() {
    const d = GetMetricsQuery.data;
    if (!d) {
      return '<!DOCTYPE html><html><body style="font-family:Inter,Arial,sans-serif;color:#64748B;padding:24px">Cargando gráficos ejecutivos…</body></html>';
    }
    const bd = d.breakdown || {};
    const k = d.kpis || {};
    const prioColor = key => ({ CRITICAL: '#EF4444', HIGH: '#F59E0B', MEDIUM: '#2563EB', LOW: '#64748B' }[key] || '#2563EB');
    const mostrarDepto = !d.department && (bd.by_department || []).length > 0;
    const escRate = k.escalation_rate !== null && k.escalation_rate !== undefined ? `${k.escalation_rate}%` : '—';
    const reoRate = k.reopen_rate !== null && k.reopen_rate !== undefined ? `${k.reopen_rate}%` : '—';

    return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
      *{box-sizing:border-box}
      body{font-family:Inter,Arial,sans-serif;margin:0;padding:10px;background:#F8FAFC;color:#0F172A;font-size:12.5px}
      .grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}
      .full{grid-column:1 / -1}
      .card{background:#FFFFFF;border:1px solid #E2E8F0;border-radius:10px;padding:12px 14px}
      h4{margin:0 0 10px 0;color:#0B192C;font-size:13.5px;display:flex;justify-content:space-between;align-items:center}
      .sub{font-size:11px;font-weight:500;color:#64748B}
      .legend{display:flex;gap:14px;justify-content:center;margin-top:4px;font-size:11.5px;color:#475569}
      .legend i{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:5px}
      .brow{display:grid;grid-template-columns:125px 1fr 40px;gap:8px;align-items:center;margin-bottom:7px}
      .blbl{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#334155;font-weight:600;font-size:12px}
      .btrk{background:#F1F5F9;border-radius:6px;height:14px;overflow:hidden}
      .bbar{height:100%;border-radius:6px}
      .bval{text-align:right;font-weight:700;color:#0F172A;font-size:12px}
      .donut-wrap{display:flex;align-items:center;gap:14px}
      .dleg{flex:1;display:flex;flex-direction:column;gap:5px}
      .drow{display:flex;align-items:center;gap:6px;font-size:11.5px}
      .drow i{width:10px;height:10px;border-radius:3px;flex-shrink:0}
      .dlbl{flex:1;color:#334155}
      .pills{display:flex;gap:12px;margin-top:8px}
      .pill{flex:1;background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:8px 10px}
      .pill .k{font-size:11px;color:#64748B}
      .pill .v{font-size:16px;font-weight:700;color:#0B192C;margin-top:2px}
      .empty{color:#94A3B8;padding:16px 0;text-align:center}
    </style></head><body>
      <div class="grid">
        <div class="card full">
          <h4>Evolución diaria: Creados vs Resueltos <span class="sub">${this.escaparHtml(d.period?.start_date || '')} → ${this.escaparHtml(d.period?.end_date || '')} (${d.period?.days || 0} días)</span></h4>
          ${this.svgLineaTendencia(d.trend)}
        </div>
        <div class="card">
          <h4>Tickets por categoría</h4>
          ${this.htmlBarras(bd.by_category, () => '#2563EB')}
        </div>
        <div class="card">
          <h4>Tickets por prioridad</h4>
          ${this.htmlBarras(bd.by_priority, prioColor)}
          <div class="pills">
            <div class="pill"><div class="k">Tasa de escalamiento L2</div><div class="v">${escRate}</div></div>
            <div class="pill"><div class="k">Tasa de reapertura</div><div class="v">${reoRate}</div></div>
          </div>
        </div>
        <div class="card">
          <h4>Distribución por estado</h4>
          ${this.htmlDona(bd.by_status)}
        </div>
        ${mostrarDepto ? `<div class="card"><h4>Tickets por departamento</h4>${this.htmlBarras(bd.by_department, () => '#06B6D4')}</div>` : `<div class="card"><h4>Departamento filtrado</h4><div class="empty">Mostrando indicadores exclusivos para <b>${this.escaparHtml(d.department || '—')}</b>.</div></div>`}
      </div>
    </body></html>`;
  },
};
