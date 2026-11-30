export default {
  PESTANAS: {
    'Mi cola': 'mine',
    'Pendientes de asignación': 'unassigned',
    'Escalados': 'escalated',
    'Alta certeza': 'high_certainty',
  },
  ID_REFRESCO: 'refresco-mesa',

  tienePermiso() {
    return (appsmith.store.user?.permissions || []).includes('tickets:manage');
  },

  puedeAtenderL1() {
    return (appsmith.store.user?.permissions || []).includes('tickets:attend_l1');
  },

  puedeResolverL2() {
    return (appsmith.store.user?.permissions || []).includes('tickets:resolve_escalated');
  },

  puedeAprobarPrevia() {
    const st = appsmith.store.previewTicket?.status;
    if (st === 'ESCALATED_L2') return this.puedeResolverL2();
    return this.tienePermiso();
  },

  async cambiarDisponibilidad(disponible) {
    const usuario = appsmith.store.user;
    if (!usuario || !this.puedeAtenderL1()) return;
    const nuevo = disponible ? 'AVAILABLE' : 'UNAVAILABLE';
    const anterior = usuario.availability_status || 'AVAILABLE';
    if (nuevo === anterior) return;
    await storeValue('user', { ...usuario, availability_status: nuevo });
    try {
      await this.ejecutar(DisponibilidadQuery, { estado: nuevo });
      showAlert(disponible ? 'Ahora estás disponible para recibir tickets.' : 'Ahora estás no disponible: no recibirás tickets nuevos.', 'success');
    } catch (e) {
      if (this.esCodigo(DisponibilidadQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      await storeValue('user', { ...appsmith.store.user, availability_status: anterior });
      showAlert(this.detalle(DisponibilidadQuery, 'No pudimos cambiar tu disponibilidad.'), 'error');
    }
  },

  scope() {
    return this.PESTANAS[TabsBandeja.selectedTab] || 'mine';
  },

  esAltaCerteza() {
    return this.scope() === 'high_certainty';
  },

  rutaCola(params) {
    const q = Object.entries(params)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
      .join('&');
    return q ? `queue?${q}` : 'queue';
  },

  async alCargar() {
    if (appsmith.mode === 'EDIT') {
      if (appsmith.store.accessToken) await this.refrescar();
      return;
    }
    await Sesion.verificar();
    if (!appsmith.store.accessToken) return;
    if (!this.tienePermiso()) {
      showAlert('La Mesa de ayuda es solo para analistas y especialistas.', 'warning');
      navigateTo('Inicio');
      return;
    }
    await this.metricas();
    await this.cargar();
    clearInterval(this.ID_REFRESCO);
    setInterval(() => this.refrescar(), 60000, this.ID_REFRESCO);
  },

  detalle(query, porDefecto) {
    let data = query.data;
    if (typeof data === 'string') {
      try { data = JSON.parse(data); } catch (e) { data = null; }
    }
    return (data && data.detail) || porDefecto;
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

  async cargar() {
    const sc = this.scope();
    const alta = sc === 'high_certainty';
    const ordenElegido = SelectOrden.selectedOptionValue;
    const sort = ordenElegido || (alta ? 'certainty' : 'sla');
    const params = {
      scope: alta ? 'all' : sc,
      priority: SelectPrioridad.selectedOptionValue,
      search: (InputBuscar.text || '').trim(),
      sort,
      page: TablaCola.pageNo || 1,
      size: Math.min(Math.max(TablaCola.pageSize || 10, 1), 100),
    };
    if (alta) {
      params.ready_to_approve = 'true';
      if (SelectCerteza.selectedOptionValue) {
        params.min_certainty = SelectCerteza.selectedOptionValue;
      }
    }
    try {
      await this.ejecutar(ColaQuery, { ruta: this.rutaCola(params) });
    } catch (e) {
      if (this.esCodigo(ColaQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(ColaQuery, 400) && params.page > 1) {
        resetWidget('TablaCola', true);
        await this.ejecutar(ColaQuery, { ruta: this.rutaCola({ ...params, page: 1 }) });
        return;
      }
      showAlert(this.detalle(ColaQuery, 'No pudimos cargar la bandeja.'), 'error');
    }
  },

  async metricas() {
    const consultas = {
      mine: { scope: 'mine', size: 1 },
      unassigned: { scope: 'unassigned', size: 1 },
      escalated: { scope: 'escalated', size: 1 },
      critical: { scope: 'unassigned', priority: 'CRITICAL', size: 1 },
      high_certainty: { scope: 'all', ready_to_approve: 'true', size: 1 },
    };
    const totales = {};
    for (const [clave, params] of Object.entries(consultas)) {
      try {
        const r = await this.ejecutar(ConteoQuery, { ruta: this.rutaCola(params) });
        totales[clave] = r.total;
      } catch (e) {
        totales[clave] = null;
      }
    }
    await storeValue('mesaMetricas', totales);
    await storeValue('cargaL1', totales.mine);
  },

  async refrescar() {
    await this.cargar();
    await this.metricas();
  },

  async cambiarPestana() {
    resetWidget('TablaCola', true);
    resetWidget('SelectOrden', true);
    await this.cargar();
  },

  async cambiarPagina() {
    await this.cargar();
  },

  async filtrar() {
    resetWidget('TablaCola', true);
    await this.cargar();
  },

  async atender(fila) {
    try {
      await this.ejecutar(AtenderQuery, { id: fila._id });
      showAlert(`Tomaste ${fila.codigo}. Ya está en tu cola.`, 'success');
    } catch (e) {
      if (this.esCodigo(AtenderQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(AtenderQuery, 422)) {
        showAlert(`Otro analista ya tomó ${fila.codigo}.`, 'warning');
      } else {
        showAlert(this.detalle(AtenderQuery, 'No pudimos tomar el ticket.'), 'error');
      }
    }
    await this.refrescar();
  },

  async tomarEscalado(fila) {
    try {
      await this.ejecutar(ReclamarQuery, { id: fila._id });
      showAlert(`Tomaste el ticket escalado ${fila.codigo}.`, 'success');
      await this.refrescar();
      navigateTo('Espacio HITL', { ticketId: fila._id }, 'SAME_WINDOW');
    } catch (e) {
      if (this.esCodigo(ReclamarQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      if (this.esCodigo(ReclamarQuery, 409)) {
        showAlert(this.detalle(ReclamarQuery, 'Otro especialista ya tomó este ticket.'), 'warning');
      } else {
        showAlert(this.detalle(ReclamarQuery, 'No pudimos tomar el ticket escalado.'), 'error');
      }
      await this.refrescar();
    }
  },

  async abrirVistaPrevia(fila) {
    await storeValue('previewTicket', {
      id: fila._id,
      code: fila.codigo,
      title: fila.asunto,
      status: fila.estado,
      certainty: fila._certainty_num,
    });
    try {
      await this.ejecutar(DiagnosticoPreviewQuery, { id: fila._id });
      showModal('ModalVistaPrevia');
    } catch (e) {
      if (this.esCodigo(DiagnosticoPreviewQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(DiagnosticoPreviewQuery, 'No pudimos cargar la vista previa del diagnóstico.'), 'error');
    }
  },

  async aprobarDesdePrevia() {
    const diagId = DiagnosticoPreviewQuery.data?.diagnosis_id;
    const t = appsmith.store.previewTicket;
    if (!diagId || !t) return;
    try {
      await this.ejecutar(RevisarPreviewQuery, { diagnosisId: diagId, body: { decision: 'APPROVE' } });
      closeModal('ModalVistaPrevia');
      showAlert(`Respuesta aprobada. ${t.code} quedó resuelto.`, 'success');
      await this.refrescar();
    } catch (e) {
      if (this.esCodigo(RevisarPreviewQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(RevisarPreviewQuery, 'No pudimos aprobar la respuesta.'), this.esCodigo(RevisarPreviewQuery, 4) ? 'warning' : 'error');
      await this.refrescar();
    }
  },

  textoResumenPrevia() {
    const d = DiagnosticoPreviewQuery.data;
    if (!d) return 'Cargando diagnóstico…';
    const ans = d.final_answer || d.ai_answer || {};
    return ans.summary || 'Sin resumen disponible.';
  },

  textoPasosPrevia() {
    const d = DiagnosticoPreviewQuery.data;
    const ans = d?.final_answer || d?.ai_answer || {};
    return (ans.steps || []).map((s, i) => `${i + 1}. ${s}`).join('\n') || '—';
  },

  textoFuentesPrevia() {
    const fuentes = DiagnosticoPreviewQuery.data?.ai_answer?.sources || [];
    if (!fuentes.length) return 'Sin citas de manuales.';
    return fuentes.map(f => `[${f.reference}] ${f.citation} (similitud ${(f.similarity * 100).toFixed(0)}%)`).join('\n');
  },

  etiquetaAccionPrimaria(fila) {
    const sc = this.scope();
    if (sc === 'unassigned') return 'Atender';
    if (sc === 'escalated') return 'Tomar';
    if (sc === 'high_certainty') return 'Vista previa';
    return 'Atender';
  },

  mostrarAccionPrimaria(fila) {
    const sc = this.scope();
    if (sc === 'unassigned') return this.puedeAtenderL1();
    if (sc === 'escalated') return this.puedeResolverL2() && !fila._assigned_specialist_id;
    if (sc === 'high_certainty') return fila._ready === 'SI';
    return false;
  },

  async accionPrimaria(fila) {
    const sc = this.scope();
    if (sc === 'unassigned') return this.atender(fila);
    if (sc === 'escalated') return this.tomarEscalado(fila);
    if (sc === 'high_certainty') return this.abrirVistaPrevia(fila);
  },

  etiquetaAccionAbrir(fila) {
    if (this.scope() === 'escalated' && this.puedeResolverL2()) {
      if (fila._assigned_specialist_id && fila._assigned_specialist_id === appsmith.store.user?.id) {
        return 'Abrir';
      }
      return 'Ver';
    }
    return 'Ver';
  },

  verDetalle(fila) {
    const params = { ticketId: fila._id };
    if (this.esAltaCerteza()) {
      params.highCertainty = 'true';
      if (SelectCerteza.selectedOptionValue) {
        params.minCertainty = SelectCerteza.selectedOptionValue;
      }
    }
    navigateTo('Espacio HITL', params, 'SAME_WINDOW');
  },

  antiguedad(fecha) {
    if (!fecha) return '—';
    const min = Math.max(0, Math.round((Date.now() - new Date(fecha).getTime()) / 60000));
    if (min < 60) return `hace ${min} min`;
    if (min < 1440) return `hace ${Math.floor(min / 60)} h`;
    return `hace ${Math.floor(min / 1440)} d`;
  },

  formatearSla(sla) {
    if (!sla) return '—';
    if (sla.status === 'MET') return 'Cumplido';
    if (sla.status === 'MISSED') return 'Incumplido';
    const mins = sla.remaining_minutes;
    if (mins === null || mins === undefined) return sla.status || '—';
    const abs = Math.abs(Math.round(mins));
    const h = Math.floor(abs / 60);
    const m = abs % 60;
    const dur = h > 0 ? `${h} h ${m} min` : `${m} min`;
    return mins < 0 ? `vencido hace ${dur}` : `vence en ${dur}`;
  },

  colorSla(estado) {
    return {
      ON_TRACK: '#10B981',
      MET: '#10B981',
      AT_RISK: '#F59E0B',
      BREACHED: '#EF4444',
      MISSED: '#EF4444',
    }[estado] || '#64748B';
  },

  colorCerteza(pct) {
    if (pct === null || pct === undefined || pct === '') return '#64748B';
    const n = Number(pct);
    if (n >= 90) return '#10B981';
    if (n >= 70) return '#2563EB';
    return '#F59E0B';
  },

  filas() {
    const sc = this.scope();
    return (ColaQuery.data?.items || []).map(t => {
      const pct = t.certainty_percent;
      const certezaTxt = pct !== null && pct !== undefined
        ? `${t.ready_to_approve ? '✓ ' : ''}${pct}%`
        : '';
      const responsable = sc === 'escalated' || t.status === 'ESCALATED_L2'
        ? (t.assigned_specialist_name || 'Libre')
        : (t.assigned_analyst_name || 'Sin asignar');
      return {
        _id: t.id,
        _assigned_specialist_id: t.assigned_specialist_id || '',
        _sla_status: t.sla?.status || '',
        _certainty_num: pct ?? '',
        _ready: t.ready_to_approve ? 'SI' : 'NO',
        codigo: t.code,
        asunto: t.title,
        prioridad: t.priority,
        sla: this.formatearSla(t.sla),
        certeza: certezaTxt,
        estado: t.status,
        grupo: t.escalated_group || '—',
        responsable,
        solicitante: t.reporter_name || '—',
        antiguedad: this.antiguedad(sc === 'escalated' ? t.updated_at : t.created_at),
      };
    });
  },

  mensajeVacio() {
    const filtros = SelectPrioridad.selectedOptionValue || (InputBuscar.text || '').trim() || (this.esAltaCerteza() && SelectCerteza.selectedOptionValue);
    if (filtros) return 'Ningún ticket coincide con los filtros.';
    return {
      mine: this.puedeAtenderL1()
        ? 'No tienes tickets asignados. Toma uno desde Pendientes de asignación.'
        : 'No tienes tickets escalados tomados. Abre la pestaña Escalados para tomar uno.',
      unassigned: 'No hay tickets esperando asignación.',
      escalated: 'No hay tickets escalados a Nivel 2 para tu grupo.',
      high_certainty: 'No hay tickets de alta certeza pendientes de aprobación.',
    }[this.scope()];
  },
};
