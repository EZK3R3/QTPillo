# Código de la aplicación web

Esqueleto independiente del framework. Las carpetas de funcionalidades no son rutas registradas; el router, estilos, dependencias y comando de arranque se incorporarán al elegir el framework.

- `funcionalidades/`: flujos de usuario, cada uno con sus componentes y pruebas cercanas cuando se implemente.
- `compartido/`: UI reutilizable y clientes de contratos públicos.

No importar Python, leer tablas con credenciales administrativas ni almacenar secretos. El contrato de cada flujo está en el README de apps/web y en packages/contracts.
