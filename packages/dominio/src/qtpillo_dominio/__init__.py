"""Casos de uso de QTPillo compartidos por services/api y services/mcp.

Registrar una decisión, consultar un expediente, verificar la integridad de la cadena, autenticar un
cliente de integración y calcular estadísticas se implementan UNA vez aquí, siempre con la identidad
del llamante (JWT del usuario o api key) y nunca con service_role.
"""
