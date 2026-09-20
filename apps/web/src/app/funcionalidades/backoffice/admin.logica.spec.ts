import {
  ErrorAdmin,
  argumentosBorrador,
  leerVigencia,
  puedeCambiarRol,
  resolverDato,
  resolverRespuesta,
  traducirErrorAdmin,
  validarBorrador,
} from './admin.logica';

describe('leerVigencia (tstzrange)', () => {
  it('abierto por arriba y cerrado', () => {
    expect(leerVigencia('["2026-09-08 00:00:00+00",)')).toEqual({ desde: '2026-09-08T00:00:00.000Z', hasta: null });
    expect(leerVigencia('["2026-09-08 00:00:00+00","2026-09-13 12:30:00-05")')).toEqual({
      desde: '2026-09-08T00:00:00.000Z',
      hasta: '2026-09-13T17:30:00.000Z',
    });
    expect(leerVigencia(null)).toEqual({ desde: null, hasta: null });
    expect(leerVigencia('[infinity,"no es fecha")')).toEqual({ desde: null, hasta: null });
  });
});

describe('puedeCambiarRol', () => {
  it('nadie se cambia su propio rol ni elige el mismo', () => {
    expect(puedeCambiarRol('yo', 'yo', 'administrador', 'validador').permitido).toBe(false);
    expect(puedeCambiarRol('otro', 'yo', 'validador', 'validador').permitido).toBe(false);
    expect(puedeCambiarRol('otro', null, 'validador', 'ciudadano').permitido).toBe(false);
    expect(puedeCambiarRol('otro', 'yo', 'ciudadano', 'validador')).toEqual({ permitido: true, motivo: null });
  });
});

describe('argumentosBorrador y validarBorrador', () => {
  it('omite lo nulo para que la base copie el vigente y nunca envía la regla de agregación', () => {
    expect(argumentosBorrador({ clave: ' perfil-2026-10-v1 ', pipelineId: null, pesosId: null, umbralesId: null, bandasId: null, notas: '  ' })).toEqual({
      p_clave: 'perfil-2026-10-v1',
    });
    const args = argumentosBorrador({ clave: 'perfil-2026-10-v2', pipelineId: 'p1', pesosId: null, umbralesId: 'u1', bandasId: 'b1', notas: 'Ajuste de umbrales' });
    expect(args).toEqual({
      p_clave: 'perfil-2026-10-v2',
      p_configuracion_pipeline_id: 'p1',
      p_configuracion_umbrales_id: 'u1',
      p_configuracion_bandas_id: 'b1',
      p_notas: 'Ajuste de umbrales',
    });
    expect('p_regla_agregacion' in args).toBe(false);
  });

  it('exige la forma perfil-AAAA-MM-vN, clave nueva y notas acotadas', () => {
    const base = { pipelineId: null, pesosId: null, umbralesId: null, bandasId: null, notas: null };
    expect(validarBorrador({ ...base, clave: 'perfil-2026-10-v1' })).toEqual([]);
    expect(validarBorrador({ ...base, clave: 'perfil-2026-10' })[0]).toMatch(/perfil-AAAA-MM-vN/);
    expect(validarBorrador({ ...base, clave: 'perfil-2026-10-v1' }, ['perfil-2026-10-v1'])[0]).toMatch(/Ya existe/);
    expect(validarBorrador({ ...base, clave: 'perfil-2026-10-v1', notas: 'x'.repeat(2001) })[0]).toMatch(/2000/);
  });
});

describe('traducirErrorAdmin', () => {
  it.each([
    [{ message: 'sin_fila' }, 'ADM-SIN-FILA'],
    [{ code: 'P0001', message: 'rol_no_autorizado: solo un administrador puede cambiar perfiles.rol' }, 'ADM-ROL'],
    [{ code: '42501', message: 'publicar_perfil_no_autorizado: solo un administrador publica perfiles de ejecucion' }, 'ADM-ROL'],
    [{ code: 'P0002', message: 'perfil_vigente_inexistente: no hay perfil vigente que copiar' }, 'ADM-SIN-FILA'],
    [{ code: 'P0002', message: 'perfil_inexistente: 0000' }, 'ADM-SIN-FILA'],
    [{ code: 'P0002', message: 'cliente_integracion_inexistente: 0000' }, 'ADM-SIN-FILA'],
    [{ code: 'P0002', message: 'analisis_inexistente: 0000' }, 'ADM-SIN-FILA'],
    [{ code: 'P0002', message: 'clave_firma_inexistente: 0000' }, 'ADM-SIN-FILA'],
    [{ code: 'P0001', message: 'perfil_transicion_no_permitida: retirado -> vigente' }, 'ADM-TRANSICION'],
    [{ code: 'P0001', message: 'perfil_no_borrador: el perfil x esta en vigente; solo se publica un borrador' }, 'ADM-TRANSICION'],
    [{ code: 'P0001', message: 'perfil_vigente_inmutable: un perfil vigente solo admite cambios' }, 'ADM-INMUTABLE'],
    [{ code: 'P0001', message: 'perfil_sin_modelos: el perfil p es vigente sin modelo declarado para ocr_placa' }, 'ADM-DATOS'],
    [{ code: 'P0001', message: 'perfil_configuracion_incoherente: configuracion_pesos_id debe apuntar a pesos_senales' }, 'ADM-DATOS'],
    [{ code: '22023', message: 'analisis_no_reservable: solo se reserva una corrida pendiente del worker (en_proceso, worker)' }, 'ADM-NO-RESERVABLE'],
    [{ code: '22023', message: 'clave_publica_invalida: se espera una clave publica Ed25519 de 32 bytes en base64' }, 'ADM-CLAVE-INVALIDA'],
    [{ code: '22023', message: 'clave_ya_cerrada: la clave a reemplazar ya no esta vigente' }, 'ADM-CLAVE-CERRADA'],
    [{ code: '22023', message: 'metas_reto_duplicadas: familia, metrica, dimension_tipo y dimension_valor no se repiten' }, 'ADM-METAS-DUPLICADAS'],
    [{ code: '22023', message: 'configuracion_valor_invalido: el valor debe ser un objeto JSON' }, 'ADM-CONTRATO'],
    [{ code: '23514', message: 'new row violates check constraint "config_mapa_calor_esquema"' }, 'ADM-CONTRATO'],
    [{ code: '23505', message: 'duplicate key value violates unique constraint "clientes_integracion_nombre_key"' }, 'ADM-NOMBRE'],
    [{ code: '22023', message: 'cliente_integracion_scopes_invalidos: al menos un scope del catalogo de capacidades' }, 'ADM-VALOR'],
    [{ code: '22023', message: 'perfil_clave_invalida: se espera perfil-AAAA-MM-vN' }, 'ADM-VALOR'],
    [{ code: '23P01', message: 'conflicting key value violates exclusion constraint "perfiles_un_vigente"' }, 'ADM-SOLAPE'],
    [{ message: 'Failed to fetch' }, 'ADM-RED'],
    [{ code: '23503', message: 'fk' }, 'ADM-DATOS'],
    [{ code: '42501', message: 'publicar_corpus_cnt_no_autorizado: solo una persona administradora publica el corpus CNT' }, 'ADM-ROL'],
    [{ code: '40001', message: 'corpus_cnt_conflicto_concurrencia: la infraccion C.30 cambio desde que se preparo la publicacion' }, 'ADM-CONFLICTO'],
    [{ code: '40001', message: 'otro conflicto generico' }, 'ADM-CONFLICTO'],
    [{ code: 'P0001', message: 'corpus_cnt_clave_inmutable: el codigo de una infraccion no cambia' }, 'ADM-INMUTABLE'],
    [{ code: '55000', message: 'corpus_cnt_borrado_prohibido: una fila del corpus CNT se retira, nunca se borra' }, 'ADM-INMUTABLE'],
    [{ code: 'P0002', message: 'corpus_cnt_objetivo_inexistente: no existe la infraccion Z.99' }, 'ADM-DATOS'],
    [{ code: '22023', message: 'corpus_cnt_sin_cambios: la publicacion no modifica la infraccion C.30' }, 'ADM-VALOR'],
    [{ code: '22023', message: 'corpus_cnt_clave_desconocida: infraccion C.32 tiene claves no admitidas' }, 'ADM-VALOR'],
    [{ code: 'XX000', message: 'raro' }, 'ADM-DESC'],
    [null, 'ADM-DESC'],
  ])('%o → %s', (error, codigo) => {
    expect(traducirErrorAdmin(error).codigo).toBe(codigo);
  });

  it('conserva el detalle de la base en coherencia, transición, contrato y valores', () => {
    expect(traducirErrorAdmin({ code: 'P0001', message: 'perfil_sin_modelos: el perfil p es vigente sin modelo declarado para ocr_placa' }).mensaje).toContain(
      'sin modelo declarado para ocr_placa',
    );
    expect(traducirErrorAdmin({ code: 'P0001', message: 'perfil_no_borrador: el perfil p esta en vigente; solo se publica un borrador' }).mensaje).toContain('esta en vigente');
    expect(traducirErrorAdmin({ code: '22023', message: 'cliente_integracion_nombre_invalido: de 3 a 80 caracteres' }).mensaje).toContain('de 3 a 80 caracteres');
    expect(traducirErrorAdmin({ code: '22023', message: 'sin formato' }).mensaje).toMatch(/rechazó uno de los valores/);
    expect(traducirErrorAdmin({ code: '22023', message: 'configuracion_valor_invalido: el valor debe ser un objeto JSON' }).mensaje).toContain('objeto JSON');
  });
});

describe('ErrorAdmin, resolverRespuesta y resolverDato', () => {
  it('traduce el error de la respuesta, el de red y respeta un ErrorAdmin ya construido', async () => {
    await expect(resolverRespuesta(Promise.resolve({ data: null, error: { code: '42501', message: 'x_no_autorizado' } }))).rejects.toMatchObject({ codigo: 'ADM-ROL' });
    await expect(resolverRespuesta(Promise.reject(new TypeError('Failed to fetch')))).rejects.toMatchObject({ codigo: 'ADM-RED' });
    const propio = new ErrorAdmin('ADM-X', 'propio');
    await expect(resolverRespuesta(Promise.reject(propio))).rejects.toBe(propio);
    expect(ErrorAdmin.desde(propio)).toBe(propio);
    expect(ErrorAdmin.desde({ code: '23505', message: 'dup' })).toMatchObject({ codigo: 'ADM-NOMBRE', name: 'ErrorAdmin' });
  });

  it('resolverRespuesta admite un dato nulo (RPC void) y resolverDato lo rechaza', async () => {
    await expect(resolverRespuesta(Promise.resolve({ data: null, error: null }))).resolves.toBeNull();
    await expect(resolverDato(Promise.resolve({ data: 'id-1', error: null }))).resolves.toBe('id-1');
    await expect(resolverDato(Promise.resolve({ data: null, error: null }))).rejects.toMatchObject({ codigo: 'ADM-DESC' });
  });
});
