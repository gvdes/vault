# Pasos para dejar la Fase 1 «solo inventario» funcionando (Desarrollo TI)

Resultado de la revisión del 21-dic-2026 sobre la instalación de pruebas (`:9704` pantalla, `:1920` API): la pantalla y el código del servidor ya son
de la Fase 1, pero **a la base de datos le faltan las migraciones m103, m104 y m105**. Mientras no se apliquen: el QR público de un equipo responde
error 500, no se pueden crear ubicaciones dentro de otras, ni ligar el responsable del Directorio, ni registrar el estado de cobro de una baja con adeudo.

Todo lo de abajo son comandos; el paso 6 (`verificar-fase1.sh`) dice si quedó bien. **No incluye contraseñas ni correos.** Cada paso se puede repetir sin riesgo,
salvo el 2 (migrar), que conviene hacer con respaldo.

## 1. Respaldo de la base (antes de migrar)

```bash
mysqldump --single-transaction -u USUARIO -p NOMBRE_DE_LA_BASE > respaldo_antes_fase1.sql
```

## 2. Aplicar las migraciones pendientes (backend, carpeta de Laravel)

```bash
git fetch origin && git checkout DO && git pull          # rama DO de gvdes/vault (código de la Fase 1)
composer install --no-dev --optimize-autoloader          # trae también flysystem-aws-s3-v3
php artisan migrate:status                               # deben verse como «Pending»: m103_inv_ubicaciones_arbol, m104_inv_responsable_directorio, m105_inv_cargos_perdida_cobro
php artisan migrate --force
php artisan config:clear && php artisan cache:clear
php artisan dga:diagnostico                              # debe decir que el módulo de Compras está APAGADO
```

En `.env` debe estar `DGA_MODULO_COMPRAS=false` (el código por omisión es `true`; el `.env.example` de esta rama ya lo trae en `false`).
Para volver a encender Compras después: cambiar a `true` y `php artisan config:clear`; no requiere migración.

## 3. Personas y cuentas de Soporte y Mantenimiento

Hoy el Directorio dice «Infraestructura: sin titular» y «Mantenimiento: sin titular», y no hay cuentas con rol `capturista` ni `mantenimiento`.

1. En la app (Dirección → Directorio → «+ Agregar persona»), dar de alta a la persona de Soporte/Infraestructura y a la de Mantenimiento con su correo y el rol de proceso que cubren.
2. Qué puede y qué no puede hacer cada uno está en **`ROLES_SOPORTE_Y_MANTENIMIENTO.md`** (misma carpeta). Crear sus cuentas (`USUARIO` en minúsculas y sin espacios; `--generar` muestra una contraseña temporal una sola vez, que se entrega en persona):

```bash
php artisan dga:usuario crear USUARIO_SOPORTE --nombre="Nombre Apellido" --rol=capturista --generar
php artisan dga:usuario crear USUARIO_MTTO --nombre="Nombre Apellido" --rol=mantenimiento --generar
php artisan dga:usuario ligar-participante USUARIO_SOPORTE ID_DEL_PARTICIPANTE
php artisan dga:usuario ligar-participante USUARIO_MTTO ID_DEL_PARTICIPANTE
php artisan dga:usuario listar
```

Cada técnico de Mantenimiento con rol `mantenimiento` comparte los mismos permisos. Revisar también qué cuentas son genéricas (p. ej. `root`) y quién las usa.

## 4. Correos: dominios permitidos

El Directorio tiene correos `.mx`, `.net` y `.com`. El emisor solo envía a lo que cubre `cmp_config.correo_dominios_permitidos` (dominio completo, sin subdominios).
Revisar el valor actual y agregar los dominios que falten, conservando lo que ya tiene (procedimiento en `DEPLOY_HOSTINGER.md` §16.4):

```sql
SELECT valor FROM cmp_config WHERE clave = 'correo_dominios_permitidos';
```

Con la lista vacía el sistema no envía correo a nadie (a propósito). El aviso de «baja con equipos no devueltos» y las alertas de intento de borrado funcionan con Compras apagado.
Probar con `php artisan dga:diagnostico --smtp` y `php artisan dga:enviar-correos --dry-run -v`.

## 5. Frontend (rama DO de gvdes/vaultapp)

La pantalla se compila con la dirección de la API incrustada. La instalación de pruebas está compilada con la dirección interna de la red, sin HTTPS.
Para producción: dirección definitiva (`/api` si va en el mismo dominio) y HTTPS.

```bash
git fetch origin && git checkout DO && git pull
npm ci
VITE_API_URL=/api npx quasar build            # dist/spa  (si se sirve como PWA: npx quasar build -m pwa  -> dist/pwa)
npm run test:cargador                        # 211 comprobaciones del cargador de Excel/CSV
```

En Windows compilar en PowerShell (`$env:VITE_API_URL='/api'`), no en Git Bash.
Esta rama trae el **cargador de inventario existente (Excel/CSV)** en Sistemas y Mantenimiento; antes no estaba en la pantalla instalada.

Pendiente de Hugo: `npm run test:api` da 178 de 182 por el cambio de S3 en `apiClient.js`/`storage.js` (confirmar si es intencional o actualizar las pruebas).
Las fotos se piden directo al bucket de S3: confirmar que ese bucket sea público de lectura a propósito.

## 6. Verificación (solo lectura, sin credenciales)

```bash
bash scripts/verificar-fase1.sh http://DIRECCION_DE_LA_API ID_DE_UN_EQUIPO_REAL
```

Debe terminar en «RESULTADO: todo en orden». El ID del equipo sale en «Ver QR» de la pantalla (opcional). Si algo falla, el mensaje dice qué falta.

Después, con una cuenta de Dirección, repetir el recorrido en pantalla: crear una ubicación dentro de otra (árbol), asignar un equipo a una persona del Directorio,
abrir el QR público y probar «Cargar inventario (Excel/CSV)» con una hoja de ejemplo. Los registros de prueba no se pueden borrar (por diseño): usar datos ficticios.

## 7. Otros puntos abiertos de la revisión

- `public/index.php` tiene 3 líneas comentadas y `Db.php` registra el SQL fallido con su traza: confirmar que no filtren datos a clientes ni a bitácoras compartidas (`SEGURIDAD.md`).
- Pantalla servida por HTTP: pasar a HTTPS antes de producción. Rutas inexistentes de la pantalla devuelven la página principal con código 200 (cosmético).
- `web.config` (IIS) se publica en un servidor Apache: se puede quitar.
