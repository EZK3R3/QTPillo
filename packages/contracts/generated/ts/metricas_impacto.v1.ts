/* eslint-disable */
/**
 * Archivo GENERADO por packages/contracts/scripts/generar_ts.mjs (pnpm contracts:ts).
 * No editar a mano: cambiar el JSON Schema en packages/contracts/schemas/ y regenerar.
 */

export type Dia = string;
export type Conteo = number;
export type ConteoPositivo = number;
export type CategoriaMotivo =
  | "evidencia_insuficiente"
  | "fraude_sospechado"
  | "no_es_infraccion"
  | "duplicado"
  | "datos_incompletos"
  | "fuera_de_jurisdiccion"
  | "otro";

/**
 * Analítica de impacto del piloto para la vista Infracciones y ciudadanía de /backoffice/metricas: salida de public.metricas_impacto(p_origen, p_desde, p_hasta, p_ciudad_id), que solo ejecutan validador y administrador. Un solo origen por respuesta, nunca mezclado: el origen de un reporte es el origen_dato del análisis de su score vigente y los reportes sin score vigente se cuentan únicamente en universo.sin_origen. Cada bloque se refiere a los reportes del origen recibidos en el rango (y de la ciudad, si se filtra); días en America/Bogota sobre recibido_en; el rango [desde, hasta] incluye ambos extremos y tiene de 1 a 366 días. Conteos exactos, sin supresión por k, porque la vista es interna; aun así la respuesta no contiene placas, identificadores de reportes, autores o validadores, coordenadas ni textos: las personas y las placas aparecen solo como cantidades agregadas.
 */
export interface MetricasImpactoV1 {
  version: 1;
  origen: "real" | "simulado";
  desde: Dia;
  hasta: Dia;
  /**
   * Código DANE de la ciudad filtrada; null sin filtro.
   */
  ciudad_id: string | null;
  generado_en: string;
  /**
   * reportes: reportes del origen en el rango; decididos: cuántos de ellos tienen al menos una decisión humana, también los devueltos (una decisión no es necesariamente final); sin_origen: reportes del rango (y de la ciudad) sin score vigente, que no entran en ningún otro bloque y son los mismos para real y simulado.
   */
  universo: {
    reportes: Conteo;
    decididos: Conteo;
    sin_origen: Conteo;
  };
  /**
   * Recorrido recibidos → banda del score vigente → resultado: una fila por par presente de banda y resultado con n reportes (resultado con el mismo significado que en metricas_evaluacion_continua.v1). Sin repetir el par; un par ausente vale 0.
   *
   * @maxItems 24
   */
  flujo: {
    banda: "descartar" | "revisar" | "aceptar";
    resultado:
      | "aprobado"
      | "rechazado"
      | "devuelto"
      | "duplicado_humano"
      | "duplicado_ia"
      | "descartado_ia"
      | "en_espera"
      | "en_proceso";
    n: ConteoPositivo;
  }[];
  /**
   * Infracciones por código oficial. La propuesta principal de un reporte es la clasificación no humana de su análisis vigente con código de mayor confianza; puede diferir de la clasificación que la persona tuvo a la vista al decidir (la de clasificacion.pares en metricas_evaluacion_continua.v1). sin_propuesta: reportes sin esa propuesta. codigos: una fila por código presente con los reportes que lo tienen como propuesta principal (propuestos) y, entre ellos, aprobados, rechazados y en_espera por su resultado; confirmados cuenta las aprobaciones cuyo código confirmado por la persona es ese código, tuvieran o no esa propuesta.
   */
  infracciones: {
    sin_propuesta: Conteo;
    /**
     * @maxItems 64
     */
    codigos: {
      codigo: string;
      propuestos: Conteo;
      aprobados: Conteo;
      rechazados: Conteo;
      en_espera: Conteo;
      confirmados: Conteo;
    }[];
  };
  /**
   * Tipo de vehículo que declara la persona (no_declarado si no lo indicó) frente al tipo del vehículo objetivo detectado (no_detectado si no hay); el tipo detectado es el del reporte y puede provenir de una corrida anterior del mismo reporte: una fila por par presente con n reportes. Sin repetir el par; un par ausente vale 0.
   *
   * @maxItems 64
   */
  vehiculos: {
    declarado: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro" | "no_declarado";
    detectado: "carro" | "moto" | "taxi" | "bus" | "camion" | "bicicleta" | "otro" | "no_detectado";
    n: ConteoPositivo;
  }[];
  /**
   * Participación ciudadana agregada, nunca por persona: autores distintos del universo; nuevos y recurrentes (con algún reporte recibido antes de desde, de cualquier origen y ciudad: el origen describe al motor, no a la persona); anonimas y registradas según el estado actual de la cuenta del autor; tramos por número de reportes del autor en el rango, siempre los cuatro en el orden 1, 2-3, 4-9, 10+, con sus autores, reportes, aprobados y rechazados; con_relato: reportes con descripción del ciudadano (baja con la retención, porque la purga anula el relato); con_tipo_declarado: reportes con tipo de vehículo declarado; avisos: reportes por versión del aviso legal aceptado.
   */
  ciudadania: {
    autores: Conteo;
    nuevos: Conteo;
    recurrentes: Conteo;
    anonimas: Conteo;
    registradas: Conteo;
    /**
     * @minItems 4
     * @maxItems 4
     */
    tramos: {
      tramo: "1" | "2-3" | "4-9" | "10+";
      autores: Conteo;
      reportes: Conteo;
      aprobados: Conteo;
      rechazados: Conteo;
    }[];
    con_relato: Conteo;
    con_tipo_declarado: Conteo;
    /**
     * @maxItems 20
     */
    avisos: {
      version: string;
      reportes: ConteoPositivo;
    }[];
  };
  /**
   * Placas del vehículo objetivo como cantidades, nunca sus valores. La lectura es la del reporte y puede provenir de una corrida anterior del mismo reporte; la purga anula la placa, así que con_placa y distintas bajan con la retención. vehiculos_objetivo, con_placa (lectura presente) y distintas; reincidencia por número de reportes de la misma placa en el rango, siempre los tres tramos en el orden 1, 2, 3+ con las placas de cada uno; pares_autor_placa_repetidos: pares de autor y placa con dos o más reportes.
   */
  placas: {
    vehiculos_objetivo: Conteo;
    con_placa: Conteo;
    distintas: Conteo;
    /**
     * @minItems 3
     * @maxItems 3
     */
    reincidencia: {
      tramo: "1" | "2" | "3+";
      placas: Conteo;
    }[];
    pares_autor_placa_repetidos: Conteo;
  };
  /**
   * Todas las decisiones humanas sobre los reportes del universo, una fila por combinación presente de acción, categoria_motivo (obligatoria al rechazar o devolver; null si la decisión no la lleva) y vía, con n decisiones. Sin validadores ni textos de motivo.
   *
   * @maxItems 96
   */
  decisiones: {
    accion: "aprobar" | "rechazar" | "devolver" | "marcar_duplicado";
    categoria_motivo: CategoriaMotivo | null;
    via: "backoffice" | "mcp" | "api";
    n: ConteoPositivo;
  }[];
}
