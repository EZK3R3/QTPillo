import { describirEvento, type EventoParaDescribir } from './payload-custodia';

/** T15 — payload de custodia traducido por acción, sin datos personales, con las alarmas de guia-estados.md §4. */

const evento = (accion: string, payload: Record<string, unknown>, secuencia = 5, actorTipo = 'sistema'): EventoParaDescribir => ({
  secuencia,
  accion,
  actorTipo,
  payload,
});
const valor = (d: ReturnType<typeof describirEvento>, etiqueta: string) => d.lineas.find((l) => l.etiqueta === etiqueta)?.valor;

describe('describirEvento', () => {
  it('reporte_creado: origen traducido; alarma si no es la secuencia 1 o si el origen no coincide con el reporte', () => {
    const ok = describirEvento(evento('reporte_creado', { origen_captura: 'galeria', ciudad_id: '05001', aviso_legal_id: 'a'.repeat(36) }, 1), {
      origenCaptura: 'galeria',
    });
    expect(valor(ok, 'Origen de la captura')).toBe('Galería (modo demo)');
    expect(valor(ok, 'Ciudad (DANE)')).toBe('05001');
    expect(ok.alarmas).toEqual([]);
    const mal = describirEvento(evento('reporte_creado', { origen_captura: 'live' }, 3), { origenCaptura: 'galeria' });
    expect(mal.alarmas).toHaveLength(2);
  });

  it('expediente_asignado: alarma si el número no es el del expediente', () => {
    expect(describirEvento(evento('expediente_asignado', { numero_expediente: 'QTP-2026-000002' }), { numeroExpediente: 'QTP-2026-000002' }).alarmas).toEqual([]);
    expect(describirEvento(evento('expediente_asignado', { numero_expediente: 'QTP-2026-000009' }), { numeroExpediente: 'QTP-2026-000002' }).alarmas[0]).toContain(
      'QTP-2026-000009',
    );
  });

  it('evidencia_verificada: la huella que no coincide es alarma', () => {
    const d = describirEvento(evento('evidencia_verificada', { sha256: 'a'.repeat(64), hash_cliente_coincide: false }));
    expect(valor(d, 'Coincide con la huella del teléfono')).toBe('No');
    expect(d.alarmas[0]).toContain('cambió entre el dispositivo y el servidor');
    expect(d.lineas.map((l) => l.etiqueta).join(' ')).not.toContain('SHA-256');
  });

  it('estado_cambiado: etiquetas del personal y alarma fuera del ciclo de vida', () => {
    const ok = describirEvento(evento('estado_cambiado', { de: 'en_analisis', a: 'en_revision' }));
    expect(valor(ok, 'Cambio')).toBe('En análisis → En revisión');
    expect(ok.alarmas).toEqual([]);
    expect(describirEvento(evento('estado_cambiado', { de: 'en_analisis', a: 'aprobado' })).alarmas[0]).toContain('no está en el ciclo de vida');
  });

  it('score_calculado: escalado ×100, banda y alarma si difiere de la score card del mismo score_id', () => {
    const p = { score_id: 's1', score_x100: 9209, score_bruto_x100: 9209, decision_umbral: 'aceptar', vetos: 0, evidencias: 1, revision_sugerida: false };
    const ok = describirEvento(evento('score_calculado', p), { scoreVigente: { id: 's1', score: 92.09 } });
    expect(valor(ok, 'Evaluación de la evidencia')).toBe('92,09');
    expect(valor(ok, 'Banda')).toContain('revisión alta');
    expect(ok.alarmas).toEqual([]);
    expect(describirEvento(evento('score_calculado', p), { scoreVigente: { id: 's1', score: 60 } }).alarmas).toHaveLength(1);
    expect(describirEvento(evento('score_calculado', p), { scoreVigente: { id: 'otro', score: 60 } }).alarmas).toEqual([]);
  });

  it('decision_registrada: acción, código y vía; sin identificadores técnicos ni huella del motivo', () => {
    const d = describirEvento(
      evento('decision_registrada', {
        accion: 'aprobar',
        codigo_confirmado: 'C.02',
        literal_confirmado: 'a',
        categoria: '',
        via: 'api',
        score_id: 's1',
        hash_motivo: 'f'.repeat(64),
      }),
    );
    expect(valor(d, 'Acción')).toBe('Aprobar');
    expect(valor(d, 'Código confirmado')).toBe('C.02 literal a');
    expect(valor(d, 'Vía')).toBe('Servicio de custodia');
    expect(valor(d, 'Categoría')).toBeUndefined();
    expect(d.lineas.map((l) => l.etiqueta).join(' ')).not.toMatch(/^Motivo$/m);
    // Sin score card cargada no hay identificador técnico que mostrar y no hay alarma.
    expect(valor(d, 'Evaluación de referencia')).toBeUndefined();
    expect(d.lineas.some((l) => l.valor === 's1')).toBe(false);
    expect(d.lineas.map((l) => l.etiqueta).join(' ')).not.toContain('Huella');
    expect(d.alarmas).toEqual([]);
  });

  it('decision_registrada: evaluación de referencia con valor y banda si es la vigente; alarma si no; devolver lo explica', () => {
    const decision = (accion: string, score_id: string) => evento('decision_registrada', { accion, score_id, via: 'api' }, 20, 'validador');
    const vigente = { scoreVigente: { id: 's1', score: 99.99, banda: 'aceptar' } };
    const igual = describirEvento(decision('aprobar', 's1'), vigente);
    expect(valor(igual, 'Evaluación de referencia')).toBe('99,99 · Banda alta (revisión alta) (la vigente)');
    expect(igual.alarmas).toEqual([]);
    const otro = describirEvento(decision('rechazar', 's0'), vigente);
    expect(valor(otro, 'Evaluación de referencia')).toBeUndefined();
    expect(otro.alarmas).toEqual(['La decisión se registró con una evaluación que no es la vigente del expediente.']);
    const devuelto = describirEvento(decision('devolver', 's0'), vigente);
    expect(valor(devuelto, 'Evaluación de referencia')).toContain('corrida anterior');
    expect(devuelto.alarmas).toEqual([]);
    expect(valor(describirEvento(decision('devolver', ''), vigente), 'Evaluación de referencia')).toBe('Sin evaluación: se decidió sin una vigente');
  });

  it('evidencia_accedida: nombra la evidencia por su orden y alarma si un validador abre un original', () => {
    const contexto = { ordenEvidencia: { e1: 2 } };
    const ok = describirEvento(evento('evidencia_accedida', { evidencia_id: 'e1', tipo: 'redactada', motivo_codigo: 'consulta' }, 7, 'validador'), contexto);
    expect(valor(ok, 'Evidencia')).toBe('Evidencia 2');
    expect(valor(ok, 'Motivo')).toBe('Consulta de una derivada');
    expect(ok.alarmas).toEqual([]);
    expect(describirEvento(evento('evidencia_accedida', { evidencia_id: 'e1', tipo: 'original' }, 7, 'ia'), contexto).alarmas).toEqual([]);
    expect(describirEvento(evento('evidencia_accedida', { evidencia_id: 'e1', tipo: 'original' }, 7, 'validador'), contexto).alarmas).toHaveLength(1);
  });

  it('clasificacion_generada, neurocnt_estado y sellos traducidos', () => {
    const c = describirEvento(evento('clasificacion_generada', { fuente: 'neurocnt', codigo: 'C.24', literal: 'e', confianza_x10000: 8412, esquema_valido: true }));
    expect(valor(c, 'Fuente')).toBe('Análisis visual adicional');
    expect(valor(c, 'Código propuesto')).toBe('C.24 literal e');
    expect(valor(c, 'Confianza estimada')).toBe('0,84');
    expect(valor(describirEvento(evento('neurocnt_estado', { estado: 'completada_con_omisiones', intento: 1 })), 'Estado del análisis visual adicional')).toBe(
      'Completada con omisiones',
    );
    const sello = describirEvento(evento('sello_solicitado', { proveedor: 'opentimestamps', hash_sellado: 'a'.repeat(64) }));
    expect(valor(sello, 'Sello de tiempo')).toBe('Solicitado');
    expect(sello.lineas.map((l) => l.etiqueta).join(' ')).not.toContain('Proveedor');
    expect(sello.lineas.map((l) => l.etiqueta).join(' ')).not.toContain('Hash');
  });

  it('evidencias, corridas, derivadas y duplicados: tamaños, intentos, incompleto y evidencia por su orden', () => {
    const recibida = describirEvento(evento('evidencia_recibida', { orden: 2, sha256: 'a'.repeat(64), tamano_bytes: 135361, hash_cliente_presente: true }));
    expect(valor(recibida, 'Evidencia')).toBe('Evidencia 2');
    expect(valor(recibida, 'Tamaño')).toBe('132,2 KB');
    expect(valor(describirEvento(evento('evidencia_recibida', { tamano_bytes: 900 })), 'Tamaño')).toBe('900 B');
    expect(valor(describirEvento(evento('evidencia_recibida', { tamano_bytes: 3 * 1024 * 1024 })), 'Tamaño')).toBe('3,0 MB');
    expect(valor(describirEvento(evento('evidencia_recibida', {})), 'Tamaño')).toBe('—');
    expect(valor(describirEvento(evento('analisis_encolado', { version: 2, perfil_id: 'p1' })), 'Versión de la corrida')).toBe('2');
    const fallido = describirEvento(evento('analisis_fallido', { version: 1, intento: 3, error_codigo: 'W-TIMEOUT', resultado: 'incompleto' }));
    expect(valor(fallido, 'Intento')).toBe('3');
    expect(valor(fallido, 'Resultado')).toContain('señal bloqueante');
    expect(valor(fallido, 'Código de error')).toBeUndefined();
    expect(valor(describirEvento(evento('analisis_completado', { version: 1, intento: 1, error_codigo: '' })), 'Código de error')).toBeUndefined();
    const derivada = describirEvento(evento('evidencia_derivada_creada', { tipo: 'mapa_forense', derivada_de: 'e1', sha256: 'b'.repeat(64) }), { ordenEvidencia: { e1: 1 } });
    expect(valor(derivada, 'Tipo de derivada')).toBe('Mapa de análisis');
    expect(derivada.lineas.find((l) => l.etiqueta === 'Derivada de')).toEqual({ etiqueta: 'Derivada de', valor: 'Evidencia 1', mono: false });
    expect(describirEvento(evento('evidencia_derivada_creada', { derivada_de: 'otro' })).lineas[0]).toEqual({ etiqueta: 'Derivada de', valor: 'otro', mono: true });
    expect(valor(describirEvento(evento('duplicado_marcado', { duplicado_de: 'r2' })), 'Duplicado de')).toBe('r2');
  });

  it('acciones sin traducción específica: solo escalares, clave humanizada', () => {
    const d = describirEvento(evento('retencion_solicitada', { politica: 'p90', plazo_dias: 90, anidado: { x: 1 } }));
    expect(d.lineas).toEqual([
      { etiqueta: 'Politica', valor: 'p90', mono: false },
      { etiqueta: 'Plazo dias', valor: '90', mono: false },
    ]);
  });
});
