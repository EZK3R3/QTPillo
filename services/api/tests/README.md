# Pruebas de `services/api`

Sin red ni base: `TestClient` sobre `crear_app(config_prueba, dobles)` con los dobles de los puertos de
`packages/dominio/tests/dobles_dominio.py`, un JWKS estático con una clave EC P-256 generada por corrida
(`dobles_api.py`; `JwksContador` cuenta las resoluciones para probar qué peticiones nunca llegan a la clave),
`httpx.MockTransport` para PostgREST, Storage, Auth y calendario OTS, y una conexión psycopg falsa que registra SQL,
parámetros y límites de transacción.

| archivo | cubre |
|---|---|
| `test_configuracion_api.py` | guardas de proyecto y pooler, clave de recibos, CORS sin `*`, algoritmos asimétricos, `repr` sin secretos |
| `test_seguridad.py` | 401 por firma, `alg`, `kid`, `aud`, `iss`, `exp`, `role`, `sub`; claims mínimos; api key `qtp_`; tokens de 5000 bytes o con tres puntos → 401 sin consultar el JWKS (`JwksContador`) |
| `test_limite_cuerpo.py` | tope del cuerpo antes de leerlo: 413 por `Content-Length` (3 MiB en originales, 100 KiB JSON) sin Storage, base ni JWKS; chunked sin `Content-Length` cortado en el stream (TestClient y llamada ASGI directa contando trozos); `Connection: close`; CORS en el 413; cuerpos dentro del tope siguen 201; segunda barrera del dominio; guardas de deriva contra el OpenAPI y `DETALLES_FIJOS` |
| `test_originales.py` | 201/200/400/403/409/413/415/422/502 y recibo `recibo_original.v1` |
| `test_ingesta.py` | `Qtpillo-Recibos`, 201, 422 sin valores, 409, 429 con `Retry-After`, claves de `crear_reporte` |
| `test_evidencias_api.py` | acceso registrado antes de firmar; 403/404/422 sin firmar; sin ruta del bucket |
| `test_decisiones_api.py` | 201 con `firma.estado` y `sello.estado`; 401/403/404/409/422/502 sin firma ni sello |
| `test_verificacion_api.py` | 200 sin PII, 404, 422, 500 `contrato_salida_invalido` |
| `test_integracion_api.py` | 200/401/403/404 con auditoría en todo desenlace |
| `test_errores_cors.py` | `problema.v1` en 404/405/500 sin trazas; CORS permitido, denegado y preflight |
| `test_adaptadores.py` | cabeceras de PostgREST y Storage, `service_role` solo en `/object/sign`, claims en la misma transacción que `registrar_decision_api`, firma y sello en transacciones sin claims, mapeo SQLSTATE + prefijo, recibos HMAC, Ed25519, OTS |
| `test_openapi.py` | 3.1.0, 7 rutas, seguridad por operación, errores `application/problem+json`, igual al YAML exportado |
| `test_claves.py` | `generar` fuera del repositorio, `publica`, `registrar` sin imprimir secretos |
| `test_voz_normalizacion.py` | `normalizar`: léxico del producto, siglas, placas, enmascarado, números es-CO, dinero, fechas, horas, códigos de infracción, leyes, abreviaturas, URL y correos, símbolos; idempotencia |
| `test_voz_fonetica.py` | `fonemizar` en las variantes `es-419` y `es` (seseo o distinción, `ll`), acento, átonas, alófonos entre palabras; corpus dorado `datos/voz_corpus_es419.json` y `datos/voz_corpus_es.json` generado con espeak-ng como referencia de desarrollo (≥ 99,5 % por palabra con acento secundario y ≥ 99,7 % sin él) |
| `test_voz_piper.py` | `cargar_config` (solo voces `es` y `es-419`), ids con `^`, `_` intercalado y `$`, `dividir_frases`, `preparar`; ningún módulo de `qtpillo_api.voz` importa espeak ni phonemizer |
| `test_voz_robustez.py` | entradas hostiles de 300 caracteres: cada expresión regular y cada función pública en menos de 50 ms, crecimiento acotado de `normalizar` (≤ 2 × entrada + 80) y fuzzing Unicode con semilla fija sin excepciones ni salidas inválidas |
| `test_voz_motor.py` | `MotorVoz` con la sesión y `preparar` de `dobles_voz.py`: WAV RIFF PCM16 mono al `sample_rate`, pico a 0,95 sin saturar, 120 ms entre frases, 100 ms de ceros al inicio y 250 ms al final sin tocar el pico, `length_scale / velocidad`, tope de caracteres, espera vencida → `voz_ocupada`, tope de lo preparado (`lectura_demasiado_larga`) sin inferir, idioma del nombre de la voz, carga (deshabilitada, sin modelo, error, en segundo plano) con log sin ruta; con `-m integracion` y `QTPILLO_VOZ_MODELO`, una frase con el modelo real y los multiplicadores de la normalización cortados |
| `test_voz_rutas.py` | `GET /v1/voz` y `POST /v1/voz/audio`: `no-store`, `Content-Length`, síntesis en el ejecutor de la voz, 422 sin el valor (también `lectura_demasiado_larga`), 503 `voz_no_disponible`, cola llena, dos por identidad y espera vencida sin sintetizar, `GET /v1/salud` < 200 ms con lecturas esperando, cliente desconectado sin sintetizar (499), 429 `limite_voz` por costo, identidad por la última IP de `X-Forwarded-For` y por `sub`, log sin texto, IP ni JWT, arranque sin modelo |
| `test_voz_cola.py` | `ColaVoz`: capacidad y máximo por identidad sin esperar, ejecutor propio, espera máxima cumplida a tiempo aunque el de delante tarde más, cliente que se va sin correr el trabajo, cola cerrada y reabierta |
| `test_voz_lectura_completa.py` | con la configuración real de `es_ES-carlfm-x_low` (`datos/voz_carlfm_config.json`, SHA-256 del manifiesto) y sin sesión ONNX: frases de hasta 160 caracteres cargadas de cifras (huella, teléfono, pesos, fechas, horas, C.14, expediente, ley) se preparan completas (última palabra y palabras corrientes en orden) o son 422 `lectura_demasiado_larga`, nunca recortadas |
| `test_voz_limites.py` · `test_voz_configuracion.py` | `LimitadorVoz` por costo (caracteres leídos) sobre la base común del asistente, comprobación sin anotar y `Retry-After` ponderado; `QTPILLO_VOZ_*` con defectos, rangos, núcleos ≤ 2 y `repr` sin rutas |
| `test_voz_descarga.py` | `herramientas/descargar_voz.py` con descarga inyectada: manifiesto fijado a la revisión, idempotencia, `.tmp` verificado, lectura acotada a los bytes del manifiesto más uno, huella o tamaño distintos, sin red, `--obligatoria`, redirección solo a `https://` |
| `test_integracion_remota.py` | `@pytest.mark.integracion`; se salta sin `QTPILLO_API_TEST_INTEGRACION=1`; API local contra el proyecto del reto |

```bash
python -m uv run --frozen python -m pytest services/api -q -m "not integracion" --import-mode=importlib
```
