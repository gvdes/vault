#!/usr/bin/env bash
# Verifica desde FUERA (solo HTTP, sin sesion ni credenciales) que una instalacion de la plataforma tenga aplicada la Fase 1
# «solo inventario». No escribe nada: solo hace GET/OPTIONS y un POST a un RPC publico de lectura.
#
# Uso:   bash scripts/verificar-fase1.sh URL_DE_LA_API [ID_DE_UN_EQUIPO_REAL]
# Ej.:   bash scripts/verificar-fase1.sh http://192.168.16.194:1920 1796933945642-825665
#
# El ID del equipo es opcional (sale en «Ver QR» de la pantalla o en la bitacora). Sin el, se omite la prueba del QR publico con un equipo real.
# Termina con codigo 0 si todo paso y 1 si algo fallo.

set -u
BASE="${1:-}"
EQUIPO="${2:-}"
if [ -z "$BASE" ]; then
  echo "Uso: bash scripts/verificar-fase1.sh URL_DE_LA_API [ID_DE_UN_EQUIPO_REAL]"
  exit 2
fi
BASE="${BASE%/}"
BASE="${BASE%/api}"
API="$BASE/api"
FALLAS=0
TMP="$(mktemp)"
trap 'rm -f "$TMP"' EXIT

ok()   { echo "  [OK]    $1"; }
mal()  { echo "  [FALLA] $1"; FALLAS=$((FALLAS + 1)); }
info() { echo "  [INFO]  $1"; }
codigo() { curl -s -m 20 -o "$TMP" -w '%{http_code}' "$@" 2>/dev/null || echo 000; }

echo "== 1. La API responde y el modulo de Compras esta como se espera"
c=$(codigo "$API/salud")
if [ "$c" = "200" ]; then
  ok "GET /api/salud -> 200: $(cat "$TMP")"
  if grep -q '"compras":false' "$TMP"; then ok "Compras APAGADO (Fase 1 solo inventario)"; else info "Compras aparece ENCENDIDO: en la Fase 1 deberia ser DGA_MODULO_COMPRAS=false y luego php artisan config:clear"; fi
else
  mal "GET /api/salud -> $c (la API no responde o la ruta /api no llega al backend Laravel)"
fi

echo "== 2. Migraciones de la Fase 1 aplicadas (m103 arbol de ubicaciones)"
for col in padre_id codigo notas orden motivo_baja; do
  c=$(codigo "$API/rest/inv_ubicaciones?select=$col&limit=1")
  if [ "$c" = "200" ]; then ok "inv_ubicaciones.$col existe"; else mal "inv_ubicaciones.$col NO existe (HTTP $c): falta php artisan migrate --force"; fi
done

echo "== 3. QR publico (usa la ruta completa de ubicacion de m103)"
c=$(codigo -X POST "$API/rpc/verificar_equipo" -H 'Content-Type: application/json' -d '{"p_id":"id-que-no-existe"}')
if [ "$c" = "200" ]; then ok "verificar_equipo con un ID inexistente -> 200"; else mal "verificar_equipo con un ID inexistente -> $c (esperado 200 con lista vacia)"; fi
if [ -n "$EQUIPO" ]; then
  c=$(codigo -X POST "$API/rpc/verificar_equipo" -H 'Content-Type: application/json' -d "{\"p_id\":\"$EQUIPO\"}")
  if [ "$c" = "200" ] && grep -q "\"id\"" "$TMP"; then ok "verificar_equipo con el equipo real -> 200 con datos"
  elif [ "$c" = "200" ]; then mal "verificar_equipo con el equipo real -> 200 pero VACIO (el ID no existe o es de otra base)"
  else mal "verificar_equipo con el equipo real -> $c (con migraciones pendientes este RPC da error 500)"; fi
else
  info "Sin ID de equipo real: se omite la prueba del QR con datos"
fi

echo "== 4. Lo privado exige sesion"
for t in inv_equipos inv_responsivas inv_cargos_perdida inv_bitacora cmp_participantes cmp_config profiles; do
  c=$(codigo "$API/rest/$t?limit=1")
  if [ "$c" = "401" ]; then ok "$t sin sesion -> 401"; else mal "$t sin sesion -> $c (esperado 401)"; fi
done
c=$(codigo -X DELETE "$API/rest/inv_ubicaciones?id=eq.x")
if [ "$c" = "401" ] || [ "$c" = "405" ]; then ok "DELETE sin sesion -> $c (nada se borra)"; else mal "DELETE sin sesion -> $c (esperado 401 o 405)"; fi
info "Lectura publica a proposito: inv_ubicaciones e inv_familias (las usa el formulario publico de solicitudes)"

echo "== 5. Seguridad basica"
c=$(codigo "$BASE/.env")
if [ "$c" = "403" ] || [ "$c" = "404" ]; then ok ".env no se sirve ($c)"; else mal "GET /.env -> $c (debe ser 403 o 404)"; fi
ORIGEN=$(curl -s -m 20 -i -X OPTIONS "$API/auth/login" -H 'Origin: http://origen-ajeno.example' -H 'Access-Control-Request-Method: POST' 2>/dev/null | tr -d '\r' | grep -i '^access-control-allow-origin' || true)
if [ -z "$ORIGEN" ]; then ok "CORS no autoriza un origen ajeno"; else mal "CORS responde a un origen ajeno: $ORIGEN"; fi
c=$(codigo -X POST "$API/auth/login" -H 'Content-Type: application/json' -d '{"username":"usuario.inexistente","password":"no-es-real-123"}')
if [ "$c" = "401" ]; then ok "Login con datos falsos -> 401 sin pistas"; else mal "Login con datos falsos -> $c (esperado 401)"; fi

echo
if [ "$FALLAS" -eq 0 ]; then echo "RESULTADO: todo en orden ($API)"; exit 0; fi
echo "RESULTADO: $FALLAS punto(s) con falla en $API"
exit 1
