export default {
  guardandoRag: false,
  guardandoReglas: false,

  tienePermisoLectura() {
    const p = appsmith.store.user?.permissions || [];
    return p.includes('analytics:read') || p.includes('config:write');
  },

  puedeEditar() {
    return (appsmith.store.user?.permissions || []).includes('config:write');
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
    if (!this.tienePermisoLectura()) {
      showAlert('Solo el Líder de TI puede consultar o calibrar los parámetros RAG y reglas de negocio.', 'warning');
      navigateTo('Inicio');
      return;
    }
    await this.cargarTodo();
  },

  async cargarTodo() {
    await Promise.all([this.cargarRag(), this.cargarReglas()]);
  },

  async cargarRag() {
    try {
      const r = await this.ejecutar(GetRagQuery);
      await storeValue('ragDraft', {
        similarity_threshold: r.similarity_threshold,
        self_service_threshold: r.self_service_threshold,
        retrieval_top_k: r.retrieval_top_k,
        strict_grounding: r.strict_grounding,
      });
      resetWidget('ContRag', true);
    } catch (e) {
      if (this.esCodigo(GetRagQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(GetRagQuery, 'No pudimos cargar los parámetros RAG.'), 'error');
    }
  },

  async cargarReglas() {
    try {
      const r = await this.ejecutar(GetRulesQuery);
      await storeValue('rulesDraft', {
        sla_hours: { ...(r.sla_hours || {}) },
        auto_assignment_enabled: r.auto_assignment_enabled,
        inactivity_release_minutes: r.inactivity_release_minutes,
        auto_close_resolved_hours: r.auto_close_resolved_hours,
      });
      resetWidget('ContReglas', true);
    } catch (e) {
      if (this.esCodigo(GetRulesQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(GetRulesQuery, 'No pudimos cargar las reglas de negocio.'), 'error');
    }
  },

  num(val) {
    if (val === null || val === undefined || val === '') return NaN;
    return Number(val);
  },

  maxDosDecimales(n) {
    return Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
  },

  errorRag() {
    const lim = GetRagQuery.data?.limits || {};
    const simMin = lim.similarity_threshold?.min ?? 0.50;
    const simMax = lim.similarity_threshold?.max ?? 0.95;
    const selfMax = lim.self_service_threshold?.max ?? 0.99;
    const topMin = lim.retrieval_top_k?.min ?? 1;
    const topMax = lim.retrieval_top_k?.max ?? 10;

    const sim = this.num(InputSimThreshold.text);
    const selfT = this.num(InputSelfServiceThreshold.text);
    const topK = this.num(InputTopK.text);

    if (Number.isNaN(sim) || sim < simMin || sim > simMax) {
      return `El umbral de similitud debe estar entre ${simMin.toFixed(2)} y ${simMax.toFixed(2)}.`;
    }
    if (!this.maxDosDecimales(sim)) {
      return 'El umbral de similitud admite como máximo 2 decimales.';
    }
    if (Number.isNaN(selfT) || selfT < sim || selfT > selfMax) {
      return `El umbral de autoservicio debe ser mayor o igual al umbral de similitud (${sim.toFixed(2)}) y hasta ${selfMax.toFixed(2)}.`;
    }
    if (!this.maxDosDecimales(selfT)) {
      return 'El umbral de autoservicio admite como máximo 2 decimales.';
    }
    if (!Number.isInteger(topK) || topK < topMin || topK > topMax) {
      return `Top-K debe ser un número entero entre ${topMin} y ${topMax}.`;
    }
    return '';
  },

  avisoSimilitudBaja() {
    const warn = GetRagQuery.data?.limits?.similarity_threshold?.warning_below ?? 0.65;
    const sim = this.num(InputSimThreshold.text);
    if (!Number.isNaN(sim) && sim < warn && !this.errorRag()) {
      return `Aviso: un umbral inferior a ${warn.toFixed(2)} puede aceptar fragmentos poco precisos.`;
    }
    return '';
  },

  async guardarRag() {
    if (this.guardandoRag || !this.puedeEditar()) return;
    const err = this.errorRag();
    if (err) {
      showAlert(err, 'warning');
      return;
    }
    const body = {
      similarity_threshold: Number(this.num(InputSimThreshold.text).toFixed(2)),
      self_service_threshold: Number(this.num(InputSelfServiceThreshold.text).toFixed(2)),
      retrieval_top_k: Math.trunc(this.num(InputTopK.text)),
      strict_grounding: Boolean(SwStrictGrounding.isSwitchedOn),
    };
    this.guardandoRag = true;
    try {
      const r = await this.ejecutar(PutRagQuery, { body });
      await storeValue('ragDraft', {
        similarity_threshold: r.similarity_threshold,
        self_service_threshold: r.self_service_threshold,
        retrieval_top_k: r.retrieval_top_k,
        strict_grounding: r.strict_grounding,
      });
      await this.ejecutar(GetRagQuery);
      resetWidget('ContRag', true);
      showAlert('Parámetros RAG actualizados correctamente.', 'success');
    } catch (e) {
      if (this.esCodigo(PutRagQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(PutRagQuery, 'No pudimos guardar los parámetros RAG.'), 'error');
    } finally {
      this.guardandoRag = false;
    }
  },

  async restablecerRag() {
    const defs = GetRagQuery.data?.defaults;
    if (!defs) return;
    await storeValue('ragDraft', { ...defs });
    resetWidget('ContRag', true);
    showAlert('Valores RAG por defecto cargados. Pulsa "Guardar parámetros RAG" para aplicarlos.', 'info');
  },

  errorReglas() {
    const lim = GetRulesQuery.data?.limits || {};
    const slaMin = lim.sla_hours?.min ?? 1;
    const slaMax = lim.sla_hours?.max ?? 720;
    const inMin = lim.inactivity_release_minutes?.min ?? 5;
    const inMax = lim.inactivity_release_minutes?.max ?? 1440;
    const clMin = lim.auto_close_resolved_hours?.min ?? 1;
    const clMax = lim.auto_close_resolved_hours?.max ?? 720;
    const slaOrder = lim.sla_order || 'CRITICAL <= HIGH <= MEDIUM <= LOW';

    const c = this.num(InputSlaCritical.text);
    const h = this.num(InputSlaHigh.text);
    const m = this.num(InputSlaMedium.text);
    const l = this.num(InputSlaLow.text);
    const inact = this.num(InputInactividad.text);
    const cierre = this.num(InputCierreAuto.text);

    for (const [nombre, val] of [['CRITICAL', c], ['HIGH', h], ['MEDIUM', m], ['LOW', l]]) {
      if (!Number.isInteger(val) || val < slaMin || val > slaMax) {
        return `El SLA de ${nombre} debe ser un entero entre ${slaMin} y ${slaMax} horas.`;
      }
    }
    if (!(c <= h && h <= m && m <= l)) {
      return `Los plazos SLA deben cumplir: ${slaOrder}.`;
    }
    if (!Number.isInteger(inact) || inact < inMin || inact > inMax) {
      return `El tiempo de inactividad debe ser un entero entre ${inMin} y ${inMax} minutos.`;
    }
    if (!Number.isInteger(cierre) || cierre < clMin || cierre > clMax) {
      return `El cierre automático debe ser un entero entre ${clMin} y ${clMax} horas.`;
    }
    return '';
  },

  async guardarReglas() {
    if (this.guardandoReglas || !this.puedeEditar()) return;
    const err = this.errorReglas();
    if (err) {
      showAlert(err, 'warning');
      return;
    }
    const body = {
      sla_hours: {
        CRITICAL: Math.trunc(this.num(InputSlaCritical.text)),
        HIGH: Math.trunc(this.num(InputSlaHigh.text)),
        MEDIUM: Math.trunc(this.num(InputSlaMedium.text)),
        LOW: Math.trunc(this.num(InputSlaLow.text)),
      },
      auto_assignment_enabled: Boolean(SwAutoAsignacion.isSwitchedOn),
      inactivity_release_minutes: Math.trunc(this.num(InputInactividad.text)),
      auto_close_resolved_hours: Math.trunc(this.num(InputCierreAuto.text)),
    };
    this.guardandoReglas = true;
    try {
      const r = await this.ejecutar(PutRulesQuery, { body });
      await storeValue('rulesDraft', {
        sla_hours: { ...(r.sla_hours || {}) },
        auto_assignment_enabled: r.auto_assignment_enabled,
        inactivity_release_minutes: r.inactivity_release_minutes,
        auto_close_resolved_hours: r.auto_close_resolved_hours,
      });
      await this.ejecutar(GetRulesQuery);
      resetWidget('ContReglas', true);
      showAlert('Reglas de negocio y SLA actualizadas correctamente.', 'success');
    } catch (e) {
      if (this.esCodigo(PutRulesQuery, 401)) return Sesion.expulsar('Tu sesión expiró. Vuelve a iniciar sesión.');
      showAlert(this.detalle(PutRulesQuery, 'No pudimos guardar las reglas de negocio.'), 'error');
    } finally {
      this.guardandoReglas = false;
    }
  },

  async restablecerReglas() {
    const defs = GetRulesQuery.data?.defaults;
    if (!defs) return;
    await storeValue('rulesDraft', {
      sla_hours: { ...(defs.sla_hours || {}) },
      auto_assignment_enabled: defs.auto_assignment_enabled,
      inactivity_release_minutes: defs.inactivity_release_minutes,
      auto_close_resolved_hours: defs.auto_close_resolved_hours,
    });
    resetWidget('ContReglas', true);
    showAlert('Valores por defecto cargados. Pulsa "Guardar reglas" para aplicarlos.', 'info');
  },

  formatearFecha(iso) {
    if (!iso) return '—';
    return new Date(iso).toLocaleString('es-PE', { dateStyle: 'medium', timeStyle: 'short' });
  },

  pieRag() {
    const d = GetRagQuery.data;
    if (!d) return 'Cargando configuración RAG…';
    if (d.is_default || !d.updated_at) return 'Usando valores por defecto del sistema.';
    return `Última modificación: ${this.formatearFecha(d.updated_at)} por ${d.updated_by_name || 'Líder de TI'}`;
  },

  pieReglas() {
    const d = GetRulesQuery.data;
    if (!d) return 'Cargando reglas de negocio…';
    if (d.is_default || !d.updated_at) return 'Usando valores por defecto del sistema.';
    return `Última modificación: ${this.formatearFecha(d.updated_at)} por ${d.updated_by_name || 'Líder de TI'}`;
  },
};
