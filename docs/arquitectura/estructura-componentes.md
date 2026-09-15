# Esqueleto de los componentes

Mapa de ubicaciones para iniciar desarrollo sobre la [arquitectura acordada](arquitectura.md). Monorepo con workspaces pnpm y uv, sin subtree ni submódulos. `apps/web` está implementada; su normativa vive en [`web.md`](web.md).

Los nuevos módulos Python contienen solo una descripción de responsabilidad. No exportan funciones, modelos, clientes, aplicaciones ni servidores. Los README conservan las carpetas en Git y explican su aceptación futura; no representan pruebas ni artefactos generados. La persistencia y los contratos que ya existían mantienen su comportamiento.

## Ubicación del código

```text
apps/web/                  Angular 22; normativa en web.md
  src/
    index.html             CSP, lang es-CO y manifest
    styles/tokens.css      tokens de diseno-marca (única ubicación de hex)
    environments/          forma versionada + archivos generados desde .env
    app/
      app.routes.ts        rutas lazy y guards por rol
      inicio/              portada
      funcionalidades/
        captura/           /reportar: consentimiento, cámara, cola offline e ingesta write-first
        seguimiento/       /mis-reportes: estados, Realtime y sondeo
        infracciones/      catálogo, pico y placa y transparencia
        acceso/            /entrar y «sin acceso»
        backoffice/        bandeja, expediente, decisión humana y administración
        verificacion/      /verificar: consulta pública por expediente o QR
      compartido/
        clientes/          Supabase, sesión y Realtime
        guards/            rolGuard
        tema/              claro, oscuro y sistema
        ui/                componentes qx-* reutilizables
  e2e/                     Playwright por superficie
  scripts/                 guarda de Node, entorno, contraste e íconos

services/api/
  src/qtpillo_api/
    composicion.py         futura creación de app e inyección de dependencias
    dependencias.py        adaptación de identidad/scopes
    rutas/                 transporte HTTP de operaciones del dominio
    adaptadores/           implementaciones de puertos para infraestructura
  tests/

services/worker/
  src/qtpillo_worker/
    composicion.py         futura composición del proceso y sus dependencias
    orquestacion/
      analisis.py          cola, perfil fijado y ciclo de corrida
      neurocnt.py          posesión, manifiestos y checkpoints por fase
      redaccion.py         coordinación de NeuralMask y evidencia derivada
    adaptadores/
      persistencia/        RPC y transacciones con rol limitado
      storage/             acceso auditado y objetos derivados
      inferencia/          clientes de modelos, incluida redacción
      fuentes/             fuentes externas e institucionales
  tests/

services/mcp/
  src/qtpillo_mcp/
    composicion.py         futura composición de servidor y transportes
    autenticacion.py      identidad, scopes y actor humano
    herramientas/         herramientas que delegan en dominio
    adaptadores/           infraestructura para los puertos del dominio
  tests/

packages/pixelguard/
  src/qtpillo_pixelguard/
    contratos.py          tipos alineados con los schemas canónicos
    perfil.py             interpretación del perfil recibido en memoria
    senales/              medición de señales
    normalizacion.py      normalización configurada
    score.py              pesos, renormalización y vetos
    agregacion.py         resultado multiimagen
    pipeline.py           composición del cálculo puro
  tests/

packages/clasificador/
  src/qtpillo_clasificador/
    contratos.py          tipos alineados con neurocnt_*.v1
    percepcion.py         hechos visuales desde derivadas redactadas
    consultas.py          preparación de solicitudes normativas
    evaluacion.py         candidatas con soportes explícitos
    validacion.py         coherencia semántica de hechos y soportes
    puertos.py            interfaces de proveedores inyectados
  tests/

packages/dominio/
  src/qtpillo_dominio/
    modelos.py            tipos de los casos de uso
    puertos.py            interfaces de repositorio, custodia y firma
    casos_uso/            expediente, acceso, decisiones e integración
  tests/

packages/contracts/
  schemas/                33 JSON Schema existentes
  openapi/                reserva para especificaciones HTTP exportadas
  examples/               reserva para fixtures de frontera
  generated/              database.types.ts y ts/ generados por herramientas

supabase/
  migrations/             36 migraciones existentes
  tests/                  25 archivos pgTAP existentes
  seed.sql                demostración local existente

infra/
  pg-harness/             arnés existente
  contenedores/           reserva de composición de servicios
  despliegue/             reserva de operación por entorno
```

Los directorios Python incluyen `__init__.py`. No se añaden archivos de entrada ejecutables que aparenten iniciar un servidor. `composicion.py` reserva la construcción futura de objetos; no tiene todavía una función pública ni un comando de ejecución.

## Fronteras que debe respetar cada implementación

| Componente | Consume | Produce | Límite |
|---|---|---|---|
| Web (`apps/web`) | Tipos generados de `packages/contracts`, tablas y RPC autorizados por RLS con la sesión del usuario, `services/api` cuando exista | Captura, seguimiento, backoffice y verificación; reportes write-first y decisiones humanas | Solo clave anon; sin `service_role`, conexiones SQL ni `http://`; el ciudadano nunca recibe score ([web.md](web.md)) |
| API/MCP | Transporte, identidad y contratos | Respuestas del mismo dominio | No duplicar casos de uso ni importar un servicio desde el otro |
| Dominio | Modelos contractuales y puertos | Casos de uso de expediente y decisión | Sin transporte ni clientes concretos |
| PixelGuard | Imágenes, contexto y perfil fijado | `resultado_antifraude.v1` | Sin red ni persistencia; score no decide el expediente |
| Clasificador | Derivadas, catálogo, hechos, fragmentos y puertos | Contratos NeuroCNT | Sin originales, SQL ni clientes de proveedor concretos |
| Worker | Trabajos, perfiles y salidas de paquetes | Fases y resultados persistidos | No escribir decisiones humanas ni recalcular el perfil vigente |
| Simulador (`services/simulador`, aprobado, sin crear) | Trabajos simulados, perfil fijado y PixelGuard puro | Resultados `simulado` por las mismas funciones y triggers del pipeline | Rol `qtpillo_simulador`; nunca corridas reales, credenciales ni imports del worker ([decisiones.md](decisiones.md) DA-27 y DA-28) |

Los adaptadores de dominio en API y MCP son puntos de integración, no autorización para copiar consultas/casos de uso entre servicios. Al implementar el primer adaptador compartido se decidirá una ubicación reutilizable conforme a sus dependencias; no se crea ahora una biblioteca de infraestructura sin consumidores reales.

NeuralMask queda ubicado como capacidad de redacción coordinada por el worker, con proveedor en `adaptadores/inferencia`. Si se implementa una transformación propia, deberá ser testeable sin Storage ni PostgreSQL. Extraer un paquete reutilizable requiere una necesidad concreta; el nombre de la capacidad no crea por sí solo otro microservicio.

## Dependencias y ejecución

- Los módulos Python de reserva no incorporan frameworks, modelos ni dependencias de runtime; `apps/web` declara las suyas en su `package.json` y en `pnpm-lock.yaml`.
- Los tres paquetes de negocio ya tienen configuración de construcción con Hatchling. Sus archivos de reserva no constituyen una API pública implementada.
- Los tres servicios mantienen `tool.uv.package = false`: `uv sync` gestiona sus dependencias, pero no instala sus directorios `src` como paquetes. No se documenta un import o comando de servidor como si ya funcionara. El change de cada servicio añadirá empaquetado/arranque y sus pruebas juntos.
- `apps/web` es una aplicación Angular 22 con rutas lazy y pipeline propio (`lint`, `check`, `test`, `build`, `e2e`); su normativa está en [web.md](web.md).
- Los tipos DB están generados desde Supabase real en `packages/contracts/generated/database.types.ts`. `pnpm contracts:ts` genera los tipos TypeScript de JSON Schema en `packages/contracts/generated/ts/`; OpenAPI y Pydantic siguen pendientes; no hay contratos ficticios.

## Cómo tomar una carpeta para desarrollar

1. Leer el README del componente y sus contratos; partir de `development` actualizado cuando este esqueleto esté integrado.
2. Delimitar el caso de uso y los archivos de la tarea. Abrir una rama corta y usar otro worktree si hay agentes simultáneos.
3. Definir tipos/puertos con datos canónicos antes de implementar consumidores. Los nombres de módulos de esta guía no fijan firmas Python todavía.
4. Añadir pruebas con escenarios reales de aceptación. Los README de `tests/` indican el objetivo; no son tests aprobados ni deben sustituirse por tests vacíos.
5. Ejecutar `pnpm verify` y las pruebas del comportamiento añadido. Actualizar la documentación del módulo con estado y comando de ejecución comprobados.

La primera entrega de código sigue siendo PixelGuard con fixtures y contrato de salida; la integración temprana conecta el recorrido completo. El esquema preparado no obliga a implementar todas las carpetas antes de demostrar un caso funcional.
