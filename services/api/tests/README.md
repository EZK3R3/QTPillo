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
| `test_integracion_remota.py` | `@pytest.mark.integracion`; se salta sin `QTPILLO_API_TEST_INTEGRACION=1`; API local contra el proyecto del reto |

```bash
python -m uv run --frozen python -m pytest services/api -q -m "not integracion" --import-mode=importlib
```
