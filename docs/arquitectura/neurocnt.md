# NeuroCNT — clasificación visual y normativa fundamentada

Referencia única de desarrollo de la capacidad NeuroCNT. Define comportamiento, contratos, persistencia, seguridad y aceptación. La base relacional se implementa mediante migraciones correctivas de `supabase/migrations/`; el inventario global permanece en [modelo-datos.md](modelo-datos.md). No define endpoints, pantallas ni decisiones administrativas.

## 1. Propósito y fronteras

NeuroCNT produce cero, una o varias candidatas CNT trazables. El VLM observa hechos; un LLM distinto lógicamente relaciona esos hechos con contexto y fragmentos institucionales recuperados. Ninguna de las dos llamadas aprueba, sanciona ni sustituye al validador humano.

| Componente | Responsabilidad |
|---|---|
| Orquestación QTPillo | Crear análisis y trabajo, conservar datos canónicos y decidir cuándo avanza el proceso transversal |
| `services/worker` | Ejecutar NeuroCNT, poseer el trabajo, obtener datos/archivos, llamar proveedores y persistir por fases |
| `packages/clasificador` | Núcleo NeuroCNT: preparar/validar entradas y resultados con proveedores inyectados; sin SQL, credenciales o transporte de cola |
| VLM | Hechos visuales tipados y soportes; sin código, literal ni explicación jurídica |
| `ConsultaNormativaWeb` | Acceso institucional controlado, saneamiento y fragmentos verificables |
| LLM | Candidatas sustentadas en los hechos y fragmentos efectivamente entregados |
| Validadores y PostgreSQL | Schemas, tipos, referencias, estados, permisos e integridad; no infieren una infracción |
| Persona validadora | Decisión administrativa mediante el flujo existente de `decisiones` |

NeuroCNT es el nombre de la capacidad. Mantiene el paquete `qtpillo_clasificador` y los adaptadores en el worker existente; no introduce un repositorio, broker ni API propios.

### Percepción visual implementada (CA-neurocnt-vlm)

El worker ya dispone de `NeuroCNTVLMInntiDev`, una implementación concreta de
`ProveedorPercepcion` que permanece separada de la orquestación durable. La
identidad `neurocnt-vlm-innti-dev` (`tipo=vlm`, revisión
`innti-dev+prompt:<prompt_version>`, catálogo 1) es distinta de la fila shadow
`innti-dev` y decide con qué prompt se percibe: la versión vigente es la que
publica `modelos_ia`, `neurocnt-percepcion.v3` (lote 146). El adaptador sabe
enviar `neurocnt-percepcion.v2` y `neurocnt-percepcion.v3`, cada texto fijado
por su SHA-256; una identidad con otra versión no abre red y el evento la deja
sin versión ni revisión atribuidas. El v3 fija que los hechos describen solo el
vehículo objetivo (el protagonista de la escena), que una clave de cardinalidad
`unico` aparece una sola vez aunque se vean varios vehículos o se entreguen
varias imágenes, que cada hecho lleva como máximo un soporte por evidencia (una
caja que contiene las zonas del hecho) y que la descripción es una frase de
hasta 160 caracteres sin letreros, textos, placas ni cifras de la imagen.
Publicar otra versión es una migración de la identidad, como la del evaluador.
La configuración es
fail-closed y solo habilita esta frontera visual. El modelo `innti-dev` se
consume en el gateway OpenAI-compatible de Quipux (LiteLLM,
`https://litellm.quipux.com/v1`): `litellm.quipux.com` es el único host al que
viaja `INNTI_DEV_API_KEY`, en todo entorno, y el adaptador lo vuelve a comprobar
antes de enviarla.

Antes de red, el adaptador valida el manifiesto completo, resuelve todas las
derivadas declaradas (1–20), coteja bytes, MIME y dimensiones y construye un
único request multimodal. La salida se parsea y se normaliza en tres puntos y
solo en ellos: la bbox pixel explícita pasa a normalizada; en un hecho
indeterminado sin región localizable la caja degenerada se reemplaza por la
**región examinada completa** `[0,0,1,1]` (solo cajas de 4 números finitos en
`[0,1]` sin área); y un hecho con `indeterminado=true` y un valor escalar de
relleno lleva valor nulo, contado en el evento como
`valores_indeterminados_anulados`. Ninguna normalización vuelve determinado un
hecho ni relaja un hecho determinado, una caja fuera de bordes, una coordenada
fuera de `[0,1]`, un valor objeto o lista ni una lista de soportes vacía. Luego
pasa por el esquema publicado y por `extraer_hechos`, que exige además un
soporte por evidencia y por hecho (`hechos_evidencias` se identifica por hecho y
evidencia); una respuesta parcial o inválida se rechaza íntegramente. Timeout,
transporte y HTTP 408/425/429/5xx admiten como máximo un segundo intento con la
misma traza. El callback de observabilidad expone solo versiones, latencias,
conteos, trazas y usage numérico saneado; un rechazo añade hasta cinco
`motivos`: la forma del sobre (`contenido_no_json`, `contenido_truncado`,
`contenido_con_cerco_markdown`…), la ruta y palabra clave del esquema o el
nombre de la guarda de contenido y la ruta de la descripción, nunca un valor ni
texto del proveedor. La operación durable emite los mismos motivos para un
rechazo del núcleo. `neurocnt_ejecuciones.error_detalle` es nulo por contrato,
así que el diagnóstico vive en el evento.

Si la base rechaza el cierre de una llamada (la transacción se deshace, también
cuando la guarda diferida `neurocnt_validar_cierre` falla en el COMMIT), la
operación la cierra como `fallida` en otra transacción antes de finalizar la
ejecución; el cierre `invalida` de una extracción rechazada tiene el mismo
respaldo. Una violación de integridad (SQLSTATE 23) en un cierre con salida se
registra como `neurocnt_worker_persistencia_rechazada` y una guarda de cierre con
su propio código, las dos sin reintento. Si también falla el respaldo, la llamada
sigue abierta, `finalizar` la ve pendiente y la operación informa
`sin_finalizar` (`neurocnt_worker_sin_finalizar`, con la ejecución en el log):
nunca un estado terminal que la base no registró. La corrida reintenta el
análisis y la recuperación por lease vencido del lote 147 cierra esa ejecución.

El smoke `worker:neurocnt-vlm:smoke` es opt-in, usa una imagen sintética en
memoria y acredita interoperabilidad mínima, no precisión. Un rechazo semántico
del núcleo sale con `neurocnt_vlm_hechos_invalidos` y etapa `validacion_nucleo`
(exit 2), con `motivos` de rutas y palabras clave, para no confundirlo con un
fallo de transporte. Posesión de trabajos,
persistencia de `extracciones_visuales`, reanudación y cierre transversal siguen
siendo responsabilidad de la posición 7.

### Evaluación normativa implementada (CA-neurocnt-evaluador)

El worker ya dispone de `NeuroCNTEvaluadorInntiDev`, una implementación concreta
de `ProveedorEvaluacion` que permanece separada de la orquestación durable. La
identidad `neurocnt-evaluador-innti-dev` (`tipo=llm`, revisión
`innti-dev+prompt:neurocnt-evaluacion.v3`, prompt `neurocnt-evaluacion.v3`,
catálogo de hechos 1, confianza `confianza-informativa.v1`, esquema de entrada
`neurocnt_solicitud_evaluacion_normativa.v3`) es distinta de la
fila shadow `innti-dev` y de la identidad VLM. La identidad decide la versión de
cada evaluación: la base exige que la evaluación lleve el `prompt_version` del
modelo (lote 28), el adaptador sabe enviar v2 y v3 con un mensaje de sistema fijo
por versión (huella SHA-256 fijada por test) y una base con la identidad v2 sigue
evaluando con v2, sin casos de referencia. La configuración es fail-closed:
sin habilitación explícita no se construye ni transmite solicitud, y habilitada
exige URL, UUID de modelo y credencial; el host debe ser el del gateway de
Quipux (`litellm.quipux.com`) en todo entorno y en producción solo admite la URL
base exacta `https://litellm.quipux.com/v1`.

El perímetro es estrictamente textual. El mensaje de usuario es el snapshot
completo ya validado por el núcleo —hechos, contexto, vehículo, **todas** las
consultas cerradas con sus fragmentos en orden y el catálogo habilitado
completo— y la salida se pide como JSON estricto de
`neurocnt_resultado_normativo.v1` con temperatura 0; sin imágenes, sin
navegación y sin herramientas. Antes de red, el adaptador comprueba el contrato
de la solicitud, la coincidencia exacta de `modelo_id`, `schema_salida`,
`catalogo_version` y `confianza_version`, y que la generación de la solicitud sea
legible por su `prompt_version` (el prompt v2 no lee la v3; los casos de
referencia exigen prompt y solicitud v3).

La entrega se defiende contra instrucciones embebidas de forma determinista: el
prompt declara todo texto como dato no confiable y el adaptador escanea los
`fragmento_snapshot`, el relato y los casos de referencia sin alterar la entrega,
con la lista única de patrones de `qtpillo_clasificador.instrucciones`, sobre el
texto normalizado (NFKC, sin caracteres de formato invisibles `Cf`) y también con
guiones y guiones bajos leídos como espacios. Es una defensa adicional que marca y
mide, no la barrera: la barrera es que el contenido externo viaja solo como dato en
el mensaje de usuario, los contratos cerrados y la depuración del núcleo. Al detectar una instrucción,
registra en el evento el conteo y las referencias `(consulta_id, orden)` o el
apartado —nunca el texto— y agrega el marcador fijo
`instruccion_embebida_descartada` a las `incertidumbres` de cada candidata
(dedupe exacto; con veinte incertidumbres se omite el agregado). La evaluación
continúa en todos los casos.

### Relato del ciudadano en la evaluación (CA-relato-ciudadano-evaluador-neurocnt)

El relato del ciudadano es un apartado opcional `relato_ciudadano` de la
solicitud de evaluación (v2 y v3), hermano de `caso`/`consultas`/`catalogo_habilitado`
—nunca dentro del caso canónico—, con `texto` (1..500, entregado completo),
`procedencia = ciudadano_reportante`, `estatus = alegacion_no_verificada` y
`aviso_version`. La orquestación lo adjunta solo si el aviso que el reporte
aceptó declara la finalidad IA-relato (versión `2026-09-v3` o posterior) y el
texto no es blanco; sin relato, con aviso anterior o texto blanco, la solicitud
sale sin el apartado y la evaluación continúa igual. Los prompts v2 y v3 lo
declaran dato no confiable y nunca instrucción; la detección de instrucciones usa
la misma lista de patrones sobre `relato_ciudadano.texto` (referencia
`(evaluacion_id, relato)` sin copiar el texto) y el descarte de contenido por
candidata cubre también la copia del relato a `explicacion` o `incertidumbres`.
El relato no fundamenta: el núcleo rechaza la candidata que lo cita como hecho o
soporte y el contrato de salida no admite referencias al apartado. El esquema de
entrada de la base es la unión de v1, v2 y v3 (lote 108 y lote `neurocnt_casos_referencia`); las
evaluaciones v1 y v2 históricas siguen siendo legibles y atribuibles.

### Casos de referencia del equipo en la evaluación

La solicitud v3 admite un segundo apartado opcional, `casos_referencia`, hermano
del relato y nunca dentro del caso canónico: los antecedentes agregados del
equipo de validación para casos con una firma parecida (DA-91, DA-95). La
orquestación lo arma así, siempre con lecturas de base fuera de la llamada al
proveedor:

1. Lee el interruptor `neurocnt_casos_referencia` de `configuraciones`
   (`neurocnt_casos_referencia.v1`: `habilitado`, `max_casos` 1..10) con
   `public.neurocnt_casos_referencia_vigente()`, que solo ejecuta
   `qtpillo_worker`. Se publica con `publicar_configuracion` y rige en la
   evaluación siguiente, sin redespliegue; la versión 1 nace encendida.
2. Con el interruptor encendido llama a `public.casos_parecidos(reporte, origen)`
   con el origen de la corrida (DA-67: un análisis simulado nunca recibe
   antecedentes reales); sin la fila del análisis no se asume ningún origen y la
   evaluación sigue sin el apartado. La respuesta `casos_parecidos.v1` agrega por firma
   estructurada (código, literal, fuente, tipo de vehículo y hechos clave, con
   niveles 1 a 3) los otros reportes cuya última decisión es aprobar o rechazar,
   con un mínimo de k casos por nivel y por grupo; no trae ids, placas, fechas,
   textos ni coordenadas.
3. El núcleo (`componer_casos_referencia`) valida el contrato, descarta y cuenta
   cada resultado con una instrucción embebida, recorta a `max_casos` resultados
   y suma lo recortado o descartado a `otros` (casos = resultados + otros). El
   apartado lleva `procedencia = equipo_validacion` y
   `estatus = referencia_no_evidencia`.

El prompt v3 los declara referencia del equipo: no evidencia de este caso, no
hechos, no norma y no instrucciones; sirven solo para calibrar la confianza
informativa y las incertidumbres, nunca para proponer un código por aparecer en
ellos ni para dejar de proponer una candidata sustentada. Las candidatas siguen
saliendo solo del catálogo habilitado, con hechos y fragmentos entregados, y el
núcleo rechaza con `cita_a_casos_de_referencia_como_fundamento` la candidata cuya
explicación los invoca.

Ningún desenlace de los casos bloquea la evaluación. Sin configuración publicada
o con una forma inválida del interruptor, con el interruptor apagado, con la
lectura fallida, con la respuesta suprimida, sin resultados publicables, con una
forma inválida o con instrucciones en todos los resultados, la v3 sale sin el
apartado y el evento `casos_referencia` registra el desenlace con su vocabulario
cerrado y los conteos de patrones y descartados, nunca su contenido. La
evaluación guarda su `prompt_version` (v3) en `evaluaciones_normativas` y en cada
candidata de `clasificaciones`, y la entrada canónica conserva el apartado
entregado: `metricas_concordancia_evaluador` compara v2 frente a v3 contra la
decisión humana por esa versión. La resistencia a instrucciones dentro de los
casos se mide sobre un corpus de intentos por campo y debe ser del 100 %
(`packages/clasificador/tests/test_casos_referencia_inyeccion.py`).

La respuesta se verifica dos veces. Un defecto de forma o contrato rechaza la
respuesta completa (`neurocnt_evaluador_salida_invalida`); el contenido se
verifica por candidata sobre `explicacion` e `incertidumbres` (razonamiento
interno, placa completa, dato personal o secreto). La candidata infractora se
descarta con el motivo seguro `explicacion_con_contenido_no_seguro` y las demás
sobreviven; si el estado era `con_candidatas` y no queda ninguna, pasa a
`fallida`, coherente con el contrato publicado. El adaptador no replica la
depuración de catálogo, citas y soporte mínimo: la resuelve `depurar_candidatas`
del núcleo. Timeout, transporte y HTTP 408/425/429/5xx admiten un único
reintento con el mismo body y la misma traza; un transitorio agotado es un fallo
seguro reintentable y un rechazo permanente no se reintenta. La traza enviada como
`X-Request-ID` y los tokens de la respuesta válida se persisten en
`evaluaciones_normativas` al cerrar la evaluación. El callback de
observabilidad expone solo versiones, latencias, intentos, conteos, referencias
de instrucciones, trazas y `usage` numérico saneado: nunca prompt, respuesta,
fragmentos, explicaciones, PII ni credenciales.

El smoke `worker:neurocnt-evaluador:smoke` es opt-in y tiene dos modos: sin
opt-in sale 3; `NEUROCNT_EVALUADOR_SMOKE=1` corre fixtures adversariales offline
con transporte simulado (nunca abre red real) y `NEUROCNT_EVALUADOR_SMOKE_LIVE=1`
acredita interoperabilidad mínima real. Posesión de trabajos, persistencia de
`evaluaciones_normativas`, reanudación y cierre transversal siguen siendo
responsabilidad de la posición 7.

### Operación durable implementada (CA-neurocnt-worker)

El worker ya ejecuta NeuroCNT como operación durable: registra el subtrabajo del
análisis (`registrar_neurocnt`, clave idempotente `neurocnt:{analisis_id}:v1`), reclama
esa misma ejecución con token rotativo y lease (`tomar_neurocnt_de`, por id y
comprobando que pertenece al análisis en curso), ejecuta las tres fases en
orden reutilizando fases confirmadas, compone las omisiones de proceso, cierra
(`finalizar_neurocnt`) y recién entonces completa el análisis transversal. Vive
en `services/worker/src/qtpillo_worker/orquestacion/neurocnt.py`, con su
repositorio en `adaptadores/persistencia/neurocnt.py` y su CLI en
`neurocnt_corrida_cli.py`.

- **Fronteras fail-closed.** `NEUROCNT_VLM_HABILITADO`,
  `NEUROCNT_CONSULTA_HABILITADA` y `NEUROCNT_EVALUADOR_HABILITADO` (default 0)
  habilitan cada fase; una frontera apagada produce una omisión con motivo
  (`frontera_deshabilitada`), nunca silencio. `NEUROCNT_INCLUIR_SIMULADAS` solo se
  admite con `QTPILLO_ENTORNO=desarrollo`.
- **Regla única de desenlace.** Vacío válido (extracción `valida` con cero hechos,
  consulta `sin_resultados`, evaluación `sin_coincidencias`), omisión (no se llama;
  la capacidad queda con motivo) o fallo (fase `invalida`/`fallida` con código
  seguro). Un fallo cierra la ejecución como `fallida_reintentable` (transitorio)
  o `fallida_definitiva` (contrato/contenido) y no ejecuta las siguientes. Un
  `fallida_definitiva` no bloquea el análisis antifraude: la corrida se completa y
  el subtrabajo conserva su propio estado; un subtrabajo pendiente, en proceso o
  reintentable sí impide completarla.
- **Reanudación.** La marca de paso es `principal`; al reintentar se reutiliza la
  fila cerrada correcta (extracción `valida`; consulta
  `completada|sin_resultados`; evaluación
  `con_candidatas|sin_coincidencias|datos_insuficientes`) y nunca se reescribe una
  fase confirmada. Una caída entre la respuesta del proveedor y su confirmación
  puede repetir la llamada: se registra como invocación nueva con su consumo.
- **Omisiones de proceso.** `frontera_deshabilitada`,
  `sin_derivadas_procesables`, `hecho_ausente`, `sin_vehiculo`,
  `sin_digito_restriccion`, `sin_contexto`, `vehiculo_contradictorio` (núcleo),
  `sin_fuentes_habilitadas`, `sin_soporte_normativo` y `sin_catalogo_habilitado`,
  en orden `CLAVES_CAPACIDADES` y sin duplicados. `vehiculo_contradictorio` omite
  las cuatro capacidades visuales cuando un `vehiculo.tipo` determinado contradice
  el tipo del vehículo del caso en la distinción moto frente a no moto (un lado
  `otro`, ausente o indeterminado no cuenta): esos hechos describen otro vehículo
  y no producen candidatas. La lista de lo no juzgado por el
  evaluador permanece en `respuesta_canonica` y nunca se copia a la del proceso.
- **Cierre.** `completada ⇔ 0 omitidas` (con evaluación `con_candidatas` o
  `sin_coincidencias`); `completada_con_omisiones ⇔ ≥1`. La operación no escribe
  estados administrativos del reporte.
- **Readiness y apagado.** La sonda `comprobar_neurocnt` verifica la operación
  cableada y, por frontera habilitada, la identidad de modelo activa con tipo y
  `prompt_version` esperados; una cola vacía es saludable. SIGTERM/SIGINT no toma
  trabajos nuevos y deja la corrida activa recuperable por lease.

Corrida controlada: `NEUROCNT_CORRIDA_FIXTURES=1 pnpm worker:neurocnt:corrida`
(ejecuta un ciclo con repositorio en memoria y proveedores falsos, sin red ni
credenciales) y `NEUROCNT_CORRIDA=1 pnpm worker:neurocnt:corrida` (un ciclo real
con configuración, base, Storage y adaptadores). Sin opt-in el CLI sale 3 y no
carga configuración; la precedencia es real > fixtures.

### E2E aislado implementado (CA-neurocnt-e2e)

El recorrido completo corre como unidad aislada en local con un solo comando
(`pnpm worker:neurocnt:e2e` → `scripts/neurocnt_e2e.sh`): levanta el stack, rehace
la base y ejecuta el arnés
`services/worker/src/qtpillo_worker/neurocnt_e2e_cli.py`. Postgres y Storage son
reales; las dos llamadas de IA y la fuente normativa usan respuestas simuladas
congeladas y deterministas (`neurocnt_e2e_dobles.py`), sin red externa ni costo.
El fixture (`neurocnt_e2e_fixture.py`) construye el expediente en runtime con los
mecanismos reales y publica el corpus de prueba por la vía humana auditada.

- **Cuatro escenarios exigibles.** Feliz (`completada` con candidata), vacío
  válido (`sin_coincidencias` sin candidatas), fuente caída
  (`fallida_reintentable` con `conectividad` y consulta cerrada) y muerte del
  proceso con SIGKILL seguida de reanudación (`intentos=2`, extracción
  reutilizada, sin duplicados). La fuente caída se ejecuta al final.
- **Rol worker por `SET ROLE`.** La fábrica de conexiones aplica
  `SET ROLE qtpillo_worker` por conexión: las RPC de fuentes simuladas son
  solo-worker y `db reset` anula la contraseña del rol, así que ninguna
  credencial del worker viaja al repositorio.
- **Storage real por el resolver.** El doble del VLM resuelve cada derivada por el
  resolver real (`registrar_acceso` + `descargar_origen`) y exige que su sha256
  coincida con la huella congelada; la decisión de IA es simulada, el transporte
  es real.
- **Verificación por lectura.** El arnés lee de la base las fases persistidas, el
  terminal de la ejecución y la reconstruibilidad de cada candidata (ejecución →
  evaluación → hechos/soportes → fragmentos/fuente/fecha/hash → explicación,
  incertidumbres y omisiones). El informe publica identificadores, conteos y
  huellas; nunca fragmentos, placa ni credenciales. Exits: 0 conforme, 2 desvío o
  guarda, 3 sin opt-in. Ver [neurocnt-e2e.md](../neurocnt-e2e.md).

## 2. Flujo y transacciones

```mermaid
flowchart TD
  A[Trabajo mínimo QTPillo] --> B[Ejecución idempotente y posesión]
  B --> C[Derivadas procesables y contexto canónico]
  C --> D[VLM: hechos visuales]
  D --> E[Hechos y regiones validados]
  E --> F[Consulta normativa web permitida]
  F --> G[Fragmentos congelados y hash]
  G --> H[LLM: evaluación normativa]
  H --> I{Resultado válido}
  I --> J[Cero o varias candidatas y soportes]
  I --> K[Fallo u omisión trazable]
  J --> L[Cierre de ejecución]
  K --> L
  L --> M[Orquestación y posterior validación humana]
```

1. Registrar el trabajo por `analisis_id`, `reporte_id`, `pipeline_version` e `idempotency_key`. Reutilizar la clave solo para la misma identidad; cambiar el contenido bajo una clave existente es error.
2. Reclamar la ejecución con la operación de cola y conservar el token del intento. La configuración corresponde al análisis fijado, nunca a una lectura posterior de «lo último».
3. Cargar filas canónicas y comprobar derivadas, disponibilidad y capacidades. Un objeto purgado, inexistente o corrupto no puede llegar al VLM.
4. Confirmar la invocación visual y su manifiesto de entrada antes de llamar al proveedor. Registrar todas las imágenes, incluso si no producen hechos.
5. En una transacción, validar/persistir hechos y regiones, conservar respuesta canónica y cerrar extracción. Una respuesta inválida no se convierte en hechos: se registra el diagnóstico seguro.
6. Registrar cada consulta antes de la red. Persistir fragmentos saneados, hash y cierre de la consulta en una transacción.
7. Confirmar la evaluación, snapshot de contexto y relaciones de entrada antes del LLM. Entregar **todos** los fragmentos de cada consulta cerrada vinculada, ordenados por `orden`; no recortar un subconjunto sin cambiar el contrato.
8. En una transacción, insertar candidatas, hechos citados y fragmentos citados, guardar respuesta y cerrar evaluación. Las restricciones diferidas comprueban el conjunto completo al confirmar.
9. Cerrar ejecución cuando las fases iniciadas tengan un desenlace. La orquestación transversal completa el análisis; NeuroCNT no escribe estados administrativos del reporte.

**Frontera de atomicidad:** confirmar cada fase permite reanudar sin perder una extracción o consulta correcta. Cada respuesta y sus filas normalizadas se confirman juntas. No mantener una transacción abierta durante llamadas de red. Un error revierte únicamente la fase no confirmada; los resultados confirmados no se reescriben.

La idempotencia identifica el trabajo y sus pasos lógicos. El worker asigna un `paso_clave` estable por operación y reutiliza el resultado cerrado correcto al reintentar; cambiar esa clave para repetir el mismo trabajo rompe el contrato del adaptador. No garantiza exactamente una invocación a un proveedor externo: una caída entre recibir la respuesta y confirmarla puede obligar a repetirla. Registrar nuevas invocaciones, consumo y motivo; nunca inventar una respuesta para completar la traza.

| Operación de persistencia | Contrato |
|---|---|
| `registrar_neurocnt` | Análisis en proceso, reporte y pipeline fijados; clave idempotente, versión y presupuesto de intentos |
| `tomar_neurocnt_de` | Reclama una ejecución concreta por id con `SKIP LOCKED`, rota token e incrementa intento; recupera su posesión vencida cerrando las llamadas del intento perdido con `neurocnt_cerrar_llamadas_abiertas`; cero filas si no es tomable. La usa la corrida PixelGuard |
| `tomar_neurocnt` | Reclama el trabajo tomable más antiguo de la cola; lo usa la recuperación operativa del CLI `neurocnt_corrida_cli` |
| `neurocnt_cerrar_llamadas_abiertas` | Cierra como `fallida` las llamadas abiertas de un intento perdido con las filas que su cierre exige, tomadas de su `entrada_canonica`: `extraccion_evidencias` de la extracción, `evaluacion_hechos` y `evaluacion_consultas` de la evaluación; la consulta queda con `lease_expirado`. Sin EXECUTE para ningún rol: la llaman las dos tomas y la recuperación con la posesión ya tomada |
| `recuperar_neurocnt_colgados` | Job `neurocnt_recuperar_colgados` de `pg_cron`, cada 5 minutos: cierra las ejecuciones con el lease vencido y los subtrabajos vivos de un análisis que ya no puede retomarlos |
| `latido_neurocnt` | Renueva la posesión del token vigente antes de vencer los diez minutos |
| Escritura de fase | `SET LOCAL qtpillo.neurocnt_token` dentro de la transacción; IDs de paso estables; cierre junto a hijos |
| `finalizar_neurocnt` | Estado terminal del intento, motivo de error u omisiones explícitas; construye respuesta desde las filas persistidas |
| `completar_analisis` | Cierre transversal existente; los subtrabajos registrados deben haber terminado satisfactoriamente |

El presupuesto predeterminado es tres intentos y admite entre uno y diez. No hay broker externo. El runtime controla la espera y el presupuesto de proveedores entre intentos; el lease es una protección de posesión, no una política de backoff de red.

**Recuperación.** El worker abre cada llamada antes de la red y escribe sus filas hijas al cerrarla, en la misma transacción que la salida; una llamada abierta no tiene `extraccion_evidencias` ni `evaluacion_hechos`. Un worker que muere a mitad de una llamada (un redespliegue, por ejemplo) deja la ejecución `en_proceso` con esa llamada abierta hasta que vence su lease de 10 minutos. Desde entonces la cierran la toma siguiente (`tomar_neurocnt_de` de la corrida que la retoma) o el job `neurocnt_recuperar_colgados`, lo que ocurra antes, con `neurocnt_cerrar_llamadas_abiertas`: la llamada queda `fallida` con las filas que su entrada declara, que es lo que el cierre diferido exige. El job deja la ejecución en `fallida_reintentable` con `neurocnt_lease_expirado` si le quedan intentos y su análisis está `pendiente` o `en_proceso` con consumidor `worker`, y en `fallida_definitiva` con el mismo código si no; un subtrabajo `pendiente` o `fallida_reintentable` cuyo análisis ya no puede retomarlo (cerrado, o reservado para el simulador, que no ejecuta NeuroCNT) pasa a `fallida_definitiva` con `neurocnt_analisis_cerrado`, de modo que no queda trabajo vivo sin dueño. Cada cambio de estado deja `neurocnt_estado` en la custodia.

Mientras el lease sigue vivo, la corrida que retoma el análisis no puede tomar su subtrabajo y lo cierra con `reintentar_analisis(…, 'neurocnt_ejecucion_no_tomada', …)`. La base espera entonces al vencimiento del lease (más 30 s) en vez del backoff de 120 s y 240 s, que es más corto que el lease, y el primer `neurocnt_ejecucion_no_tomada` de una racha no consume el intento del análisis (la custodia lo registra como `analisis_reintentado` con `resultado: pospuesto`); uno seguido sí lo consume, así que una posesión que nunca vence agota el análisis como cualquier otro fallo ([modelo-datos.md](modelo-datos.md) §7.2).

Estado vigente: el worker implementa este flujo como operación durable (registro
idempotente, reclamo con token y lease, tres fases reanudables, omisiones de
proceso y cierre único) en `services/worker/src/qtpillo_worker/orquestacion/neurocnt.py`;
la corrida PixelGuard la invoca antes de completar el análisis y mapea el
desenlace: reintento si es reintentable, cierre del antifraude con el subtrabajo
en `fallida_definitiva` si es definitivo, e incompleto solo si el registro falla sin ejecución. Ver §1 y el cierre técnico en
[verificacion-base.md](../verificacion-base.md).

## 3. Evidencia y ejecución parcial

Una imagen procesable tiene fila canónica del reporte, objeto disponible, tipo/formato/tamaño permitido y una derivación de minimización identificable cuyo procesamiento concluyó. El VLM recibe la derivada redactada; el original no sale del worker. El acceso a Storage se registra antes de descargar o firmar la URL temporal; esa URL y los bytes no se persisten en los snapshots.

| Capacidad | Imagen | OCR | Contexto | Fuente normativa |
|---|---|---|---|---|
| Hechos generales | Requerida | Opcional | Opcional | No aplica a observar |
| Casco | Requerida | No requerido | Normalmente opcional | Obligatoria para candidata |
| Estacionamiento | Requerida | No requerido | Depende de conducta | Obligatoria para candidata |
| Bloqueo de calzada | Requerida | No requerido | Opcional | Obligatoria para candidata |
| Restricción por placa | Vehículo observable | Requerido | Ciudad, fecha y hora | Obligatoria, vigente y territorialmente aplicable |

Sin OCR se siguen evaluando capacidades independientes. La omisión conserva capacidad y código de motivo. Sin imágenes procesables o sin soporte suficiente, se cierra sin candidata; no se fuerza una clasificación negativa ni se completan datos por inferencia libre.

Los datos estructurados de pico y placa pueden aportar contexto y comprobar prerrequisitos. El camino nuevo no crea una candidata exclusivamente por una regla determinística: exige evaluación fundamentada y fuentes citadas. `vlm` y `motor_reglas` se conservan como formatos compatibles de filas existentes, no como instrucciones para implementar el nuevo VLM.

## 4. Contratos y reproducibilidad

Los archivos `packages/contracts/schemas/neurocnt_*.v1.json` son los contratos ejecutables. Cada `schema_version` identifica exactamente su contrato publicado. IDs de modelo, versión de prompt y pipeline deben resolver artefactos de despliegue inmutables; un nombre arbitrario sin el artefacto correspondiente no reproduce una llamada.

Antes de inferencia real, registrar el modelo normativo de tipo `llm`, su prompt y versión verificables, y habilitar las fuentes institucionales y códigos aplicables. Los modelos sintéticos de pruebas no son configuración de producción. La migración no elige un proveedor ni da por verificado un texto jurídico.

| Contrato lógico | Productor → consumidor | Contenido / persistencia |
|---|---|---|
| TrabajoNeuroCNT | QTPillo → worker | IDs, versión de pipeline y clave idempotente; no duplica imágenes/contexto |
| SolicitudVisual | Worker → VLM | Manifiesto seguro de imágenes y versión de catálogo/prompt/schema; imágenes por transporte, fuera de BD |
| HechosVisuales | VLM → worker | Clave, valor o indeterminado, confianza, regiones y descripción limitada; sin CNT |
| CasoClasificacion | Orquestación interna | IDs y contexto minimizado, vehículo y capacidades; OCR procede de datos canónicos |
| SolicitudConsultaNormativa | Worker → herramienta | Hechos, fecha, jurisdicción y alcance habilitado; sin placa, imágenes ni datos personales |
| ResultadoConsultaNormativa | Herramienta → worker | Consultas y fragmentos con orden, URL final, fecha y hash |
| SolicitudEvaluacionNormativa | Worker → LLM | Hechos, contexto minimizado, catálogo CNT habilitado y todos los fragmentos vinculados |
| ResultadoNormativo | LLM → worker | Estado, candidatas, referencias exactas, explicación, omisiones e incertidumbres |
| NeuroCNTCompletado | Worker → QTPillo | IDs persistidos, desenlace y capacidades omitidas |
| ErrorNeuroCNT | Worker → QTPillo | Código, etapa, reintentabilidad y mensaje seguro; nunca respuesta cruda sin sanear |

Los manifiestos de invocación conservan la entrada permitida completa incluso si no se producen hechos o candidatas. Se registran todas las imágenes del VLM y todos los hechos/consultas del LLM; las relaciones de candidata guardan únicamente lo citado. Un resultado recuperado pero no entregado no se puede citar.

El contexto entregado se minimiza: ciudad y fecha/hora necesarias, referencias a vehículo y dato derivado de restricción cuando corresponda. La placa completa, GPS preciso y descripción ciudadana no se copian a snapshots ni búsquedas web. Si una futura capacidad exige otro dato, cambiar el contrato y su política de retención antes de enviarlo.

## 5. Modelo relacional

Todas las tablas NeuroCNT viven en `public`; referencian `reportes`, `analisis`, `evidencias`, `modelos_ia` y los catálogos CNT existentes. No duplican el expediente ni el score anti-fraude.

| Tabla | Identidad / significado |
|---|---|
| `neurocnt_ejecuciones` | Ejecución por análisis/versión; clave idempotente única, pipeline fijado, intentos y posesión |
| `extracciones_visuales` | Invocación VLM, manifiesto, modelo/prompt/schema, respuesta y consumo |
| `extraccion_evidencias` | Todas las imágenes entregadas, en orden, aunque no produzcan hechos |
| `hechos_catalogo` | Clave y versión; tipo, valores permitidos, cardinalidad y obligación de soporte |
| `hechos_visuales` | Hecho tipado de una extracción; referencia exacta a la versión del catálogo |
| `hechos_evidencias` | Región de soporte de un hecho en una imagen entregada |
| `fuentes_normativas` | Fuente institucional permitida; dominio/ruta, ámbito y vigencia conocidos, activación/verificación |
| `consultas_normativas` | Una consulta a una fuente, su entrada segura y desenlace |
| `consulta_resultados` | Fragmento exacto por consulta/orden, URL final, recuperación y hash |
| `evaluaciones_normativas` | Invocación LLM, contexto de entrada, modelo/prompt/schema, respuesta y consumo |
| `evaluacion_hechos` | Todos los hechos entregados al evaluador |
| `evaluacion_consultas` | Todas las consultas cerradas cuyos fragmentos completos recibió el evaluador |
| `clasificacion_hechos` | Subconjunto de hechos citado por una candidata |
| `clasificacion_soportes_normativos` | Fragmentos exactos citados, por consulta y orden |

`clasificaciones` conserva una fila por candidata. Solo `fuente='neurocnt'` exige `neurocnt_ejecucion_id`, `evaluacion_normativa_id` y `metodo='llm_fundamentado'`; las clasificaciones humanas siguen su contrato existente. La unicidad por evaluación/código/literal considera iguales los literales nulos. Modelo, prompt y pertenencia al análisis/reporte se contrastan con la evaluación.

### Invariantes de percepción

- Hecho determinado: exactamente un `valor_texto`, `valor_numero` o `valor_booleano`, del tipo y dominio de su catálogo. Indeterminado: todos nulos.
- Confianza perceptiva en 0..1; no expresa confianza jurídica.
- Cardinalidad única se verifica por extracción/clave; hechos múltiples conservan orden e identidad.
- Soporte visual pertenece a una imagen de la extracción y al reporte; un hecho tiene a lo sumo un soporte por imagen. Caja `x,y,ancho,alto` normalizada, con tamaño positivo y sin exceder bordes. Un hecho indeterminado sin región localizable usa la región examinada completa `[0,0,1,1]`; una caja de área cero nunca es válida.
- Extracción válida sin hechos es un resultado posible; entrada queda registrada. Extracción inválida/fallida no produce hechos normalizados.

### Invariantes normativas

- Candidata solo desde evaluación `con_candidatas`, con hechos y fragmentos citados existentes y entregados.
- `sin_coincidencias`, `datos_insuficientes` y `fallida` no contienen candidatas.
- Código/literal deben pertenecer al catálogo habilitado entregado; la FK de existencia es necesaria, pero no sustituye ese alcance de entrada.
- Habilitación (lote 75): un código está habilitado cuando `infracciones.vigente AND verificado`; un literal, cuando él está `vigente AND verificado` y su código también lo está. Retirar un literal (`vigente = false`) o desverificar su procedencia cierra el par a clasificaciones nuevas, pero **no reinterpreta la historia**: las clasificaciones, decisiones y muestras que ya lo citan siguen resolviendo por la FK compuesta, y la habilitación se evalúa con el estado vigente en el momento del alta, no retroactivamente.
- Cada fragmento citado identifica `(consulta_id, resultado_orden)` y su consulta pertenece a la misma ejecución/evaluación.
- Consulta `completada` tiene fragmentos; `sin_resultados` no los tiene. El hash lo calcula PostgreSQL sobre el snapshot, no se acepta una huella arbitraria.
- Invocaciones cerradas congelan sus relaciones de entrada y salida. Cambiar catálogo o fuente no reinterpreta una llamada ya realizada.

## 6. Consulta institucional y seguridad de red

No hay navegación libre del LLM. La herramienta consulta solo fuentes activas y verificadas; registra una fila por fuente. Se valida jurisdicción y fecha aplicable cuando se conocen. Una recuperación no determina automáticamente la vigencia jurídica del texto.

La BD contrasta HTTPS, host y ruta autorizados de URL solicitada/final. Los parámetros sensibles, credenciales embebidas y URLs temporales no pertenecen a la persistencia. La definición de fuente utilizada queda estable; desactivarla bloquea nuevas consultas, no borra evidencia histórica.

El adaptador HTTP debe además resolver y validar todas las direcciones A/AAAA, bloquear redes privadas/loopback/link-local y acceso a metadatos, mantener la conexión ligada al destino validado, limitar tiempo/tamaño y desactivar redirecciones automáticas. Cada redirección autorizada se revalida. Una expresión regular SQL de URL **no** constituye protección SSRF completa. Referencia técnica: [OWASP SSRF Prevention](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html).

Scripts, navegación e instrucciones de la página no se convierten en instrucciones de sistema. Se sanea antes de guardar y enviar; `fragmento_snapshot` es exactamente ese texto entregable, no la página HTML cruda. Ranking de recuperación no equivale a confianza normativa.

No se habilitan fuentes legales ficticias en los seeds. El administrador debe registrar y verificar las fuentes reales del alcance antes de una clasificación real. La ausencia de fuentes verificadas se trata como limitación explícita, no se evita ampliando la lista a Internet.

La allowlist se administra solo por la RPC auditada `publicar_fuente_normativa(jsonb)` (SECURITY DEFINER, `app_es_administrador()`, `42501 fuente_no_autorizada`): el alta nace `activa=false` y `verificada=false` y la actualización es optimista con `esperado`/`nuevo` (`40001 neurocnt_fuente_conflicto`, `22023 fuente_cambio_vacio`). No hay escritura directa de `authenticated` ni de los roles de conexión, ni UI/backoffice: es administración técnica. Cada fuente lleva una marca `simulada` **inmutable** (default `false`) que no se puede cambiar una vez creada; una fuente simulada solo origina consultas con `qtpillo.entorno='desarrollo'` y en cualquier otro caso la guardia de llamada la rechaza con `neurocnt_fuente_simulada_en_produccion` (fail-closed: el GUC ausente se trata como producción). El worker selecciona con `fuentes_normativas_habilitadas(jurisdiccion, fecha, incluir_simuladas)`, que devuelve solo fuentes activas y verificadas, compatibles con jurisdicción y vigencia, y excluye las simuladas por defecto.

La defensa de red vive en el adaptador, no en el CHECK de URL: resuelve todas las direcciones A/AAAA, rechaza cualquier dirección privada, loopback, link-local, multicast, reservada, unspecified o de metadatos (incluida `169.254.169.254` y sus equivalentes IPv6, con desmapeo de IPv4-mapped), conecta a la IP validada conservando `Host` original y SNI, y desactiva las redirecciones automáticas: cada salto manual se revalida (esquema, dominio, ruta y resolución) hasta el límite. Los límites son fijos (10 s de espera, 2 MB de cuerpo, 3 redirecciones, 10 fragmentos, 2 intentos con un solo reintento transitorio) y no varían por entorno. El cierre es coherente en la base: `fallida ⇔ error_codigo` con un código seguro `snake_case`, y `completada ⇔ fragmentos>0` se conserva del lote 28. La huella la calcula PostgreSQL y el adaptador la verifica contra la base antes de dar por cerrada la consulta.

## 7. Estados, fallos y conservación

Ejecución: `pendiente → en_proceso → completada | completada_con_omisiones | fallida_reintentable | fallida_definitiva`. Los intentos tienen límite y posesión verificable; un token vencido o sustituido no autoriza nuevas escrituras.

Las invocaciones tienen estados separados: extracción `en_proceso/valida/invalida/fallida`; consulta `en_proceso/completada/sin_resultados/fallida`; evaluación `en_proceso/con_candidatas/sin_coincidencias/datos_insuficientes/fallida`. Un estado terminal exige datos de cierre coherentes. Los timestamps de hechos operativos los asigna la base.

| Fallo | Tratamiento |
|---|---|
| Proveedor o fuente transitoriamente indisponible | Registrar fallo seguro y reintentar con límite/backoff de ejecución |
| JSON inválido | Rechazar; no normalizar ni persistir como resultado válido |
| Imagen ausente/purgada/corrupta | Omitir la capacidad o terminar sin clasificación |
| OCR/contexto opcional ausente | Continuar capacidades independientes y registrar omisiones |
| Fuente/URL no permitida | Bloquear antes de entrega al LLM |
| Cita ajena/inexistente | Rechazar candidata y conservar diagnóstico |
| Caída tras fase confirmada | Reusar fase cerrada, nueva llamada si la respuesta anterior no llegó a confirmarse |

Las respuestas son snapshots inmutables durante su conservación. La retención del expediente tiene una excepción controlada para anonimizar contenido identificable manteniendo IDs, hashes y relaciones; no se declara reproducción textual después de purgarlo. La purga de un objeto Storage no elimina la fila de evidencia ni rompe sus referencias.

Los enlaces, hashes y resúmenes seguros permiten auditar una llamada; no se almacena chain-of-thought. Limitar un string o prohibir una clave JSON no detecta toda PII posible: los adaptadores deben sanear y minimizar también el contenido.

## 8. Permisos y comprobación

Worker escribe resultados mediante operaciones autorizadas, catálogos los administra el rol humano autorizado. Ciudadanos y `anon` no leen prompts, hechos internos, consultas ni trazas. Lecturas internas de validador/administrador/API siguen RLS y grants explícitos; no se usa `service_role` contra tablas.

Las candidatas con `fuente='neurocnt'` entran por la política `clasificaciones_insert_worker`, que admite `vlm`, `motor_reglas` y `neurocnt` (lote 94, desviación autorizada; DA-58) y nunca `humano`; su regresión vive en el test 71.

El padre abierto y su manifiesto se confirman antes de la llamada externa. La respuesta, sus hijos y el cierre se confirman en una misma transacción; las condiciones de conjunto se verifican al final mediante restricciones diferidas. Esta elección evita relajar la inmutabilidad para aceptar hijos después de un cierre ya confirmado. Referencia: [PostgreSQL 17, constraint triggers](https://www.postgresql.org/docs/17/sql-createtrigger.html).

La verificación del modelo debe incluir: clave idempotente y colisiones; pertenencia cruzada; estado/reintentos/token vencido; catálogo tipado/versionado; cajas; cero hechos; fuente deshabilitada y URLs engañosas; hash calculado; consultas vacías; candidata sin citas; cita no entregada; literal nulo duplicado; cierre incompleto; append tras cierre; humano compatible; roles de lectura/escritura; purga y conservación de hashes. Los tests se ejecutan con roles reales, no solo como propietario.

## 9. Orden de implementación del runtime

1. Adaptadores de repositorio para el trabajo, llamadas y cierre por fases; prueba con dos consumidores y recuperación de proceso muerto.
2. VLM con catálogo y salida visual estricta; fixtures de ausencia/indeterminado y múltiples imágenes.
3. Herramienta normativa con allowlist, DNS/redirecciones, límites, saneamiento y fuente verificada.
4. LLM fundamentado, entradas congeladas, validación de referencias y cero/múltiples candidatas.
5. Integración con worker transversal: derivadas listas, capacidades omitidas, estado/custodia y retención.
6. Pruebas de extremo a extremo con proveedores simulados; después con fuentes/modelos reales y métricas de costo, latencia y exactitud.

La mitad «proveedores simulados» del punto 6 está implementada como E2E aislado
(CA-neurocnt-e2e): los cuatro escenarios exigibles corren contra infraestructura
local real con las decisiones de IA y la fuente congeladas, y verifican la
reconstruibilidad de cada candidata leyendo la base. La pasada real contra
fuentes/modelos reales y las métricas de costo, latencia y exactitud siguen
diferidas a los CAs sucesores.

El punto 1 está implementado como operación durable (CA-neurocnt-worker): cola con
posesión, transacciones por fase, reanudación, omisiones de proceso, cierre y
prueba opt-in de dos ejecutores con muerte de proceso. Los puntos 2 a 4
corresponden a los adaptadores ya implementados; el punto 5 se apoya en esta
operación y el punto 6 queda para los CAs sucesores del roadmap.

Los schemas, migraciones y fixtures constituyen la base de desarrollo, no un worker ejecutable. El gate real de Supabase y las pruebas de red/inferencia deben completarse antes de desplegar. Estado ejecutado: [verificacion-base.md](../verificacion-base.md).

La vista histórica `v_metricas_guardrails` mide la fuente `vlm`. Las evaluaciones del runtime NeuroCNT deben medir extracción, fundamentación, abstención y resistencia a inyección sobre sus llamadas y candidatas; no interpretar esa vista histórica como cobertura de la capacidad nueva.
