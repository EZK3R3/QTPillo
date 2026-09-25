import { etiquetaPersonal, transicionPermitida } from '../estados/estados-guia';
import { formatearNumero } from '../ui/formato-es-co';

/**
 * Traducción del `payload` de `custodia_eventos` a filas legibles para el personal, con las señales de alarma de
 * guia-estados.md §4 que se pueden comprobar sin salir del expediente. El payload ya viene sin datos personales (lo
 * impone `custodia_payload_valido()` en la base: ni placa, ni motivo, ni correo…); aquí además solo se pintan valores
 * escalares acotados. Nada de esto llega nunca al ciudadano.
 */

export type ValorPayload = Readonly<Record<string, unknown>>;

export interface LineaPayload {
  readonly etiqueta: string;
  readonly valor: string;
  /** Hashes e identificadores: monoespaciado y truncado en la vista (valor completo en `title`). */
  readonly mono?: boolean;
}

export interface EventoParaDescribir {
  readonly secuencia: number;
  readonly accion: string;
  readonly actorTipo: string;
  readonly payload: ValorPayload;
}

/** Lo que el expediente sabe y el payload debería repetir; cada dato ausente desactiva su comprobación. */
export interface ContextoCadena {
  readonly numeroExpediente?: string | null;
  readonly origenCaptura?: string | null;
  /**
   * Score vigente de la score card (0..100) con su banda (`decision_umbral`), para cotejar `score_calculado` del mismo
   * `score_id` y el score de referencia de `decision_registrada`.
   */
  readonly scoreVigente?: { readonly id: string; readonly score: number; readonly banda?: string | null } | null;
  /** Órdenes de las evidencias originales por id, para nombrar «Evidencia 2» en lugar de un uuid. */
  readonly ordenEvidencia?: Readonly<Record<string, number>>;
}

export interface DetalleEvento {
  readonly lineas: readonly LineaPayload[];
  readonly alarmas: readonly string[];
}

const ORIGEN: Readonly<Record<string, string>> = {
  live: 'Cámara en vivo',
  galeria: 'Galería (modo demo)',
  desconocido: 'Desconocido',
};

const TIPO_EVIDENCIA: Readonly<Record<string, string>> = {
  original: 'Original',
  redactada: 'Redactada',
  miniatura: 'Miniatura',
  mapa_forense: 'Mapa forense',
};

const FUENTE: Readonly<Record<string, string>> = {
  vlm: 'VLM',
  motor_reglas: 'Motor de reglas',
  neurocnt: 'NeuroCNT',
  humano: 'Validación humana',
};

const ACCION_DECISION: Readonly<Record<string, string>> = {
  aprobar: 'Aprobar',
  rechazar: 'Rechazar',
  devolver: 'Devolver',
  marcar_duplicado: 'Marcar duplicado',
};

const CATEGORIA: Readonly<Record<string, string>> = {
  evidencia_insuficiente: 'Evidencia insuficiente',
  fraude_sospechado: 'Sospecha de manipulación',
  no_es_infraccion: 'No es una infracción',
  duplicado: 'Duplicado',
  datos_incompletos: 'Datos incompletos',
  fuera_de_jurisdiccion: 'Fuera de jurisdicción',
  otro: 'Otro',
};

const VIA: Readonly<Record<string, string>> = { backoffice: 'Backoffice', api: 'API de custodia', mcp: 'Integración (MCP)' };

const BANDA: Readonly<Record<string, string>> = {
  descartar: 'Banda baja (descartar)',
  revisar: 'Banda media (revisar)',
  aceptar: 'Banda alta (IA: evidencia auténtica)',
};

const NEUROCNT: Readonly<Record<string, string>> = {
  pendiente: 'Pendiente',
  en_proceso: 'En proceso',
  completada: 'Completada',
  completada_con_omisiones: 'Completada con omisiones',
  fallida_reintentable: 'Fallida (se reintenta)',
  fallida_definitiva: 'Fallida definitiva',
};

const PROVEEDOR: Readonly<Record<string, string>> = { opentimestamps: 'OpenTimestamps', rfc3161: 'RFC 3161' };

/** Motivos de acceso (`registrar_acceso_evidencia`). */
const MOTIVO_ACCESO: Readonly<Record<string, string>> = {
  consulta: 'Consulta de una derivada',
  peritaje_judicial: 'Peritaje judicial',
  auditoria_custodia: 'Auditoría de custodia',
  investigacion_fraude: 'Investigación de fraude',
};

/** Actores que pueden abrir un original sin alarma: la administración (con motivo) y el propio análisis. */
const ACTORES_ORIGINAL = new Set(['administrador', 'ia', 'sistema']);

const texto = (p: ValorPayload, clave: string): string | null => {
  const v = p[clave];
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, 200) : null;
};
const entero = (p: ValorPayload, clave: string): number | null => {
  const v = p[clave];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
};
const booleano = (p: ValorPayload, clave: string): boolean | null => {
  const v = p[clave];
  return typeof v === 'boolean' ? v : null;
};
const siNo = (v: boolean | null): string => (v === null ? '—' : v ? 'Sí' : 'No');

function tamano(bytes: number | null): string {
  if (bytes === null) return '—';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${formatearNumero(bytes / 1024, 1)} KB`;
  return `${formatearNumero(bytes / (1024 * 1024), 1)} MB`;
}

function evidencia(id: string | null, contexto: ContextoCadena): string | null {
  if (!id) return null;
  const orden = contexto.ordenEvidencia?.[id];
  return orden ? `Evidencia ${orden}` : id;
}

/** Filas genéricas para acciones sin traducción específica: solo escalares, con la clave humanizada. */
function genericas(p: ValorPayload): LineaPayload[] {
  return Object.entries(p)
    .filter(([, v]) => ['string', 'number', 'boolean'].includes(typeof v))
    .map(([k, v]) => ({
      etiqueta: k.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()),
      valor: typeof v === 'boolean' ? siNo(v) : String(v).slice(0, 200),
      mono: typeof v === 'string' && /^[0-9a-f-]{32,}$/i.test(v),
    }));
}

/**
 * Filas y alarmas de un evento. Las alarmas son comprobaciones deterministas de guia-estados.md §4 (secuencia de
 * `reporte_creado`, número de `expediente_asignado`, `hash_cliente_coincide`, transición fuera del diagrama, score
 * distinto del de la score card, original abierto por un actor no esperado). La firma se comprueba aparte.
 */
export function describirEvento(evento: EventoParaDescribir, contexto: ContextoCadena = {}): DetalleEvento {
  const p = evento.payload ?? {};
  const lineas: LineaPayload[] = [];
  const alarmas: string[] = [];
  const agregar = (etiqueta: string, valor: string | null | undefined, mono = false) => {
    if (valor !== null && valor !== undefined && valor !== '') lineas.push({ etiqueta, valor, mono });
  };

  switch (evento.accion) {
    case 'reporte_creado': {
      const origen = texto(p, 'origen_captura');
      agregar('Origen de la captura', origen ? (ORIGEN[origen] ?? origen) : null);
      agregar('Ciudad (DANE)', texto(p, 'ciudad_id') ?? 'Fuera de las ciudades activas');
      agregar('Aviso legal aceptado', texto(p, 'aviso_legal_id'), true);
      if (evento.secuencia !== 1) alarmas.push(`El nacimiento del expediente no es la secuencia 1 (es la #${evento.secuencia}).`);
      if (origen && contexto.origenCaptura && origen !== contexto.origenCaptura) {
        alarmas.push(`El origen registrado en la cadena (${ORIGEN[origen] ?? origen}) no coincide con el del reporte.`);
      }
      break;
    }
    case 'expediente_asignado': {
      const numero = texto(p, 'numero_expediente');
      agregar('Número asignado', numero, true);
      if (numero && contexto.numeroExpediente && numero !== contexto.numeroExpediente) {
        alarmas.push(`El número de la cadena (${numero}) no es el del expediente (${contexto.numeroExpediente}).`);
      }
      break;
    }
    case 'evidencia_recibida':
      agregar('Evidencia', entero(p, 'orden') !== null ? `Evidencia ${entero(p, 'orden')}` : null);
      agregar('SHA-256 del original', texto(p, 'sha256'), true);
      agregar('Tamaño', tamano(entero(p, 'tamano_bytes')));
      agregar('El teléfono declaró su propia huella', siNo(booleano(p, 'hash_cliente_presente')));
      break;
    case 'evidencia_verificada': {
      const coincide = booleano(p, 'hash_cliente_coincide');
      agregar('SHA-256 recalculado', texto(p, 'sha256'), true);
      agregar('Coincide con la huella del teléfono', coincide === null ? 'Sin huella del teléfono' : siNo(coincide));
      if (coincide === false) alarmas.push('La huella del teléfono no coincide: el archivo cambió entre el dispositivo y el servidor.');
      break;
    }
    case 'analisis_encolado':
      agregar('Versión de la corrida', entero(p, 'version')?.toString());
      agregar('Perfil de ejecución', texto(p, 'perfil_id'), true);
      break;
    case 'analisis_iniciado':
    case 'analisis_completado':
    case 'analisis_fallido':
    case 'analisis_reintentado':
      agregar('Versión de la corrida', entero(p, 'version')?.toString());
      agregar('Intento', entero(p, 'intento')?.toString());
      agregar('Código de error', texto(p, 'error_codigo'), true);
      if (texto(p, 'resultado') === 'incompleto') agregar('Resultado', 'Incompleto: una señal bloqueante no pudo calcularse');
      break;
    case 'evidencia_derivada_creada': {
      const tipo = texto(p, 'tipo');
      agregar('Tipo de derivada', tipo ? (TIPO_EVIDENCIA[tipo] ?? tipo) : null);
      agregar('Derivada de', evidencia(texto(p, 'derivada_de'), contexto), !contexto.ordenEvidencia?.[texto(p, 'derivada_de') ?? '']);
      agregar('SHA-256 de la derivada', texto(p, 'sha256'), true);
      agregar('Modelo', texto(p, 'modelo_id'), true);
      break;
    }
    case 'score_calculado': {
      const x100 = entero(p, 'score_x100');
      const bruto = entero(p, 'score_bruto_x100');
      const banda = texto(p, 'decision_umbral');
      agregar('Score', x100 !== null ? formatearNumero(x100 / 100, 2) : null);
      agregar('Score bruto', bruto !== null ? formatearNumero(bruto / 100, 2) : null);
      agregar('Banda', banda ? (BANDA[banda] ?? banda) : null);
      agregar('Vetos', entero(p, 'vetos')?.toString());
      agregar('Evidencias puntuadas', entero(p, 'evidencias')?.toString());
      agregar('Revisión sugerida', siNo(booleano(p, 'revision_sugerida')));
      const vigente = contexto.scoreVigente;
      if (vigente && x100 !== null && texto(p, 'score_id') === vigente.id && Math.abs(x100 / 100 - vigente.score) > 0.01) {
        alarmas.push(`El score de la cadena (${formatearNumero(x100 / 100, 2)}) no es el de la score card (${formatearNumero(vigente.score, 2)}).`);
      }
      break;
    }
    case 'clasificacion_generada': {
      const fuente = texto(p, 'fuente');
      const codigo = texto(p, 'codigo');
      const literal = texto(p, 'literal');
      const confianza = entero(p, 'confianza_x10000');
      agregar('Fuente', fuente ? (FUENTE[fuente] ?? fuente) : null);
      agregar('Código propuesto', codigo ? `${codigo}${literal ? ` literal ${literal}` : ''}` : 'Sin código');
      agregar('Confianza', confianza !== null ? formatearNumero(confianza / 10000, 2) : null);
      agregar('Cumple su esquema', siNo(booleano(p, 'esquema_valido')));
      agregar('Versión del prompt', texto(p, 'prompt_version'));
      break;
    }
    case 'estado_cambiado': {
      const de = texto(p, 'de');
      const a = texto(p, 'a');
      agregar('Cambio', de && a ? `${etiquetaPersonal(de)} → ${etiquetaPersonal(a)}` : null);
      if (de && a && !transicionPermitida(de, a)) alarmas.push(`«${etiquetaPersonal(de)} → ${etiquetaPersonal(a)}» no está en el ciclo de vida.`);
      break;
    }
    case 'decision_registrada': {
      const accion = texto(p, 'accion');
      const codigo = texto(p, 'codigo_confirmado');
      const literal = texto(p, 'literal_confirmado');
      const categoria = texto(p, 'categoria');
      const via = texto(p, 'via');
      agregar('Acción', accion ? (ACCION_DECISION[accion] ?? accion) : null);
      agregar('Código confirmado', codigo ? `${codigo}${literal ? ` literal ${literal}` : ''}` : null);
      agregar('Categoría', categoria ? (CATEGORIA[categoria] ?? categoria) : null);
      agregar('Vía', via ? (VIA[via] ?? via) : null);
      // El payload guarda el id del score con el que se decidió, no su valor: el valor sale de la score card cargada.
      const scoreId = texto(p, 'score_id');
      const vigente = contexto.scoreVigente;
      if (!scoreId) {
        agregar('Score de referencia', 'Sin score: se decidió sin score vigente');
      } else {
        agregar('Score de referencia (id)', scoreId, true);
        if (vigente && vigente.id === scoreId) {
          const banda = vigente.banda ? (BANDA[vigente.banda] ?? vigente.banda) : null;
          agregar('Score de referencia', `${formatearNumero(vigente.score, 2)}${banda ? ` · ${banda}` : ''} (el vigente)`);
        } else if (vigente && accion === 'devolver') {
          agregar('Score de referencia', 'De la corrida anterior: devolver crea una corrida nueva con su propio score');
        } else if (vigente) {
          alarmas.push('La decisión se registró con un score que no es el vigente del expediente.');
        }
      }
      agregar('Huella del motivo (el motivo nunca entra en la cadena)', texto(p, 'hash_motivo'), true);
      break;
    }
    case 'evidencia_accedida': {
      const tipo = texto(p, 'tipo');
      const motivo = texto(p, 'motivo_codigo');
      agregar('Evidencia', evidencia(texto(p, 'evidencia_id'), contexto), true);
      agregar('Versión abierta', tipo ? (TIPO_EVIDENCIA[tipo] ?? tipo) : null);
      agregar('Motivo', motivo ? (MOTIVO_ACCESO[motivo] ?? motivo) : null);
      if (tipo === 'original' && !ACTORES_ORIGINAL.has(evento.actorTipo)) {
        alarmas.push('Se abrió un original fuera de la administración o del análisis.');
      }
      break;
    }
    case 'sello_solicitado':
    case 'sello_confirmado': {
      const proveedor = texto(p, 'proveedor');
      agregar('Proveedor', proveedor ? (PROVEEDOR[proveedor] ?? proveedor) : null);
      agregar('Hash sellado', texto(p, 'hash_sellado'), true);
      break;
    }
    case 'duplicado_marcado':
      agregar('Duplicado de', texto(p, 'duplicado_de'), true);
      break;
    case 'neurocnt_estado': {
      const estado = texto(p, 'estado');
      agregar('Estado de NeuroCNT', estado ? (NEUROCNT[estado] ?? estado) : null);
      agregar('Intento', entero(p, 'intento')?.toString());
      agregar('Ejecución', texto(p, 'ejecucion_id'), true);
      break;
    }
    default:
      lineas.push(...genericas(p));
  }
  return { lineas, alarmas };
}
