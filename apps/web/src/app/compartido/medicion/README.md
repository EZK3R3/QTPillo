# Medición de uso (`compartido/medicion`)

Medición de uso **anónima y opcional** de la interfaz ciudadana (DA-65, contrato `eventos_uso.v1`): vistas por patrón de
ruta, embudo de la captura, errores con código de la interfaz, Web Vitals, preferencias de accesibilidad y resultados de
`/verificar`. Solo mide mientras `PreferenciasPrivacidadService.medicionPermitida()` es verdadero (la persona lo permitió
con una acción expresa; apagada por defecto) y solo en las superficies `portal` y `todo`, fuera de las rutas del personal
(`/backoffice/**`, `/entrar`, `/autorizar-mcp`, `/confirmar-decision`). Nunca se mide el aviso de instalación de la PWA.
Nada se guarda en el dispositivo: ni localStorage ni IndexedDB; la cola vive en memoria y una visita es una carga de la
app (`visita_id` aleatorio por carga).

| pieza | qué es |
|---|---|
| `puerto-medicion.ts` (I6) | `PUERTO_MEDICION: InjectionToken<PuertoMedicion>` (`providedIn: 'root'`, fábrica = `MEDICION_NULA`), `PuertoMedicion.registrar(evento: EventoPantalla): void`, `EventoPantalla` = un evento de `eventos_uso.v1` sin `ruta` ni `ms_desde_carga` (alias `EventoUso`, el nombre del contrato I6) |
| `proveedores-medicion.ts` (I7) | `proveedoresMedicion()`: `PUERTO_MEDICION` → `MedicionService` y un inicializador que lo crea; en el build `backoffice` devuelve `[]` (la condición `typeof QX_SUPERFICIE` se pliega con el `define`) |
| `medicion.service.ts` | `MedicionService`, lo único que pesa en el bundle inicial: `effect` sobre el permiso; guarda hasta 50 eventos (`MAXIMO_PENDIENTES`) con su instante (`performance.now()` redondeado) y la raíz del `ActivatedRouteSnapshot` mientras llega el recolector (`CARGAR_RECOLECTOR`, un `import()`); al retirar el permiso detiene el recolector y descarta lo pendiente. `registrar()` nunca lanza, nunca espera la red y nunca cambia el flujo de quien lo llama |
| `recolector-medicion.ts` | chunk diferido: `RecolectorMedicion` (vista en cada `NavigationEnd`, instantánea de accesibilidad con la primera vista ciudadana de la visita, Web Vitals, deduplicación por visita de pasos y preferencias, tope de 300 eventos por visita, cola en memoria vaciada en lotes de 50 cada 10 s, al llegar a 50, en `visibilitychange` → `hidden` y en `pagehide`; cada evento y cada vaciado leen el permiso vigente de `PreferenciasPrivacidadService`, así que entre la retirada y el `effect` que lo detiene no se encola ni se envía nada), `preferenciasGuardadas(ventana)` (la instantánea: `leerPreferencias(localStorage['qtpillo.accesibilidad'])` + `preferenciasActivas` de `compartido/accesibilidad`, con fallo cerrado; los cambios durante la visita los mide `PreferenciasAccesibilidadService` al activarlos y aquí no se repiten) y `crearRecolector(injector)` con el entorno real (`null` sin proyecto Supabase o sin `crypto.randomUUID`) |
| `envio-medicion.ts` | `crearEnvioMedicion()`: `fetch` `POST <PUBLIC_SUPABASE_URL>/rest/v1/rpc/registrar_eventos_uso` con `keepalive`, `credentials: 'omit'`, `referrerPolicy: 'no-referrer'` y cuerpo `{ p_lote }`. Solo la clave pública, nunca `SupabaseService.cliente` (llevaría el JWT de la sesión): `sb_publishable_…` va solo en `apikey` (Supabase no la admite como `Authorization: Bearer`); la anon heredada (JWT) también como Bearer. Un lote que no cumple el contrato no sale; todo error se descarta en silencio |
| `vitales.ts` | `iniciarVitales(registrar, cargar)`: `import('web-vitals')` (chunk propio, solo con permiso) y `onLCP`, `onINP`, `onCLS`, `onFCP`, `onTTFB` → eventos `vital` |
| `medicion.logica.ts` (+spec) | listas cerradas atadas al JSON Schema (`RUTAS_MEDIDAS`, `PASOS_CAPTURA`, `METRICAS_VITALES`, `PREFERENCIAS_MEDIDAS`, `RESULTADOS_VERIFICACION`); `rutaMedida(raiz)` une `routeConfig.path` de la raíz a la hoja (`/mis-reportes/:id`, nunca el identificador; fuera de la lista → `otra`; rutas del personal → `null`); `contextoVisita()` (plataforma por `userAgentData.platform` o el User-Agent grueso, modo por `display-mode`, pantalla por ancho: móvil < 768, tableta < 1024); `armarLote()`, `esEventoValido()` (con `esCodigoErrorPermitido()` y `CODIGOS_ERROR_FIJOS` para los `error`), `esLoteValido()`, `eventoVital()`, `eventosVerificacion()`, `cabecerasMedicion()` |

## Uso en una pantalla o servicio

```ts
private readonly medicion = inject(PUERTO_MEDICION);
this.medicion.registrar({ tipo: 'captura', paso: 'foto_tomada' });
this.medicion.registrar({ tipo: 'error', codigo: 'CAP-FALLO' });
```

La ruta y el tiempo desde la carga los pone la medición. Solo códigos estables de la interfaz: además de la forma del
contrato (`^[A-Z]{2,4}(-[A-Z0-9]{2,20}){1,3}$`), `esCodigoErrorPermitido` exige la lista cerrada de los que la app emite
(`CODIGOS_ERROR_FIJOS`: `SES-INI`, `CAP-*` del CAPTCHA, `CON-*` del aviso y `VER-*`; y `ING-<RED|SES|CON|VAL|SRV|LIM>` con
un detalle con nombre de la ingesta, un SQLSTATE, un código de PostgREST, un estado HTTP o `STO` más el estado de
Storage). Un código fuera de la lista, como uno con forma de placa (`CAP-ABC123`), no se mide. Nunca texto de un error,
de la base ni datos de la persona. Un código nuevo exige añadirlo a la lista y a su spec.

## Instrumentación vigente

| dónde | eventos |
|---|---|
| `captura/reportar.component.ts` | `abrir`, `aviso_aceptado`, `foto_tomada`, `vehiculo_detector` o `vehiculo_manual`, `envio_directo` o `envio_en_cola`; errores de preparación (`SES-INI`, `CON-*`, `CAP-*` del CAPTCHA) y del envío (`ING-*`, salvo los de red, que dejan el reporte en cola) |
| `captura/servicios/camara.service.ts` | `camara_concedida`, `camara_denegada` |
| `captura/servicios/cola-offline.service.ts` | `envio_confirmado` una vez por visita en que la base confirma al menos un reporte (directo o desde la cola) |
| `verificacion/verificacion.service.ts` | `verificacion` (`integra`, `alterada`, `no_encontrado`, `error`) y `error` con `VER-*` |
| `compartido/accesibilidad/` | `accesibilidad` al activar una preferencia y `lector_voz` al iniciar la lectura en voz |

## Pruebas

`medicion.logica.spec.ts` (≥ 95 %: listas iguales a los `enum` del esquema, ejemplos válido e inválido de
`packages/contracts/examples/eventos_uso.v1.*.json` y cada uno de sus seis motivos, y la lista cerrada de códigos
contra los clasificadores reales, con casos con forma de placa), `recolector-medicion.spec.ts`
(router, documento y temporizadores falsos: patrones sin identificadores, deduplicación, lotes de 50, 10 s, `hidden`,
`pagehide`, tope, permiso retirado antes de detener, detener y reanudar; `crearRecolector` con `fetch` falso), `medicion.service.spec.ts` (permiso, carga
única, descarte al retirar, backoffice, fallos sin excepción), `envio-medicion.spec.ts` (`fetch` falso: URL, `keepalive`,
cabeceras sin el JWT de la persona, lote inválido que no sale) y `vitales.spec.ts` (`import` falso). e2e del cierre:
`medicion.spec.ts` (sin permiso ninguna petición a `registrar_eventos_uso`; con permiso, lotes sin JWT de la persona ni
identificadores).
