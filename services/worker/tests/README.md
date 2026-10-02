# Pruebas del worker

Las suites se ejecutan con `uv` desde el workspace. El gate ordinario excluye
los tests marcados `integracion` y nunca requiere red ni secretos.

* `test_neurocnt_vlm.py`: configuración fail-closed, preflight atómico,
  transporte `httpx.MockTransport`, normalización, doble validación, contenido
  impropio, reintentos y telemetría segura. Cubre la convención de la región
  examinada completa (`[0,0,1,1]` para un hecho indeterminado sin región) y
  verifica que la estrictez no se relaja: hecho determinado sin área, caja fuera
  de bordes, coordenadas fuera de `[0,1]` y soportes vacíos siguen rechazados.
* `test_neurocnt_vlm_smoke.py`: exits del CLI con transporte mock, incluido el
  rechazo semántico del núcleo con `neurocnt_vlm_hechos_invalidos` /
  `validacion_nucleo` y `motivos` seguros; el caso live
  está marcado `integracion` y requiere autorización/variables inyectadas por
  el operador.
* `test_ia_generada.py` y las demás suites: regresiones de productores previos.
* `test_consulta_normativa.py`: saneamiento (`html.parser`, scripts/navegación
  inertes, entidades, texto plano, MIME no soportado, split en oraciones y dedupe),
  ranking determinista (normalización, términos, coincidencia primero por llegada,
  tope), defensa de red con resolver falso y `httpx.MockTransport` (destinos
  prohibidos, IPv4-mapped, redirección dentro/fuera de alcance, exceso de
  redirecciones, esquema no HTTPS, cuerpo sobre el límite, timeout/503 con reintento,
  4xx sin reintento, MIME binario, aserción de IP + `Host` + `sni_hostname`),
  `ConsultaNormativaWeb` (apertura antes de la red, los tres estados con contrato
  válido, fuente no habilitada sin abrir, simulada en producción sin abrir, huella
  inconsistente) y el repositorio Postgres con cursor/conexión falsos (token y
  entorno por transacción, sin `intento`, verificación de huella y cierre fallido).
* `test_consulta_normativa_smoke.py`: exits del smoke opt-in (3 sin opt-in, 0 con
  opt-in, 2 ante desvío) y salida sin contenido crudo.
* `test_neurocnt_evaluador.py`: configuración fail-closed del evaluador
  (deshabilitado por defecto, incompleto rechaza, destinos http/credenciales/query/
  puerto rechazan, allowlist de producción y forma HTTPS en desarrollo, límites,
  secretos fuera del `repr`), perímetro textual con un solo POST y el snapshot
  completo entregado, mezcla que conserva la candidata válida y rechaza las demás,
  coherencia de estado, contenido inseguro descartado por candidata (razonamiento
  interno, placa, dato personal, secreto), instrucción embebida con marcador seguro
  sin copiar el texto, reintentos solo transitorios con el mismo body y la misma
  traza, preflight sin request y evento final sin contenido.
* `test_neurocnt_evaluador_smoke.py`: exits del smoke opt-in (3 sin opt-in, 0
  offline con las ocho fixtures, 2 ante desvío, 2 con configuración incompleta),
  precedencia live sobre offline, rechazo del núcleo con
  `neurocnt_evaluador_evaluacion_invalida` / `validacion_nucleo` y `motivos`
  seguros; el caso live está marcado `integracion` y requiere
  autorización/variables inyectadas por el operador.
* `test_neurocnt_casos_referencia.py`: evaluador v3 con casos de referencia del
  equipo — orquestación con el repositorio en memoria sembrado con la salida real
  de `casos_parecidos()` (uno, varios y recorte por `max_casos`; lectura con el
  reporte y su corrida; `prompt_version` v3 en la evaluación y en cada candidata),
  degradación sin bloqueo (interruptor apagado, sin configuración o inválida,
  lectura fallida, forma inválida, suprimida, sin patrones, salida literal del
  arnés), identidad v2 sin leer casos, inyección descartada y medida sin copiar
  texto, traza y tokens persistidos al cerrar; adaptador con `MockTransport`
  (prompt por versión con huella fijada, casos solo en el mensaje de usuario,
  combinaciones de versión incompatibles sin red, marca de instrucción en casos);
  repositorio Postgres (`neurocnt_casos_referencia_vigente()` y `casos_parecidos`
  con el origen de la corrida) con los tipos de psycopg.
* `test_vlm_capacidades_persistencia.py`: VLM de capacidades — plazo e intentos
  desde `modelos_ia.parametros` (dict o texto JSON; forma inválida sin red; el
  plazo llega al cliente HTTP), reintento solo de lo transitorio, vencimiento como
  `TIMEOUT`, `X-Request-ID` por llamada, tokens y guardrails
  (`texto_en_imagen`, `inyeccion_sospechosa`, `salida_truncada`) bajo `_traza`,
  consumidor por evidencia con el plazo de la fila, `parametros_modelo` y
  `registrar_clasificacion_vlm` con ids `uuid.UUID` y jsonb como `dict`
  (`respuesta_cruda` sin `_traza`, `fuera_de_catalogo` calculado en el INSERT) y
  la costura transporte → puente → orquestación → persistencia.

* `test_neurocnt_operacion.py`: configuración fail-closed de la operación
  (defaults 0/0/3, rangos, simuladas solo en desarrollo, `repr` sin secretos);
  repositorio Postgres con cursor/conexión falsos (token y entorno por
  transacción, rollback sin commit, posesión inválida, guardias de contrato
  determinísticas, proyecciones sin placa ni PII); repositorio en memoria
  (idempotencia, lease vencido con cierre de llamadas abiertas, estados
  terminales) y operación con dobles (vacío válido sin fragmentos, omisiones por
  frontera/fuentes/catálogo, fallo transitorio frente a definitivo, reanudación
  sin repetir llamadas ni filas, `posesion_perdida` sin finalizar y eventos sin
  contenido sensible). Hook de la corrida: completado continúa, transitorio
  reintenta, definitivo marca incompleto y sin hook el comportamiento no cambia.
* `test_neurocnt_corrida_cli.py`: exits del CLI opt-in (3 sin opt-in y sin cargar
  configuración, 0 con fixtures, 2 ante desvío), precedencia real sobre fixtures,
  salida sin contenido sensible y lectura de `NEUROCNT_CORRIDA*` solo por el CLI.
* `test_neurocnt_ejecucion_e2e.py`: integración real marcada `integracion` y
  omitida sin `QTPILLO_TEST_PG_URL`. Dos ejecutores con muerte de proceso
  (SIGKILL) a mitad de la consulta, vencimiento controlado del lease,
  recuperación con reutilización de las fases confirmadas, terminal
  `completada_con_omisiones`, una sola finalización y `resultado_canonico`
  coherente. Además, el cierre de consulta con fragmentos contra la base real:
  la huella devuelta es la calculada por PostgreSQL y una huella local
  inconsistente aborta el cierre sin persistir el fragmento (Engram #6457,
  invalidación #6458).

La verificación con roles reales y la prueba de dos ejecutores viven en
`test_neurocnt_ejecucion_e2e.py` (marcador `integracion`, opt-in): el gate
ordinario nunca abre red ni base.

* `test_neurocnt_e2e_cli.py`: suite del arnés E2E aislado (CA-neurocnt-e2e). Sin
  red, base ni credenciales. Cubre el fixture (SQL emitido, publicación por RPC,
  subida de la derivada y `neurocnt_e2e_base_no_limpia` sin escrituras), los
  dobles congelados (payloads válidos para `extraer_hechos` y `evaluar_normativo`,
  resolver con bytes alterados rechazado, fuente congelada/caída), los escenarios
  E1/E2/E3 con repositorio en memoria, las guardas y exits del CLI (3 sin opt-in,
  2 ante entorno/destino/base) y el escenario 4 (muerte y reanudación con reloj
  controlado, extracción reutilizada y consulta `fallida/lease_expirado`). El
  recorrido real lo ejecuta `pnpm worker:neurocnt:e2e`.
