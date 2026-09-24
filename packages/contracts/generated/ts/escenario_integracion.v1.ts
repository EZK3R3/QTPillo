/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Espera = {
  /**
   * Código del catálogo de integración que debe devolver la llamada.
   */
  codigo?:
    | "api_key_invalida"
    | "scope_insuficiente"
    | "expediente_inexistente"
    | "decision_estado_invalido"
    | "limite_llamadas"
    | "validador_invalido"
    | "contrato_invalido"
    | "decision_autoevaluacion"
    | "confirmacion_requerida"
    | "confirmacion_rechazada"
    | "error_interno";
  resultado?: {
    /**
     * Contrato de salida que la respuesta debe cumplir.
     */
    contrato:
      | "expediente_integracion.v1"
      | "listado_reportes.v1"
      | "decision_integracion.v1"
      | "verificacion_expediente.v1"
      | "estadisticas_integracion.v1";
    /**
     * Valores exactos esperados en la respuesta, por ruta con puntos (p. ej. cadena.integra).
     */
    campos?: {
      [k: string]: string | number | boolean | null | undefined;
    };
  };
  /**
   * Estado HTTP esperado (solo REST).
   */
  http_estado?: number;
  /**
   * accion de la fila de auditoria_log que deja la llamada.
   */
  auditoria_accion: string;
  /**
   * Evento de custodia que la llamada encadena.
   */
  custodia_evento?: "decision_registrada";
} & Espera1;
export type Espera1 = {
  [k: string]: unknown | undefined;
};

/**
 * Escenario de integración que ejecuta un sistema externo (SSDD/Dei, Innti) contra el servidor MCP y el espejo REST /v1/integracion/*. Fuente única del simulador services/sim-externo y de los escenarios de un clic de la consola del backoffice: los dos leen los mismos archivos de packages/contracts/examples/escenarios/. Los argumentos usan los nombres del contrato de las seis tools; nunca llevan api key ni JWT (la credencial y el validador se eligen por nombre y los inyecta quien ejecuta). Un valor ${variable} lo resuelve el ejecutor con la semilla y el expediente designado.
 */
export interface EscenarioIntegracionV1 {
  nombre:
    | "consultar_expediente"
    | "listar_por_ciudad_estado"
    | "verificar_integridad"
    | "decidir_con_validador"
    | "estadisticas"
    | "error_api_key_invalida"
    | "error_scope_faltante"
    | "error_expediente_inexistente"
    | "decision_repetida_idempotente"
    | "rate_limit";
  descripcion: string;
  /**
   * @minItems 1
   * @maxItems 2
   */
  transportes: ("mcp" | "rest")[];
  semilla_defecto: number;
  /**
   * @minItems 1
   * @maxItems 10
   */
  pasos: Paso[];
}
export interface Paso {
  id: string;
  tool:
    | "consultar_expediente"
    | "listar_reportes"
    | "aprobar"
    | "rechazar"
    | "verificar_integridad"
    | "estadisticas";
  argumentos: Argumentos;
  /**
   * true en aprobar/rechazar: el ejecutor pide confirmación (consola) o exige un expediente designado (simulador).
   */
  escribe: boolean;
  /**
   * cliente: la api key del sistema externo; restringida: la de un cliente sin el scope de la tool; invalida: una clave con forma qtp_<64 hex> derivada de la semilla que no existe.
   */
  credencial?: "cliente" | "restringida" | "invalida";
  /**
   * Solo aprobar/rechazar. sesion: el JWT del validador humano (password grant en el simulador, sesión actual en la consola) en validador_jwt (MCP) o Qtpillo-Validador (REST); ausente: sin JWT.
   */
  validador?: "sesion" | "ausente";
  /**
   * Número de llamadas idénticas lanzadas en paralelo. Con espera.codigo pasa si al menos una trae ese código y las demás terminan bien; con espera.resultado todas deben cumplirlo.
   */
  repetir?: number;
  /**
   * Resultado esperado por transporte; un transporte del escenario sin entrada aquí no ejecuta el paso.
   */
  espera: {
    mcp?: Espera;
    rest?: Espera;
  };
}
/**
 * Argumentos con los nombres del contrato de las tools (validador_jwt nunca: lo inyecta el ejecutor).
 */
export interface Argumentos {
  numero_expediente?: string;
  /**
   * @minItems 1
   * @maxItems 10
   */
  estado?: (
    | "recibido"
    | "en_analisis"
    | "error_analisis"
    | "descartado"
    | "en_revision"
    | "aprobado"
    | "rechazado"
    | "devuelto"
    | "duplicado"
    | "purgado"
  )[];
  ciudad?: string;
  desde?: string;
  hasta?: string;
  codigo_infraccion?: string;
  limite?: number;
  cursor?: string;
  motivo?: string;
  codigo_confirmado?: string;
  literal_confirmado?: string;
  categoria_motivo?:
    | "evidencia_insuficiente"
    | "fraude_sospechado"
    | "no_es_infraccion"
    | "duplicado"
    | "datos_incompletos"
    | "fuera_de_jurisdiccion"
    | "otro";
  validador_ref?: string;
  origen?: "real" | "simulado";
}
